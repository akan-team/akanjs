import { afterEach, describe, expect, spyOn, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AkanError } from "akanjs/base";
import { Logger, type LogRecord } from "akanjs/common";
import { TestFolders } from "../../test/testFolders";
import type { BaseBuildArtifact } from "../buildArtifact";
import { MemoryLimit } from "../memoryLimit";
import { RscWorker } from "./rscWorkerHost";
import { RscWorkerIdle } from "./rscWorkerIdle";

const workerSource = `import fs from "node:fs";
const dir = process.env.AKAN_TEST_RSC_DIR ?? "";
const has = (name) => fs.existsSync(dir + "/" + name);
fs.writeFileSync(dir + "/spawned/" + process.pid, "");
process.on("disconnect", () => process.exit(0));
if (has("slow-stop")) process.on("SIGTERM", () => {
  process.send?.({ type: "metrics", metrics: { rssBytes: 666 } });
  setTimeout(() => process.exit(0), 600);
});
const metrics = () => process.send?.({ type: "metrics", metrics: {
  pid: process.pid, rssBytes: 4242,
  metricFamilies: [
    { name: "t_total", help: "", type: "counter", samples: [{ labels: {}, value: 3 }] },
    { name: "t_now", help: "", type: "gauge", samples: [{ labels: {}, value: 5 }] },
  ],
} });
let bundle = "";
process.on("message", (message) => {
  if (message.type === "init") {
    bundle = message.pagesBundlePath;
    if (has("hold")) return;
    if (has("broken")) {
      process.send?.({ type: "error", requestId: "__init__", message: "broken bundle" });
      return;
    }
    process.send?.({ type: "ready" });
    metrics();
    return;
  }
  if (message.type === "page-prompts") {
    process.send?.({ type: "page-prompts.result", requestId: message.requestId, result: [{ name: bundle }] });
    return;
  }
  if (message.type !== "render") return;
  const { pathname } = new URL(message.url);
  if (pathname === "/exit") process.exit(7);
  if (pathname === "/stream") {
    process.send?.({ type: "meta", requestId: message.requestId });
    setTimeout(() => process.send?.({ type: "end", requestId: message.requestId }), 1_400);
    return;
  }
  process.send?.({ type: "not-found", requestId: message.requestId });
});
process.send?.({ type: "hello" });
`;

const envKeys = [
  "AKAN_RSC_WORKER_PATH",
  "AKAN_RSC_WORKER_IDLE_SECONDS",
  "AKAN_TEST_RSC_DIR",
  "AKAN_COMMAND_TYPE",
  "NODE_ENV",
] as const;
const saved = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
const cleanups: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
  for (const key of envKeys) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

const isRunning = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const until = async (condition: () => boolean, what: string) => {
  const deadline = Date.now() + 8_000;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await Bun.sleep(10);
  }
};

//? The variable takes whole seconds; `idleMs` hands the host a shorter limit, for a test that only has to sit it out.
const start = async ({ seconds = "1", idleMs = 0, files = [] as string[] } = {}) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "akan-rsc-idle-"));
  fs.mkdirSync(path.join(dir, "spawned"));
  fs.writeFileSync(path.join(dir, "worker.ts"), workerSource);
  for (const file of files) fs.writeFileSync(path.join(dir, file), "");
  process.env.AKAN_RSC_WORKER_PATH = path.join(dir, "worker.ts");
  process.env.AKAN_TEST_RSC_DIR = dir;
  process.env.NODE_ENV = "production";
  if (seconds) process.env.AKAN_RSC_WORKER_IDLE_SECONDS = seconds;
  else delete process.env.AKAN_RSC_WORKER_IDLE_SECONDS;
  if (idleMs) {
    const parse = MemoryLimit.parsePositiveIntEnv.bind(MemoryLimit);
    const limit = spyOn(MemoryLimit, "parsePositiveIntEnv").mockImplementation((key) =>
      key === "AKAN_RSC_WORKER_IDLE_SECONDS" ? idleMs / 1_000 : parse(key),
    );
    cleanups.push(() => limit.mockRestore());
  }
  const lines: LogRecord[] = [];
  cleanups.push(
    Logger.addSink(({ record }) => {
      if (record.name === "RscWorker") lines.push(record);
    }),
  );
  const rsc = new RscWorker({ pagesBundlePath: "pages-1.js", pagesBundleBuildId: 1 } as unknown as BaseBuildArtifact, {
    failBeforeReady: true,
  });
  const pids = () => fs.readdirSync(path.join(dir, "spawned")).map(Number);
  cleanups.push(async () => {
    rsc.kill();
    await until(() => pids().every((pid) => !isRunning(pid)), "the stub workers' exit");
    TestFolders.removeNow(dir);
  });
  const state = () => rsc.getMetrics().rscWorkerStatus;
  const render = (pathname = "/x") => rsc.renderWithMeta(new Request(`http://localhost${pathname}`));
  const asleep = () => until(() => state() === "idle", "the idle stop");
  const logged = (text: string) => lines.some(({ message }) => message.includes(text));
  return { rsc, dir, pids, state, render, asleep, logged };
};

