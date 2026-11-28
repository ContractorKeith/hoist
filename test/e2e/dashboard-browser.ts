import { expect } from "bun:test";
import { mkdir, readFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { stopChild } from "../../src/adapters/process";
import { connectPage } from "./browser-cdp";
import { eventually } from "./harness";
import type { withSSH } from "./ssh";

const TAIL_BYTES = 16 * 1024;
const TAIL_LINES = 50;
type Launch = {
  child: ReturnType<typeof spawnChromium>["child"];
  port: string;
};

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function spawnChromium(
  executable: string,
  profile: string,
  root: string,
  env: Record<string, string | undefined>,
) {
  const child = Bun.spawn(
    [
      executable,
      "--headless",
      "--no-sandbox",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-gpu",
      "--disable-background-networking",
      "--disable-dev-shm-usage",
      "--ignore-certificate-errors",
      "--no-proxy-server",
      "--remote-debugging-port=0",
      "--remote-allow-origins=*",
      "--remote-debugging-address=127.0.0.1",
      `--user-data-dir=${profile}`,
      "--host-resolver-rules=MAP hoist.example.test 127.0.0.1",
      "about:blank",
    ],
    {
      cwd: root,
      env: { ...env, TMPDIR: "/proc/self/cwd/.tmp" },
      stdout: "ignore",
      stderr: "pipe",
    },
  );
  let text = "";
  const drained = (async () => {
    const decoder = new TextDecoder();
    try {
      for await (const chunk of child.stderr) {
        text = (text + decoder.decode(chunk, { stream: true })).slice(
          -TAIL_BYTES,
        );
      }
    } catch {
      return;
    }
  })();
  const tail = async () => {
    await Promise.race([drained, Bun.sleep(500)]);
    return text.trimEnd().split("\n").slice(-TAIL_LINES).join("\n").trim();
  };
  return { child, tail };
}

async function launchChromium(
  executable: string,
  profile: string,
  root: string,
  env: Record<string, string | undefined>,
): Promise<Launch> {
  await rm(profile, { recursive: true, force: true });
  const { child, tail } = spawnChromium(executable, profile, root, env);
  let port = "";
  try {
    let settled = false;
    const exited = child.exited.then((code) => {
      if (!settled) throw new Error(`Chromium exited: ${code}`);
    });
    try {
      await Promise.race([
        eventually(async () => {
          if (settled) return;
          port =
            (await readFile(join(profile, "DevToolsActivePort"), "utf8")).split(
              "\n",
            )[0] ?? "";
          expect(port).toMatch(/^[0-9]+$/);
        }, 30000),
        exited,
      ]);
    } finally {
      settled = true;
      exited.catch(() => {});
    }
    return { child, port };
  } catch (error) {
    await stopChild(child, 2000);
    const stderr = await tail();
    await rm(profile, { recursive: true, force: true });
    throw new Error(
      `${errorText(error)}\nChromium stderr tail:\n${stderr || "(empty)"}`,
    );
  }
}

type Harness = Parameters<Parameters<typeof withSSH>[0]>[0];
export async function checkBrowserLogs(
  h: Harness,
  path: string,
  cookie: string,
): Promise<boolean> {
  const executable = [
    "chromium",
    "chromium-browser",
    "google-chrome",
    "google-chrome-stable",
  ]
    .map((name) => Bun.which(name))
    .find(Boolean);
  if (!executable) {
    console.log("Chromium unavailable; browser log check skipped.");
    return false;
  }
  const root = resolve(import.meta.dir, "../..");
  await mkdir(join(root, ".tmp"), { recursive: true });
  const profile = join(h.root, "chromium");
  let launched: Launch;
  try {
    launched = await launchChromium(executable, profile, root, h.env);
  } catch (first) {
    console.log(`Chromium launch failed, retrying once: ${errorText(first)}`);
    launched = await launchChromium(executable, profile, root, h.env);
  }
  const { child, port } = launched;
  let page: Awaited<ReturnType<typeof connectPage>> | undefined;
  try {
    const targets = (await (
      await fetch(`http://127.0.0.1:${port}/json/list`)
    ).json()) as { type: string; webSocketDebuggerUrl: string }[];
    const target = targets.find((item) => item.type === "page");
    if (!target) throw new Error("Missing Chromium page");
    page = await connectPage(target.webSocketDebuggerUrl);
    const origin = `https://hoist.example.test:${h.https}`;
    const [name, value] = cookie.split("=");
    expect(
      await page.command("Network.setCookie", {
        name,
        value,
        url: origin,
        path: "/",
        secure: true,
        httpOnly: true,
        sameSite: "Strict",
      }),
    ).toEqual({ success: true });
    await page.command("Page.navigate", { url: origin + path });
    const output =
      "document.querySelector('pre[data-log-stream]')?.textContent ?? ''";
    await eventually(
      async () => expect(await page?.evaluate(output)).toContain("ready"),
      15000,
    );
    const marker = `browser-${crypto.randomUUID()}`;
    const started = Date.now();
    await (await h.request(undefined, `/cgi-bin/log?${marker}`)).text();
    await eventually(
      async () => expect(await page?.evaluate(output)).toContain(marker),
      2000,
    );
    expect(Date.now() - started).toBeLessThan(2000);
    expect(
      await page.evaluate(
        "document.querySelector('pre[data-log-stream]').childElementCount",
      ),
    ).toBe(0);
    console.log(
      "Chromium: live log <pre> gained the HTTP-triggered line within 2 s.",
    );
    return true;
  } finally {
    page?.close();
    await stopChild(child, 2000);
    await rm(profile, { recursive: true, force: true });
  }
}
