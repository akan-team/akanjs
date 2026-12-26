import { afterEach, describe, expect, test } from "bun:test";
import { ConformanceEnv } from "../../test/conformance";
import { newBackend, openQueue, type QueueKind } from "./queue.conformance.fixture";

const kinds: QueueKind[] = ["solid", ...(ConformanceEnv.has("queue conformance", "redis") ? (["bull"] as const) : [])];
const clock = Date.now;
const leaseMs = 1_000;

const until = async (condition: () => boolean, timeoutMs = 10_000) => {
  const from = performance.now();
  while (!condition()) {
    if (performance.now() - from > timeoutMs) throw new Error(`condition not met within ${timeoutMs}ms`);
    await Bun.sleep(10);
  }
};

for (const kind of kinds) {
  describe(`queue conformance where the clock jumps (${kind})`, () => {
    const cleanups: (() => Promise<void>)[] = [];
    afterEach(async () => {
      Date.now = clock;
      for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
    });

    test.each([1, 2])(
      "one server leaves the job another one runs alone, with %i attempt(s)",
      async (attempts) => {
        const { location, remove } = await newBackend(kind);
        cleanups.push(remove);
        const seen = { runs: 0, ended: 0, failed: 0 };
        const { promise: finished, resolve: finish } = Promise.withResolvers<void>();
        const openServer = async () => {
          const { queue, close } = await openQueue(kind, location, { leaseMs });
          cleanups.push(close);
          return queue;
        };
        const run = async () => {
          seen.runs += 1;
          await finished;
          seen.ended += 1;
        };
        const onFailed = () => void (seen.failed += 1);
        const [server, other] = [await openServer(), await openServer()];
        server.registerProcessWorker("mail", run, { onFailed });
        await server.registerProcessQueue("mail", ["a"], { attempts });
        await until(() => seen.runs === 1);
        other.registerProcessWorker("mail", run, { onFailed });

        for (let hours = 1; hours <= 3; hours++) {
          Date.now = () => clock() + hours * 3_600_000;
          await Bun.sleep(leaseMs / 2);
        }
        finish();
        await until(() => seen.ended >= 1);
        await Bun.sleep(leaseMs * 2);
        expect(seen).toEqual({ runs: 1, ended: 1, failed: 0 });
        expect(await other.stats(["mail"])).toEqual([
          { name: "mail", waiting: 0, delayed: 0, running: 0, failed: 0, oldestWaitingMs: 0 },
        ]);
      },
      30_000,
    );
  });
}
