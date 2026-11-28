import { expect, spyOn, test } from "bun:test";
import { FakeCaddy } from "../../src/adapters/fakes/caddy";
import { FakeDocker } from "../../src/adapters/fakes/docker";
import { FakeStore } from "../../src/adapters/fakes/store";
import { DockerError } from "../../src/adapters/interfaces";
import { destroyApp } from "../../src/core/apps";
import {
  removeImages,
  removeReleaseImages,
  reserveRelease,
} from "../../src/core/build";
import { cutover } from "../../src/core/cutover";

test("removeImages tolerates 409, keeps going past an unexpected error and reports it only if images remain", async () => {
  const docker = new FakeDocker();
  docker.images.set("parent", { "hoist.app": "hello" });
  docker.images.set("child", { "hoist.app": "hello" });
  const remove = docker.removeImage.bind(docker);
  docker.removeImage = async (image) => {
    if (image === "parent" && docker.images.has("child"))
      throw new DockerError("DELETE", "/images/parent", 409, "has children");
    await remove(image);
  };
  await removeImages(docker, { "hoist.app": "hello" });
  expect(docker.images.size).toBe(0);

  docker.images.set("broken", { "hoist.app": "hello" });
  docker.removeImage = async () => {
    throw new DockerError("DELETE", "/images/broken", 500, "daemon down");
  };
  const failed = await removeImages(docker, { "hoist.app": "hello" }).catch(
    (error: Error) => error,
  );
  expect(failed).toBeInstanceOf(Error);
  expect((failed as Error).message).toContain("last error: Docker DELETE");
  expect((failed as Error).cause).toBeInstanceOf(DockerError);

  docker.images.clear();
  for (const image of ["a", "b", "c"])
    docker.images.set(image, { "hoist.app": "hello" });
  let flaky = true;
  docker.removeImage = async (image) => {
    if (image === "a" && flaky) {
      flaky = false;
      throw new DockerError("DELETE", "/images/a", 500, "transient");
    }
    await remove(image);
  };
  await removeImages(docker, { "hoist.app": "hello" });
  expect(docker.images.size).toBe(0);
});

test("cleanup logs a failed image listing and a failed container stop", async () => {
  const store = new FakeStore(),
    docker = new FakeDocker(),
    caddy = new FakeCaddy();
  const app = store.createApp("hello", "hello.test", "/");
  const release = reserveRelease(store, app, "main", "a".repeat(40));
  const errors: string[] = [];
  const spy = spyOn(console, "error").mockImplementation((line: string) => {
    errors.push(String(line));
  });
  try {
    docker.listImages = async () => {
      throw new Error("docker unreachable");
    };
    await removeReleaseImages(docker, app, release);
    expect(errors).toEqual([
      `cleanup: could not list images for v${release.number}: docker unreachable`,
    ]);

    errors.length = 0;
    store.completeRelease(release.id);
    docker.stopContainer = async () => {
      throw new DockerError("POST", "/containers/x/stop", 500, "boom");
    };
    await expect(
      cutover(
        store,
        docker,
        caddy,
        app,
        release,
        null,
        async () => null,
        async () => {
          throw new Error("Health check HTTP 500");
        },
      ),
    ).rejects.toThrow("Health check HTTP 500");
    expect(errors.join("\n")).toContain("cleanup: could not stop");
    expect(docker.containers.size).toBe(0);
  } finally {
    spy.mockRestore();
  }
});

test("destroy rethrows a Caddy error that is not CaddyUnreachableError", async () => {
  const store = new FakeStore(),
    docker = new FakeDocker(),
    caddy = new FakeCaddy();
  const app = store.createApp("hello", "hello.test", "/");
  caddy.removeRoute = async () => {
    throw new Error("Caddy admin API not reachable");
  };
  await expect(
    destroyApp(store, docker, app, async () => {}, caddy),
  ).rejects.toThrow("Caddy admin API not reachable");
});
