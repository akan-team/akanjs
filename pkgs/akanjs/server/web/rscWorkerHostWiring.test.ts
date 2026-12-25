import { afterEach, describe, expect, spyOn, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AkanError } from "akanjs/base";
import { Logger, type LogRecord } from "akanjs/common";
import { type ErrorReportContext, ErrorReporting } from "../../signal/errorReporting";
import { TestFolders } from "../../test/testFolders";
import type { BaseBuildArtifact } from "../buildArtifact";
import { ForwardedError } from "../shared/forwardedError";
import { RscWorker } from "./rscWorkerHost";

const workerSource = `import fs from "node:fs";
const dir = process.env.AKAN_TEST_RSC_DIR ?? "";
const mark = (kind) => {
  try {
    fs.writeFileSync(dir + "/" + kind + "/" + process.pid, "");
  } catch {}
};
process.on("disconnect", () => process.exit(0));
mark("spawned");
process.on("message", (message) => {
  if (message.type === "init") {
    if (fs.existsSync(dir + "/hold")) return;
    if (process.env.AKAN_TEST_RSC_SAY) console.log(process.env.AKAN_TEST_RSC_SAY);
    process.send?.({ type: "ready" });
    return;
  }
  if (message.type === "render") {
    const url = new URL(message.url);
    if (url.pathname === "/exit") process.exit(7);
    if (url.pathname === "/render-error") {
      const cause = { name: "Error", message: "row 42 had no price", stack: null, code: "rowMissing", cause: null };
      const error = { name: "TypeError", message: "price was undefined", stack: null, code: null, cause };
      const traceId = "0af7651916cd43dd8448eb211c80319c";
      const routeId = "/:lang/orders/:orderId";
      process.send?.({ type: "render-error", error, digest: "a1b2c3d4", routeId, traceId });
      process.send?.({ type: "not-found", requestId: message.requestId });
      return;
    }
    if (url.pathname === "/render-errors") {
      const traceId = "4bf92f3577b34da6a3ce929d0e0e4736";
      for (let row = 0; row < 5; row += 1) {
        const error = { name: "Error", message: "row " + row + " had no price", stack: null, code: null, cause: null };
        process.send?.({ type: "render-error", error, digest: "d" + row, routeId: "/:lang/orders", traceId });
      }
      process.send?.({ type: "not-found", requestId: message.requestId });
      return;
    }
    if (url.pathname === "/metrics") {
      process.send?.({ type: "not-found", requestId: message.requestId });
      const renders = Number(url.searchParams.get("renders"));
      const rssBytes = Number(url.searchParams.get("rssMb") ?? 0) * 1024 * 1024 || 4242;
      process.send?.({ type: "metrics", metrics: { rssBytes, rscRenderCount: renders } });
      return;
    }
    process.send?.({ type: "meta", requestId: message.requestId });
    if (url.pathname === "/held") {
      process.send?.({ type: "chunk", requestId: message.requestId, data: new Uint8Array([1]) });
      setInterval(() => {
        if (!fs.existsSync(dir + "/finish")) return;
        process.send?.({ type: "chunk", requestId: message.requestId, data: new Uint8Array([2]) });
        process.send?.({ type: "end", requestId: message.requestId });
      }, 10);
      return;
    }
    const chunks = Number(url.searchParams.get("chunks") ?? "1");
    for (let i = 0; i < chunks; i += 1)
      process.send?.({ type: "chunk", requestId: message.requestId, data: new Uint8Array([i % 256]) });
    return;
  }
  if (message.type === "page-prompts") {
    process.send?.({ type: "error", requestId: message.requestId, message: "prompts refused" });
    return;
  }
  if (message.type === "page-prompt.run") process.exit(7);
  process.send?.({ type: "log.records", records: [{ message: JSON.stringify(message) }] });
});
process.send?.({ type: "hello" });
`;

const env = {
  AKAN_RSC_WORKER_PATH: undefined as string | undefined,
  AKAN_TEST_RSC_DIR: undefined as string | undefined,
  AKAN_RSC_HOST_MAX_PENDING_CHUNKS: undefined as string | undefined,
  AKAN_RSC_WORKER_MAX_RENDER_COUNT: undefined as string | undefined,
  AKAN_RSC_WORKER_RECYCLE_GRACE_MS: undefined as string | undefined,
  AKAN_RSC_WORKER_MAX_RSS_MB: undefined as string | undefined,
  AKAN_MEMORY_LIMIT: undefined as string | undefined,
  AKAN_REPLICA: undefined as string | undefined,
  AKAN_TEST_RSC_SAY: undefined as string | undefined,
};
type EnvKey = keyof typeof env;
const saved = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]])) as typeof env;
const savedFormat = Logger.format;
const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
  for (const key of Object.keys(env) as EnvKey[]) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  Logger.format = savedFormat;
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
    await Bun.sleep(20);
  }
};

