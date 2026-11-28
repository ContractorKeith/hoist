import { describe, expect, test } from "bun:test";
import { chmod, mkdtemp, readFile, rm, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeDocker } from "../../src/adapters/fakes/docker";
import { DockerError } from "../../src/adapters/interfaces";
import { doctorChecks, runChecks } from "../../src/cli/doctor";
import { createRepo, executableCommand } from "../../src/git/repository";
import { DashboardStore } from "../../src/store/dashboard";
import { SqliteStore } from "../../src/store/sqlite";

describe("doctor", () => {
  test("every check reports success or a single-line fix and continues after failure", async () => {
    const root = await mkdtemp(join(tmpdir(), "doctor-"));
    const store = new SqliteStore(root);
    try {
      const checks = doctorChecks(root, store, new FakeDocker());
      for (const name of Object.keys(checks)) {
        expect(await runChecks({ [name]: () => {} })).toEqual([
          { check: name, status: "ok", message: `${name} is ready.` },
        ]);
        const rows = await runChecks({
          [name]: () => {
            throw new Error("Repair\nthis dependency.");
          },
          next: () => {},
        });
        expect(rows.map((r) => r.status)).toEqual(["error", "ok"]);
        expect(rows[0]?.message).toBe("Repair this dependency.");
      }
      const rows = await runChecks(
        {
          "Serve lease": () => {
            throw Error("Start serve.");
          },
          "Dashboard password": () => {
            throw Error("Set password.");
          },
        },
        true,
      );
      expect(rows.map((r) => r.status)).toEqual(["warning", "error"]);
    } finally {
      store.close();
      await rm(root, { recursive: true, force: true });
    }
  });
  test("orphan image check reports a stalled Docker listing as a failed check", async () => {
    const root = await mkdtemp(join(tmpdir(), "doctor-"));
    const store = new SqliteStore(root);
    const docker = new FakeDocker();
    let received: AbortSignal | undefined;
    docker.listImageTags = (_filter, signal) => {
      received = signal;
      return new Promise((_, reject) => {
        if (signal?.aborted) reject(signal.reason);
        signal?.addEventListener("abort", () => reject(signal.reason));
      });
    };
    try {
      const checks = doctorChecks(root, store, docker);
      const realTimeout = AbortSignal.timeout;
      AbortSignal.timeout = () => AbortSignal.abort(new Error("timed out"));
      try {
        const [row] = await runChecks({
          images: checks["Orphan images"] as () => unknown,
        });
        expect(row?.status).toBe("error");
        expect(received?.aborted).toBe(true);
      } finally {
        AbortSignal.timeout = realTimeout;
      }
    } finally {
      store.close();
      await rm(root, { recursive: true, force: true });
    }
  });
  test("orphan image check keeps its fix hint when Docker answers an error status", async () => {
    const root = await mkdtemp(join(tmpdir(), "doctor-"));
    const store = new SqliteStore(root);
    const docker = new FakeDocker();
    docker.listImageTags = async () => {
      throw new DockerError("GET", "/images/json", 500, "boom");
    };
    try {
      const checks = doctorChecks(root, store, docker);
      const [row] = await runChecks({
        images: checks["Orphan images"] as () => unknown,
      });
      expect(row?.message).toBe(
        "Restore Docker access to inspect orphan images.",
      );
    } finally {
      store.close();
      await rm(root, { recursive: true, force: true });
    }
  });
  test("real probes use fake Docker and admin responses, repair both hooks and find orphans", async () => {
    const root = await mkdtemp(join(tmpdir(), "doctor-"));
    const store = new SqliteStore(root);
    const docker = new FakeDocker();
    let routes: unknown[] = [],
      images: { Id: string; RepoTags?: string[] }[] = [];
    docker.listImageTags = async () =>
      images.map((image) => ({ id: image.Id, tags: image.RepoTags ?? [] }));
    const request = (async () =>
      Response.json(routes)) as unknown as typeof fetch;
    try {
      const app = store.createApp("doctor-test", "doctor.test", "/");
      await createRepo(root, app.name);
      for (const name of ["pre-receive", "post-receive"])
        await Bun.write(
          join(root, "repos/doctor-test.git/hooks", name),
          "#!/bin/sh\nexec /missing/hoist\n",
        );
      const checks = doctorChecks(root, store, docker, request);
      const hooks = await checks.Hooks?.();
      expect(String(hooks)).toContain("/missing/hoist");
      for (const name of ["pre-receive", "post-receive"])
        expect(
          await readFile(
            join(root, "repos/doctor-test.git/hooks", name),
            "utf8",
          ),
        ).toContain(executableCommand());
      expect(await checks.Hooks?.()).toBe("");
      for (const name of [
        "Docker",
        "Git",
        "Tar",
        "Data directory",
        "Database",
        "Secret key",
        "Caddy admin",
        "TLS and ports",
        "Orphan containers",
        "Orphan images",
        "Orphan routes",
      ])
        expect(
          (await runChecks({ [name]: checks[name] as () => unknown }))[0]
            ?.status,
        ).toBe("ok");
      expect(
        (
          await runChecks({
            password: checks["Dashboard password"] as () => unknown,
          })
        )[0]?.status,
      ).toBe("error");
      new DashboardStore(store.db).savePassword("hash");
      expect(
        (
          await runChecks({
            password: checks["Dashboard password"] as () => unknown,
          })
        )[0]?.status,
      ).toBe("ok");
      expect(
        (await runChecks({ lease: checks["Serve lease"] as () => unknown }))[0]
          ?.status,
      ).toBe("error");
      store.acquireLock(
        "serve",
        process.pid,
        new Date().toISOString(),
        () => true,
      );
      expect(
        (await runChecks({ lease: checks["Serve lease"] as () => unknown }))[0]
          ?.status,
      ).toBe("ok");
      await chmod(root, 0o755);
      expect(
        (await runChecks({ dir: checks["Data directory"] as () => unknown }))[0]
          ?.status,
      ).toBe("error");
      await chmod(root, 0o700);
      await unlink(join(root, "secret.key"));
      store.setConfig(app.id, "KEY", "ciphertext");
      expect(
        (await runChecks({ key: checks["Secret key"] as () => unknown }))[0]
          ?.status,
      ).toBe("error");
      store.insertRelease({
        app_id: app.id,
        branch: "main",
        number: 1,
        git_sha: "a".repeat(40),
        image: "hoist/doctor-test:live",
        config_json: "{}",
        status: "live",
      });
      images = [
        {
          Id: "live",
          RepoTags: ["hoist/doctor-test:live", "hoist/doctor-test:stale"],
        },
      ];
      expect(
        (
          await runChecks({ images: checks["Orphan images"] as () => unknown })
        )[0]?.status,
      ).toBe("ok");
      for (const dangling of [
        { Id: "dangling" },
        {
          Id: "dangling",
          RepoTags: ["<none>:<none>"],
          Labels: { "hoist.app": app.name },
        },
      ]) {
        images = [dangling];
        const [result] = await runChecks({
          images: checks["Orphan images"] as () => unknown,
        });
        expect(result?.status).toBe("error");
        expect(result?.message).toContain("dangling");
      }
      images = [
        {
          Id: "sha256:orphan",
          RepoTags: ["hoist/unknown:main-v1"],
        },
      ];
      expect(
        (
          await runChecks({ images: checks["Orphan images"] as () => unknown })
        )[0]?.message,
      ).toContain("hoist/unknown:main-v1");
      routes = [{ match: [{ host: ["orphan.test"] }] }];
      expect(
        (
          await runChecks({
            images: checks["Orphan images"] as () => unknown,
            routes: checks["Orphan routes"] as () => unknown,
          })
        ).every((r) => r.status === "error"),
      ).toBe(true);
      const broken = doctorChecks(
        root,
        store,
        {
          ...docker,
          ping: async () => {
            throw Error("Docker unavailable.");
          },
        } as unknown as FakeDocker,
        request,
      );
      expect(
        (await runChecks({ docker: broken.Docker as () => unknown }))[0]
          ?.status,
      ).toBe("error");
    } finally {
      store.close();
      await rm(root, { recursive: true, force: true });
    }
  });
});
