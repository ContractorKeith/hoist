import {
  type DockerClient,
  DockerError,
  type Labels,
} from "../adapters/interfaces";
import {
  type App,
  type Release,
  ReleaseGoneError,
  type Store,
} from "../store/interface";
import { availableHost, previewHost, productionBranch } from "./previews";
import { branchSlug } from "./validation";

export function reserveRelease(
  store: Store,
  app: App,
  branch: string,
  sha: string,
): Release {
  const slug = branchSlug(branch);
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error("Invalid git SHA");
  return store.transaction(() => {
    const collision =
      store
        .releases(app.id)
        .find(
          (row) => row.branch !== branch && branchSlug(row.branch) === slug,
        ) ??
      store
        .previews(app.id)
        .find((row) => row.branch !== branch && row.slug === slug);
    if (collision)
      throw new Error(
        `Branch slug collides with existing branch ${collision.branch}`,
      );
    if (!productionBranch(app, branch)) {
      availableHost(store, previewHost(app, branch), app.id);
      store.upsertPreview({
        app_id: app.id,
        branch,
        slug,
        last_push_at: new Date().toISOString(),
      });
    }
    return store.insertNextRelease(app.id, branch, (number) => ({
      git_sha: sha,
      image: `hoist/${app.name}:${slug}-v${number}-${sha.slice(0, 12)}`,
      config_json: JSON.stringify(store.config(app.id)),
      status: "building",
    }));
  });
}

const loggedErrors = new WeakSet<object>();
export function wasBuildErrorLogged(error: unknown): boolean {
  return error instanceof Object && loggedErrors.has(error);
}

export async function buildRelease(
  store: Store,
  docker: DockerClient,
  release: Release,
  app: App,
  prepare: () => Promise<string>,
  log: (chunk: Uint8Array) => Promise<void>,
  signal: AbortSignal,
  beforeComplete: () => Promise<void> = async () => {},
  logFailure: (message: string) => Promise<void> = (message) =>
    log(new TextEncoder().encode(`${message}\n`)),
): Promise<void> {
  try {
    signal.throwIfAborted();
    const contextDir = await prepare();
    const stream = await docker.buildImage(
      {
        contextDir,
        tag: release.image,
        labels: {
          "hoist.app": app.name,
          "hoist.release": String(release.id),
          "hoist.sha": release.git_sha,
        },
      },
      signal,
    );
    const reader = stream.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        await log(value);
      }
      signal.throwIfAborted();
      await beforeComplete();
      store.completeRelease(release.id);
    } catch (error) {
      await reader.cancel(error).catch(() => {});
      throw error;
    } finally {
      reader.releaseLock();
    }
  } catch (error) {
    markFailed(store, release);
    await logFailure(error instanceof Error ? error.message : String(error))
      .then(() => {
        if (error instanceof Object) loggedErrors.add(error);
      })
      .catch(() => {});
    await removeReleaseImages(docker, app, release);
    throw error;
  }
}

export function markFailed(store: Store, release: Release): void {
  try {
    store.failRelease(release.id);
  } catch (failure) {
    if (!(failure instanceof ReleaseGoneError))
      warn(`could not mark v${release.number} failed`, failure);
  }
}

export function warn(context: string, error: unknown): void {
  const detail = error instanceof Error ? error.message : String(error);
  try {
    console.error(`${context}: ${detail}`.replace(/[\r\n]+/g, " "));
  } catch {}
}

export async function removeReleaseImages(
  docker: DockerClient,
  app: App,
  release: Release,
): Promise<void> {
  let images: string[];
  try {
    images = await docker.listImages({
      "hoist.app": app.name,
      "hoist.release": String(release.id),
    });
  } catch (error) {
    warn(`cleanup: could not list images for v${release.number}`, error);
    return;
  }
  for (const image of images) {
    try {
      await docker.removeImage(image);
    } catch (error) {
      if (!(error instanceof DockerError && error.status === 404))
        warn(`cleanup: could not remove ${image}`, error);
    }
  }
}

export async function removeImages(
  docker: DockerClient,
  labels: Labels,
): Promise<void> {
  let previous = Number.POSITIVE_INFINITY;
  let failure: unknown;
  const left = (reason: string, images: string[]) =>
    new Error(
      `image cleanup ${reason}; images left: ${images.join(", ")}${failure instanceof Error ? `; last error: ${failure.message}` : ""}`,
      { cause: failure },
    );
  for (let iteration = 0; iteration < 10; iteration++) {
    const images = await docker.listImages(labels);
    if (!images.length) return;
    if (images.length >= previous) throw left("did not shrink", images);
    previous = images.length;
    for (const image of images) {
      try {
        await docker.removeImage(image);
      } catch (error) {
        const retryable =
          error instanceof DockerError &&
          (error.status === 404 || error.status === 409);
        if (!retryable) failure = error;
      }
    }
  }
  const images = await docker.listImages(labels);
  if (images.length) throw left("exceeded 10 iterations", images);
}