const startWorker = async (overrides: Partial<Record<EnvKey, string>> = {}) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "akan-rsc-wiring-"));
  fs.mkdirSync(path.join(dir, "spawned"));
  fs.writeFileSync(path.join(dir, "worker.ts"), workerSource);
  process.env.AKAN_RSC_WORKER_PATH = path.join(dir, "worker.ts");
  process.env.AKAN_TEST_RSC_DIR = dir;
  for (const [key, value] of Object.entries(overrides)) process.env[key] = value;
  const rsc = new RscWorker({
    pagesBundlePath: path.join(dir, "pages.js"),
    pagesBundleBuildId: 1,
  } as unknown as BaseBuildArtifact);
  const records: LogRecord[] = [];
  rsc.onLogRecords = (next) => records.push(...next);
  cleanups.push(async () => {
    rsc.kill();
    const exited = () => fs.readdirSync(path.join(dir, "spawned")).every((pid) => !isRunning(Number(pid)));
    await until(exited, "the stub workers' exit").finally(() => TestFolders.removeNow(dir));
  });
  await rsc.ready;
  const echoed = () =>
    records.flatMap((record) => (record.message.startsWith("{") ? [JSON.parse(record.message)] : []));
  return { rsc, dir, records, echoed };
};

describe("RscWorker collaborator wiring", () => {
  test("a render its reader cancels sends the worker a cancel for that request", async () => {
    const { rsc, echoed } = await startWorker();
    const result = await rsc.renderWithMeta(new Request("http://localhost/x"));
    if (result.type !== "stream") throw new Error(`expected a stream, got ${result.type}`);
    await result.stream.cancel();

    await until(() => echoed().some((message) => message.type === "cancel"), "the cancel");
    expect(echoed().filter((message) => message.type === "cancel")).toHaveLength(1);
    expect(rsc.getMetrics().rscPendingRenderCount).toBe(0);
  }, 20_000);

  test("a render past the host's chunk cap counts in the overflow metric and cancels the worker's render", async () => {
    const { rsc, echoed } = await startWorker({ AKAN_RSC_HOST_MAX_PENDING_CHUNKS: "2" });
    const result = await rsc.renderWithMeta(new Request("http://localhost/x?chunks=8"));
    expect(result.type).toBe("stream");

    await until(() => rsc.getMetrics().rscHostPendingChunkOverflowCount === 1, "the overflow count");
    await until(() => echoed().some((message) => message.type === "cancel"), "the cancel");
  }, 20_000);

  test("a call the worker answers with an error fails as rscWorkerFailed, and one it exits on as rscWorkerStopped", async () => {
    const { rsc } = await startWorker();

    const refused = await rsc.listPagePrompts().catch((error: unknown) => error);
    expect(AkanError.is(refused, "rscWorkerFailed")).toBe(true);
    expect(refused).toMatchObject({ statusCode: 500, message: "prompts refused" });

    const exited = await rsc
      .runPagePrompt({} as Parameters<typeof rsc.runPagePrompt>[0])
      .catch((error: unknown) => error);
    expect(AkanError.is(exited, "rscWorkerStopped")).toBe(true);
    expect(exited).toMatchObject({ statusCode: 500, message: "rsc worker exited with code 7" });
  }, 20_000);

  test("a render in flight when the worker exits, and one sent once it is killed, fail as rscWorkerStopped", async () => {
    const { rsc } = await startWorker();
    const hostLines: LogRecord[] = [];
    const removeSink = Logger.addSink((entry) => {
      if (entry.record.name === "RscWorker") hostLines.push(entry.record);
    });
    cleanups.push(async () => removeSink());

    const exited = await rsc.renderWithMeta(new Request("http://localhost/exit")).catch((error: unknown) => error);
    expect(AkanError.is(exited, "rscWorkerStopped")).toBe(true);
    expect(exited).toMatchObject({ statusCode: 500, message: "rsc worker exited with code 7" });
    await until(() => hostLines.some((record) => record.message.includes("worker crashed")), "the crash line");
    expect(hostLines.find((record) => record.message.includes("worker crashed"))?.level).toBe("warn");

    rsc.kill();
    const stopped = await rsc.renderWithMeta(new Request("http://localhost/x")).catch((error: unknown) => error);
    expect(AkanError.is(stopped, "rscWorkerStopped")).toBe(true);
    expect(stopped).toMatchObject({ statusCode: 500, message: "rsc worker is stopped" });
  }, 20_000);

  test("a reload in flight when kill() stops the worker fails as rscWorkerStopped", async () => {
    const { rsc, echoed } = await startWorker();
    const reload = rsc.reload({ clientManifest: {}, buildId: 2 }).catch((error: unknown) => error);
    await until(() => echoed().some((message) => message.type === "reload"), "the reload");

    rsc.kill();
    const failed = await reload;
    expect(AkanError.is(failed, "rscWorkerStopped")).toBe(true);
    //? 128 + SIGTERM: the stub, like the real worker, has no SIGTERM handler, which Windows could not run anyway.
    expect(failed).toMatchObject({ statusCode: 500, message: "rsc worker exited with code 143" });
  }, 20_000);

  test("a render error the worker sends reaches the app's reporter as an Error with its cause and digest", async () => {
    const reported: [Error, ErrorReportContext][] = [];
    ErrorReporting.use((error, context) => void reported.push([error, context]));
    cleanups.push(async () => ErrorReporting.use(null));
    const { rsc } = await startWorker();
    expect((await rsc.renderWithMeta(new Request("http://localhost/render-error"))).type).toBe("not-found");

    await until(() => reported.length === 1, "the report");
    const [error, context] = reported[0] ?? [];
    expect(error).toBeInstanceOf(ForwardedError);
    expect(error).toMatchObject({ name: "TypeError", message: "price was undefined" });
    expect((error as Error).cause).toMatchObject({ name: "Error", message: "row 42 had no price", code: "rowMissing" });
    expect(context).toEqual({
      source: "render",
      traceId: "0af7651916cd43dd8448eb211c80319c",
      endpoint: null,
      routeId: "/:lang/orders/:orderId",
      accountId: null,
      digest: "a1b2c3d4",
    });
  }, 20_000);

  test("of the render errors a worker sends for one request, the reporter gets three", async () => {
    const digests: (string | null)[] = [];
    ErrorReporting.use((_error, context) => void digests.push(context.digest));
    cleanups.push(async () => ErrorReporting.use(null));
    const { rsc } = await startWorker();
    expect((await rsc.renderWithMeta(new Request("http://localhost/render-errors"))).type).toBe("not-found");
    expect((await rsc.renderWithMeta(new Request("http://localhost/render-error"))).type).toBe("not-found");

    await until(() => digests.includes("a1b2c3d4"), "the next request's report");
    expect(digests).toEqual(["d0", "d1", "d2", "a1b2c3d4"]);
  }, 20_000);

  test("a cache invalidation reaches the worker", async () => {
    const { rsc, echoed } = await startWorker();
    rsc.invalidateRouteResultCache({ reason: "test", tags: ["post"] });

    await until(() => echoed().some((message) => message.type === "invalidate-cache"), "the invalidation");
    expect(echoed().find((message) => message.type === "invalidate-cache")).toEqual({
      type: "invalidate-cache",
      reason: "test",
      tags: ["post"],
    });
  }, 20_000);

  test("the worker's metrics show under rscWorker* names, and a render count at its cap recycles the worker", async () => {
    const { rsc } = await startWorker({ AKAN_RSC_WORKER_MAX_RENDER_COUNT: "5" });
    const firstPid = rsc.getMetrics().rscWorkerPid;
    expect((await rsc.renderWithMeta(new Request("http://localhost/metrics?renders=4"))).type).toBe("not-found");
    await until(() => rsc.getMetrics().rscRenderCount === 4, "the metrics sample");
    expect(rsc.getMetrics()).toMatchObject({ rscWorkerRssBytes: 4242, rscWorkerRecycleCount: 0 });

    expect((await rsc.renderWithMeta(new Request("http://localhost/metrics?renders=5"))).type).toBe("not-found");
    await until(() => rsc.getMetrics().rscWorkerRecycleCount === 1, "the recycle");
    expect(rsc.getMetrics().rscWorkerLastRecycleReason).toBe("renderCount>5");
    await until(() => rsc.status === "ready" && rsc.getMetrics().rscWorkerPid !== firstPid, "the replacement");
  }, 20_000);

  describe("the memory one worker may take of a container of 1000 MiB", () => {
    const replacedAt = async (rssMb: number, overrides: Partial<Record<EnvKey, string>>) => {
      const { rsc } = await startWorker({ AKAN_MEMORY_LIMIT: "1000mb", ...overrides });
      expect((await rsc.renderWithMeta(new Request(`http://localhost/metrics?rssMb=${rssMb}`))).type).toBe("not-found");
      //? A replaced worker's sample is dropped with it, so the count tells of one that had time to be replaced.
      const sampled = () => rsc.getMetrics().rscWorkerRssBytes ?? rsc.getMetrics().rscWorkerRecycleCount;
      await until(() => !!sampled(), "a sample");
      return rsc.getMetrics().rscWorkerLastRecycleReason;
    };

    test("is 55% for the only worker, whether or not batch replicas run beside it", async () => {
      expect(await replacedAt(540, { AKAN_REPLICA: "0,0,1" })).toBeUndefined();
      expect(await replacedAt(540, { AKAN_REPLICA: "1,3,0" })).toBeUndefined();
      expect(await replacedAt(560, { AKAN_REPLICA: "1,3,0" })).toBe("rss>550MiB");
    }, 20_000);

    test("is shared by the workers of all replicas that serve pages", async () => {
      expect(await replacedAt(270, { AKAN_REPLICA: "1,1,1" })).toBeUndefined();
      expect(await replacedAt(280, { AKAN_REPLICA: "1,1,1" })).toBe("rss>275MiB");
    }, 20_000);

    test("never falls to what a worker needs to run at all", async () => {
      expect(await replacedAt(250, { AKAN_REPLICA: "8,0,0" })).toBeUndefined();
      expect(await replacedAt(260, { AKAN_REPLICA: "8,0,0" })).toBe("rss>256MiB");
      expect(await replacedAt(170, { AKAN_REPLICA: "8,0,0", AKAN_MEMORY_LIMIT: "300mb" })).toBe("rss>165MiB");
    }, 20_000);

    test("stays as written in AKAN_RSC_WORKER_MAX_RSS_MB", async () => {
      expect(await replacedAt(890, { AKAN_REPLICA: "4,0,0", AKAN_RSC_WORKER_MAX_RSS_MB: "900" })).toBeUndefined();
    }, 20_000);

    const reporting = async (overrides: Partial<Record<EnvKey, string>>) => {
      const { rsc } = await startWorker({ AKAN_MEMORY_LIMIT: "1000mb", ...overrides });
      const warnings: string[] = [];
      const removeSink = Logger.addSink(({ record }) => {
        if (record.name === "RscWorker" && record.level === "warn") warnings.push(record.message);
      });
      cleanups.push(async () => removeSink());
      const count = () => rsc.getMetrics().rscWorkerRecycleCount ?? 0;
      /** How often the worker was replaced in all, once it has reported this much, which it has not before. */
      const report = async (rssMb: number) => {
        const [pid, before] = [rsc.getMetrics().rscWorkerPid, count()];
        await rsc.renderWithMeta(new Request(`http://localhost/metrics?rssMb=${rssMb}`));
        const sampled = () => rsc.getMetrics().rscWorkerRssBytes === rssMb * 1024 * 1024;
        await until(() => count() > before || sampled(), "a sample");
        if (count() > before)
          await until(() => rsc.getMetrics().rscWorkerPid !== pid && rsc.status === "ready", "the next one");
        return count();
      };
      return { report, warnings };
    };

    test("grows with a worker that needs more than its share, which is replaced once and named once in the log", async () => {
      const { report, warnings } = await reporting({ AKAN_REPLICA: "1,1,1" });
      expect(await report(290)).toBe(1);
      expect(warnings).toEqual([]);
      for (const rssMb of [300, 310, 440, 500]) expect(await report(rssMb)).toBe(1);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain("back at 300 MiB, above its share of 275 MiB, so it may take up to 450 MiB");
      expect(warnings[0]).toContain("AKAN_RSC_WORKER_MAX_RSS_MB");
      expect(await report(560)).toBe(2);
    }, 20_000);

    test("still ends a worker that takes hours to reach it, which is a leak", async () => {
      const { report, warnings } = await reporting({ AKAN_REPLICA: "1,1,1" });
      expect(await report(300)).toBe(1);
      const now = performance.now.bind(performance);
      const clock = spyOn(performance, "now").mockImplementation(() => now() + 61 * 60_000);
      cleanups.push(async () => clock.mockRestore());
      expect(await report(310)).toBe(2);
      expect(warnings).toEqual([]);
    }, 20_000);

    test("does not grow past what somebody set", async () => {
      const { report, warnings } = await reporting({ AKAN_REPLICA: "1,1,1", AKAN_RSC_WORKER_MAX_RSS_MB: "275" });
      expect(await report(300)).toBe(1);
      expect(await report(310)).toBe(2);
      expect(warnings).toEqual([]);
    }, 20_000);
  });

  test("kill() during a rolling recycle also stops the worker being replaced", async () => {
    const { rsc, dir } = await startWorker();
    const oldPid = rsc.getMetrics().rscWorkerPid;
    fs.writeFileSync(path.join(dir, "hold"), "");
    expect(rsc.restartWhenIdle("test")).toBe(true);
    await until(() => rsc.getMetrics().rscWorkerPid !== oldPid, "the replacement");
    rsc.kill();

    await until(() => !isRunning(Number(oldPid)), "the replaced worker's kill");
  }, 20_000);

  describe("a worker over its limit that always has a render under way", () => {
    const replacedUnderLoad = async () => {
      const started = await startWorker({
        AKAN_RSC_WORKER_MAX_RENDER_COUNT: "5",
        AKAN_RSC_WORKER_RECYCLE_GRACE_MS: "30",
      });
      const { rsc } = started;
      const oldPid = Number(rsc.getMetrics().rscWorkerPid);
      const held = await rsc.renderWithMeta(new Request("http://localhost/held"));
      if (held.type !== "stream") throw new Error(`expected a stream, got ${held.type}`);
      expect((await rsc.renderWithMeta(new Request("http://localhost/metrics?renders=5"))).type).toBe("not-found");
      await until(() => rsc.getMetrics().rscWorkerRecycleCount === 1, "the recycle");
      expect(rsc.status).toBe("ready");
      expect((await rsc.renderWithMeta(new Request("http://localhost/metrics?renders=1"))).type).toBe("not-found");
      expect(rsc.getMetrics().rscWorkerPid).not.toBe(oldPid);
      expect(isRunning(oldPid)).toBe(true);
      return { ...started, oldPid, stream: held.stream };
    };

    test("is replaced, and stops once it has finished what it was rendering", async () => {
      const { rsc, dir, oldPid, stream } = await replacedUnderLoad();
      fs.writeFileSync(path.join(dir, "finish"), "");
      expect([...(await new Response(stream).bytes())]).toEqual([1, 2]);
      await until(() => !isRunning(oldPid), "the replaced worker's exit");
      expect(rsc.getMetrics()).toMatchObject({ rscWorkerRestartCount: 0, rscPendingRenderCount: 0 });
    }, 20_000);

    test("stops as soon as the reader of its last render is gone", async () => {
      const { oldPid, stream } = await replacedUnderLoad();
      await stream.cancel();
      await until(() => !isRunning(oldPid), "the replaced worker's exit");
    }, 20_000);

    test("fails its own render alone when it dies, and the new worker keeps its renders", async () => {
      const { rsc, dir, oldPid, stream } = await replacedUnderLoad();
      const other = await rsc.renderWithMeta(new Request("http://localhost/held"));
      process.kill(oldPid, "SIGKILL");
      const failed = await new Response(stream).bytes().catch((error: unknown) => error);
      expect(AkanError.is(failed, "rscWorkerStopped")).toBe(true);
      fs.writeFileSync(path.join(dir, "finish"), "");
      expect(other.type === "stream" && [...(await new Response(other.stream).bytes())]).toEqual([1, 2]);
      expect(rsc.getMetrics().rscWorkerRestartCount).toBe(0);
    }, 20_000);

    test("is stopped 30 s after its replacement even when a render never ends", async () => {
      const { setTimeout: realTimeout } = globalThis;
      const timers = spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void, ms?: number) =>
        realTimeout(run, ms === 30_000 ? 200 : ms)) as typeof setTimeout);
      cleanups.push(async () => timers.mockRestore());
      const { oldPid, stream } = await replacedUnderLoad();
      const failed = await new Response(stream).bytes().catch((error: unknown) => error);
      expect(failed).toMatchObject({ message: "rsc worker was replaced before it finished the render" });
      await until(() => !isRunning(oldPid), "the replaced worker's exit");
    }, 20_000);
  });

  test("a worker's stdout reaches onLogRecords under ndjson", async () => {
    Logger.format = "ndjson";
    const { records } = await startWorker({ AKAN_TEST_RSC_SAY: "worker booted" });

    await until(() => records.some((record) => record.message === "worker booted"), "the worker's stdout line");
    expect(records.find((record) => record.message === "worker booted")).toMatchObject({
      stream: "stdout",
      role: "rsc-worker",
    });
  }, 20_000);

  test("an artifact that fails to read throws before any worker is spawned", () => {
    const spawn = spyOn(Bun, "spawn").mockImplementation(() => {
      throw new Error("spawned a worker");
    });
    try {
      expect(() => new RscWorker(null as unknown as BaseBuildArtifact)).toThrow(TypeError);
      expect(spawn).not.toHaveBeenCalled();
    } finally {
      spawn.mockRestore();
    }
  });
});
