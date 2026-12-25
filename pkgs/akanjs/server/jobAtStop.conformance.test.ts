import { afterAll, afterEach, describe, expect, spyOn, test } from "bun:test";
import path from "node:path";
import type { DatabaseMode } from "akanjs";
import { type BackendEnv, resetEnvCache } from "akanjs/base";
import type { AkanJob, AkanJobOptions } from "akanjs/service";
import { internal } from "../signal/internal";
import { serverSignal } from "../signal/serverSignal";
import { DatabaseSignal } from "../signal/signalRegistry";
import { ConformanceEnv } from "../test/conformance";
import { AkanServer } from "./akanServer";
import {
  createCrossLib,
  CrossItemEndpoint,
  type CrossItemService,
  crossItemServiceModel,
  CrossItemSlice,
} from "./multiInstance.fixture";

type Bill = (title: string, options?: AkanJobOptions) => Promise<AkanJob>;

const hooks = {
  work: async (_title: string, _job: AkanJob) => undefined as unknown,
  failed: (_job: AkanJob, _error: unknown) => undefined as unknown,
  tick: () => undefined as unknown,
};

class BillInternal extends internal(crossItemServiceModel, (builder) => ({
  bill: builder
    .process(Boolean, { onFailed: (job, error) => void hooks.failed(job, error) })
    .msg("title", String)
    .exec(async function (title, job) {
      await hooks.work(title, job);
      const { crossItemService } = this as unknown as { crossItemService: CrossItemService };
      await crossItemService.createCrossItem({ title, category: "bill", score: 1 });
      return true;
    }),
  everyMoment: builder.interval(20).exec(() => void hooks.tick()),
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

const modes: DatabaseMode[] = ["single"];
if (ConformanceEnv.has("a job at a stop", "redis")) {
  modes.push("multiple");
  if (ConformanceEnv.has("a job at a stop", "postgres")) modes.push("cluster");
}

for (const mode of modes)
  describe(`a server stopped under a running job (${mode})`, () => {
    const cleanups: (() => Promise<void>)[] = [];
    const before = { ...process.env };

    const deployment = async () => {
      const { dir, remove } = await ConformanceEnv.tempDir("akan-job-at-stop");
      cleanups.push(remove);
      const env = {
        workspaceRoot: dir,
        solid: { filePath: path.join(dir, "solid.db"), queuePollIntervalMs: 20 },
        database: { sqlite: { filePath: path.join(dir, "akan.db"), journalMode: "WAL", busyTimeoutMs: 1000 } },
      } as BackendEnv;
      if (mode === "cluster") {
        const { url, drop } = await ConformanceEnv.postgresSchema("akan_job_at_stop");
        cleanups.push(drop);
        env.database = { postgres: { url } } as BackendEnv["database"];
      }
      const repoName = ConformanceEnv.uniqueName("stop").toLowerCase();
      for (const key of ConformanceEnv.deploymentEnvKeys) delete process.env[key];
      Object.assign(process.env, {
        AKAN_PUBLIC_APP_NAME: "jobAtStop",
        AKAN_PUBLIC_REPO_NAME: repoName,
        AKAN_PUBLIC_SERVE_DOMAIN: "example.com",
        AKAN_PUBLIC_ENV: "testing",
        AKAN_PUBLIC_OPERATION_MODE: "local",
        AKAN_DATABASE_MODE: mode,
        ...(mode === "single" ? {} : { REDIS_URI: ConformanceEnv.url("redis") as string }),
      });
      resetEnvCache();
      return async (shutdownTimeoutMs = 20_000) => {
        const server = new AkanServer("jobAtStop", env, "all", createCrossLib(billSignal)).setShutdownTimeout(
          shutdownTimeoutMs,
        );
        await server.start({ listen: false });
        cleanups.push(async () => {
          if (server.status === "running") await server.stop();
        });
        const signal = server.getSignal<{ bill: Bill }>("crossItem");
        const items = server.getService<CrossItemService>("crossItem");
        return { server, bill: signal.bill.bind(signal) as Bill, items };
      };
    };

    afterEach(async () => {
      Object.assign(hooks, { work: async () => undefined, failed: () => undefined, tick: () => undefined });
      for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
    });
    afterAll(() => {
      for (const key of Object.keys(process.env)) if (!(key in before)) delete process.env[key];
      Object.assign(process.env, before);
      resetEnvCache();
    });

    test("lets the job write what it came to write, and starts nothing else meanwhile", async () => {
      const boot = await deployment();
      const { server, bill } = await boot();
      const started: string[] = [];
      const failed: unknown[] = [];
      const running = Promise.withResolvers<void>();
      const paid = Promise.withResolvers<void>();
      let ticks = 0;
      Object.assign(hooks, {
        work: async (title: string) => {
          started.push(title);
          running.resolve();
          await paid.promise;
        },
        failed: (_job: AkanJob, error: unknown) => failed.push(String(error)),
        tick: () => ticks++,
      });
      await bill("first");
      await running.promise;
      await bill("second");
      const stopping = server.stop();
      await Bun.sleep(100);
      const ticksAtStop = ticks;
      await Bun.sleep(200);
      expect(ticks).toBe(ticksAtStop);
      paid.resolve();
      await stopping;
      expect({ started, failed }).toEqual({ started: ["first"], failed: [] });

      const { items } = await boot();
      const titles = async () => (await items.listInCategory("bill")).map(({ title }) => title);
      await until(async () => (await titles()).length === 2);
      expect({ started, failed, titles: (await titles()).toSorted() }).toEqual({
        started: ["first", "second"],
        failed: [],
        titles: ["first", "second"],
      });
    }, 30_000);

    test("hands a job that outlasts the stop to the next server, its only attempt not spent", async () => {
      const boot = await deployment();
      const { server, bill } = await boot(1_000);
      const attempts: number[] = [];
      const failed: unknown[] = [];
      const running = Promise.withResolvers<void>();
      const never = Promise.withResolvers<void>();
      Object.assign(hooks, {
        work: async (_title: string, job: AkanJob) => {
          attempts.push(job.attemptsMade);
          running.resolve();
          if (attempts.length === 1) await never.promise;
        },
        failed: (_job: AkanJob, error: unknown) => failed.push(String(error)),
      });
      const said = spyOn(server.getAdaptor(mode === "single" ? "solidQueue" : "bullQueue").logger, "warn");
      await bill("long");
      await running.promise;
      const since = performance.now();
      await server.stop();
      expect(performance.now() - since).toBeLessThan(1_000);
      expect(said.mock.calls.flat()).toEqual([expect.stringContaining("bill/")]);

      const { items } = await boot();
      await until(async () => (await items.listInCategory("bill")).length === 1);
      expect({ attempts, failed }).toEqual({ attempts: [1, 1], failed: [] });
      never.resolve();
    }, 30_000);

    test("stops at once when no job runs", async () => {
      const boot = await deployment();
      const { server } = await boot(4_000);
      const since = performance.now();
      await server.stop();
      expect(performance.now() - since).toBeLessThan(1_500);
    }, 30_000);
  });
