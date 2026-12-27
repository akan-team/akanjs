import { afterEach, describe, expect, test } from "bun:test";
import path from "node:path";
import { tempDirs } from "@akanjs/devkit/test/testHelpers";
import { hasPosixSignals } from "akanjs/server/lifecycle/hostPlatform";

const makeRoot = tempDirs("akan-preview-interrupt-");
const fixture = path.join(import.meta.dir, "previewInterrupt.fixture.ts");

const until = async (holds: () => boolean | Promise<boolean>, ms = 10_000) => {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await holds()) return true;
    await Bun.sleep(50);
  }
  return false;
};

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const freePort = () => {
  const server = Bun.serve({ port: 0, fetch: () => new Response() });
  const { port } = server;
  server.stop(true);
  return String(port);
};

const started: number[] = [];
afterEach(() => {
  for (const pid of started.splice(0).filter(isAlive)) process.kill(pid, "SIGKILL");
});

/** A preview whose dev server is up and not ready yet, and the pids of that server and of the process below it. */
const startPreview = async (args: string[] = [], env: Record<string, string> = {}) => {
  const root = await makeRoot();
  const pidsFile = Bun.file(path.join(root, "pids"));
  const preview = Bun.spawn([process.execPath, fixture, "preview", ...args], {
    cwd: root,
    env: { ...process.env, PREVIEW_PORT: freePort(), ...env },
    stdout: "pipe",
    stderr: "inherit",
  });
  const readPids = async () =>
    (await pidsFile.exists())
      ? [...(await pidsFile.text()).matchAll(/^\w+ (\d+)$/gm)].map(([, pid]) => Number(pid))
      : [];
  expect(await until(async () => (await readPids()).length === 2)).toBe(true);
  //? The signal has to find the preview's own listener, which it adds right after it started the server.
  await Bun.sleep(200);
  const pids = await readPids();
  started.push(...pids);
  return { preview, pids };
};

describe.skipIf(!hasPosixSignals())("a preview that is interrupted", () => {
  test.each(["SIGINT", "SIGTERM", "SIGHUP"] as const)(
    "takes the dev server it started with it on %s",
    async (signal) => {
      const { preview, pids } = await startPreview();
      preview.kill(signal);

      expect(await preview.exited).toBe(130);
      expect(await new Response(preview.stdout).text()).toBe("");
      //? An ended process whose parent is gone still answers `kill 0` until the system has collected it.
      expect(await until(() => !pids.some(isAlive))).toBe(true);
    },
    30_000,
  );

  test("ends a process of the dev server that the interrupt did not end", async () => {
    const { preview, pids } = await startPreview([], { PREVIEW_BELOW_STAYS: "1" });
    preview.kill("SIGINT");

    expect(await preview.exited).toBe(130);
    expect(await until(() => !pids.some(isAlive))).toBe(true);
  }, 30_000);

  test("leaves no dev server behind when it is killed", async () => {
    const { preview, pids } = await startPreview();
    preview.kill("SIGKILL");
    await preview.exited;

    expect(await until(() => !pids.some(isAlive))).toBe(true);
  }, 30_000);

  test("leaves the server that --keep asked for running", async () => {
    const { preview, pids } = await startPreview(["--keep"]);
    preview.kill("SIGKILL");
    await preview.exited;
    await Bun.sleep(1_000);

    expect(pids.filter(isAlive)).toEqual(pids);
  }, 30_000);
});