describe("RscWorker idle stop", () => {
  test("unset, the worker stays", async () => {
    const { rsc, pids, state } = await start({ seconds: "" });
    await rsc.ready;
    await Bun.sleep(300);
    expect(state()).toBe("ready");
    expect(pids().every(isRunning)).toBe(true);
  }, 20_000);

  test("under `akan start`, the worker stays", async () => {
    process.env.AKAN_COMMAND_TYPE = "start";
    const { rsc, state } = await start({ idleMs: 150 });
    await rsc.ready;
    await Bun.sleep(300);
    expect(state()).toBe("ready");
  }, 20_000);

  test("an idle worker stops, reads as idle and ready to serve, and is no crash", async () => {
    const { rsc, pids, asleep, logged } = await start();
    await rsc.ready;
    await until(() => rsc.getMetrics().rscWorkerRssBytes === 4242, "the metrics sample");
    await asleep();
    await until(() => pids().every((pid) => !isRunning(pid)), "the worker's exit");
    await Bun.sleep(400);

    expect(pids()).toHaveLength(1);
    expect(rsc.status).toBe("ready");
    const metrics = rsc.getMetrics();
    expect(metrics).toMatchObject({ rscWorkerStatus: "idle", rscWorkerRestartCount: 0 });
    expect(metrics.rscWorkerPid).toBeUndefined();
    expect(metrics.rscWorkerRssBytes).toBeUndefined();
    expect(rsc.metricFamilies().map(({ name }) => name)).toEqual(["t_total"]);
    expect(logged("worker idle for")).toBe(true);
    expect(logged("crashed")).toBe(false);
  }, 20_000);

  test("many first requests start one worker, and it stops again", async () => {
    const { rsc, pids, render, asleep } = await start({ idleMs: 250 });
    await rsc.ready;
    await asleep();
    const results = await Promise.all([...Array.from({ length: 30 }, () => render()), rsc.listPagePrompts()]);
    expect(results).toHaveLength(31);
    expect(pids()).toHaveLength(2);
    await asleep();
  }, 20_000);

  test("a request that arrives while the worker is stopping gets a new one, unharmed by the old one's exit", async () => {
    const { rsc, pids, state, render, asleep, logged } = await start({ files: ["slow-stop"] });
    await rsc.ready;
    const [oldPid = 0] = pids();
    await asleep();
    //? Windows has no SIGTERM to handle: the old worker is gone at once there.
    if (process.platform !== "win32") expect(isRunning(oldPid)).toBe(true);
    expect((await render()).type).toBe("not-found");
    await until(() => !isRunning(oldPid), "the old worker's exit");
    expect((await render()).type).toBe("not-found");
    expect(state()).toBe("ready");
    expect(rsc.getMetrics().rscWorkerRssBytes).toBe(4242);
    expect(pids()).toHaveLength(2);
    expect(logged("crashed")).toBe(false);
  }, 20_000);

  test("a stopping worker's last sample is not kept", async () => {
    const { rsc, pids, asleep } = await start({ idleMs: 250, files: ["slow-stop"] });
    await rsc.ready;
    await asleep();
    await until(() => pids().every((pid) => !isRunning(pid)), "the worker's exit");
    expect(rsc.getMetrics().rscWorkerRssBytes).toBeUndefined();
  }, 20_000);

  test("a response that streams past the limit keeps its worker, and the wait counts from its end", async () => {
    const { rsc, pids, state, render, asleep } = await start();
    await rsc.ready;
    const result = await render("/stream");
    if (result.type !== "stream") throw new Error(`expected a stream, got ${result.type}`);
    await new Response(result.stream).arrayBuffer();
    const endedAt = performance.now();
    expect(state()).toBe("ready");
    expect(pids()).toHaveLength(1);
    await asleep();
    expect(performance.now() - endedAt).toBeGreaterThan(900);
  }, 20_000);

  test("a crash restarts with backoff, and the worker it brings up stops when idle", async () => {
    const { rsc, pids, render, asleep, logged } = await start({ idleMs: 250 });
    await rsc.ready;
    const failed = await render("/exit").catch((error: unknown) => error);
    expect(AkanError.is(failed, "rscWorkerStopped")).toBe(true);
    await until(() => logged("crashed"), "the crash line");
    await asleep();
    expect(pids()).toHaveLength(2);
    expect(rsc.getMetrics().rscWorkerRestartCount).toBe(1);
  }, 20_000);

  test("a bundle that broke while the worker was stopped takes readiness down, and backs off", async () => {
    const { rsc, dir, render, asleep, logged } = await start({ idleMs: 250 });
    await rsc.ready;
    await asleep();
    fs.writeFileSync(path.join(dir, "broken"), "");
    const failed = await render().catch((error: unknown) => error);
    expect(AkanError.is(failed, "rscWorkerStopped")).toBe(true);
    expect(rsc.status).not.toBe("ready");
    expect(logged("broken bundle")).toBe(true);

    fs.rmSync(path.join(dir, "broken"));
    await until(() => rsc.status === "ready", "the recovery");
    expect((await render()).type).toBe("not-found");
  }, 20_000);

  test("a rolling recycle hands over first, then the new worker stops; an idle one is not recycled", async () => {
    const { rsc, pids, asleep } = await start({ idleMs: 250 });
    await rsc.ready;
    expect(rsc.restartWhenIdle("test")).toBe(true);
    await asleep();
    expect(pids()).toHaveLength(2);
    expect(rsc.restartWhenIdle("test")).toBe(false);
    expect(rsc.getMetrics().rscWorkerRecycleCount).toBe(1);
  }, 20_000);

  test("a reload while stopped starts a worker on the new bundle", async () => {
    const { rsc, asleep } = await start({ idleMs: 250 });
    await rsc.ready;
    await asleep();
    const adopted = await rsc.reload({ clientManifest: {}, buildId: 2, pagesBundlePath: "pages-2.js" });
    expect(adopted).toEqual({ pagesBundlePath: "pages-2.js", buildId: 2 });
    await asleep();
    expect((await rsc.listPagePrompts()).map(({ name }) => name)).toEqual(["pages-2.js"]);
  }, 20_000);

  test("kill() while stopped spawns nothing more", async () => {
    const { rsc, pids, render, asleep } = await start({ idleMs: 250 });
    await rsc.ready;
    await asleep();
    rsc.kill();
    const failed = await render().catch((error: unknown) => error);
    expect(AkanError.is(failed, "rscWorkerStopped")).toBe(true);
    expect(rsc.status).toBe("stopped");
    expect(pids()).toHaveLength(1);
  }, 20_000);

  test("kill() while starting fails what waits and stops the worker", async () => {
    const { rsc, dir, pids, state, render, asleep } = await start({ idleMs: 250 });
    await rsc.ready;
    await asleep();
    fs.writeFileSync(path.join(dir, "hold"), "");
    const waiting = render().catch((error: unknown) => error);
    await until(() => pids().length === 2, "the new worker");
    expect(state()).toBe("starting");
    expect(rsc.status).toBe("ready");
    rsc.kill();
    expect(AkanError.is(await waiting, "rscWorkerStopped")).toBe(true);
    await until(() => pids().every((pid) => !isRunning(pid)), "the exit");
    expect(rsc.status).toBe("stopped");
  }, 20_000);

  test("a woken worker that never gets ready stops counting as ready", () => {
    const now = performance.now();
    expect(RscWorkerIdle.readiness({ status: "starting", wokeAtMono: now })).toBe("ready");
    expect(RscWorkerIdle.readiness({ status: "starting", wokeAtMono: now - 11_000 })).toBe("starting");
    expect(RscWorkerIdle.readiness({ status: "starting", wokeAtMono: null })).toBe("starting");
    expect(RscWorkerIdle.readiness({ status: "restarting", wokeAtMono: null })).toBe("restarting");
  });
});
