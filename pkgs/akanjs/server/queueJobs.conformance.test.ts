import { afterEach, describe, expect, spyOn, test } from "bun:test";
import path from "node:path";
import type { DatabaseMode } from "akanjs";
import { type BackendEnv, resetEnvCache } from "akanjs/base";
import type { AkanJob } from "akanjs/service";
import { internal } from "../signal/internal";
import { serverSignal } from "../signal/serverSignal";
import { DatabaseSignal } from "../signal/signalRegistry";
import { ConformanceEnv } from "../test/conformance";
import { AkanServer } from "./akanServer";
import { metricRegistry } from "./metrics/metricRegistry";
import { QueueGauges } from "./metrics/queueGauges";
import { createCrossLib, CrossItemEndpoint, crossItemServiceModel, CrossItemSlice } from "./multiInstance.fixture";

const fresh = () => ({ now: 0, most: 0, full: 1, runs: [] as number[], failed: [] as string[], isMended: false });
const seen = fresh();

class BillInternal extends internal(crossItemServiceModel, (builder) => ({
  bill: builder
    .process(Boolean, { concurrency: 3, onFailed: (job) => void seen.failed.push(job.id) })
    .msg("title", String)
    .exec(async (title, job) => {
      seen.runs.push(job.attemptsMade);
      seen.now += 1;
      seen.most = Math.max(seen.most, seen.now);
      await until(() => seen.most >= seen.full);
      await Bun.sleep(50);
      seen.now -= 1;
      if (!seen.isMended) throw new Error(`no paper for ${title}`);
      return true;
    }),
  onBatchOnly: builder.process(Boolean, { serverMode: "batch" }).exec(() => true),
  everyHour: builder.interval(3_600_000).exec(() => undefined),
})) {}
class BillSignal extends serverSignal(CrossItemEndpoint, BillInternal) {}
const billSignal = new DatabaseSignal(BillInternal, CrossItemEndpoint, CrossItemSlice, BillSignal);

const until = async (condition: () => boolean | Promise<boolean>, timeoutMs = 10_000) => {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error(`condition not met within ${timeoutMs}ms`);
    await Bun.sleep(10);
  }
};

const jobsShown = (queue: string) =>
  Object.fromEntries(
    (metricRegistry.snapshot().find(({ name }) => name === "akan_queue_jobs")?.samples ?? []).flatMap((sample) =>
      sample.labels.queue === queue && "value" in sample ? [[sample.labels.state, sample.value]] : [],
    ),
  );

const modes: DatabaseMode[] = [
  "single",
  ...(ConformanceEnv.has("a server's queue", "redis") ? (["multiple"] as const) : []),
];

for (const mode of modes)
  describe(`the queue of a running server (${mode})`, () => {
    const cleanups: (() => Promise<unknown> | unknown)[] = [];
    afterEach(async () => {
      for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
      Object.assign(seen, fresh());
    });

    const deployment = async () => {
      const before = { ...process.env };
      const { dir, remove } = await ConformanceEnv.tempDir("akan-queue-jobs");
      const env = {
        workspaceRoot: dir,
        solid: { filePath: path.join(dir, "solid.db"), queuePollIntervalMs: 20 },
        database: { sqlite: { filePath: path.join(dir, "akan.db"), journalMode: "WAL", busyTimeoutMs: 1000 } },
      } as BackendEnv;
      for (const key of ConformanceEnv.deploymentEnvKeys) delete process.env[key];
      Object.assign(process.env, {
        AKAN_PUBLIC_APP_NAME: "queueJobs",
        AKAN_PUBLIC_REPO_NAME: ConformanceEnv.uniqueName("queue").toLowerCase(),
        AKAN_PUBLIC_SERVE_DOMAIN: "example.com",
        AKAN_PUBLIC_ENV: "testing",
        AKAN_PUBLIC_OPERATION_MODE: "local",
        AKAN_DATABASE_MODE: mode,
        ...(mode === "single" ? {} : { REDIS_URI: ConformanceEnv.url("redis") as string }),
      });
      resetEnvCache();
      const everyMs = Object.getOwnPropertyDescriptor(QueueGauges, "everyMs") as PropertyDescriptor;
      Object.defineProperty(QueueGauges, "everyMs", { ...everyMs, value: 20 });
      cleanups.push(remove, () => {
        Object.defineProperty(QueueGauges, "everyMs", everyMs);
        for (const key of Object.keys(process.env)) if (!(key in before)) delete process.env[key];
        Object.assign(process.env, before);
        resetEnvCache();
      });
      return () => new AkanServer("queueJobs", env, "federation", createCrossLib(billSignal));
    };

    const started = async (serverOf: () => AkanServer) => {
      const server = await serverOf().start({ listen: false });
      cleanups.push(async () => await server.stop());
      const signal = server.getSignal<{ bill: (title: string) => Promise<AkanJob> }>("crossItem");
      return async (title: string) => await signal.bill(title);
    };

    test("shows the jobs of each process in its metrics, and runs as many at once as one says", async () => {
      const bill = await started(await deployment());
      seen.full = 3;
      for (let idx = 0; idx < 6; idx++) await bill(`bill ${idx}`);
      await until(() => jobsShown("bill").failed === 6);
      expect(jobsShown("bill")).toEqual({ waiting: 0, delayed: 0, running: 0, failed: 6 });
      expect(jobsShown("onBatchOnly")).toEqual({ waiting: 0, delayed: 0, running: 0, failed: 0 });
      expect(jobsShown("everyHour")).toEqual({});
      expect(seen.most).toBe(3);
    }, 30_000);

    test("hands a job that failed to the command beside it, which has it run again", async () => {
      const serverOf = await deployment();
      const bill = await started(serverOf);
      const said: string[] = [];
      const written = spyOn(process.stdout, "write").mockImplementation(((text: string, done?: () => void) => {
        said.push(text);
        done?.();
        return true;
      }) as typeof process.stdout.write);
      cleanups.push(() => written.mockRestore());
      const command = async (...argv: string[]) => await serverOf().runJobCommand(argv);
      const { id } = await bill("May");
      await until(() => seen.failed.length === 1);
      expect(await command("list", "bill")).toBe(0);
      expect(said.at(-1)).toMatch(new RegExp(`^${id}  \\S+Z  1 run  Error: no paper for May\n$`));
      expect(said.filter((text) => text.includes("WARN"))).toEqual([]);
      expect(seen.runs).toEqual([1]);

      seen.isMended = true;
      expect(await command("rerun", "bill", id)).toBe(0);
      await until(() => seen.runs.length === 2 && !seen.now);
      expect(seen.runs).toEqual([1, 1]);
      await until(() => jobsShown("bill").failed === 0);
      expect(await command("drop", "bill", id)).toBe(1);
      expect(said.at(-1)).toBe(`${id}  no failed job of bill\n`);
    }, 30_000);
  });
