import { Database } from "bun:sqlite";
import { afterAll, afterEach, describe, expect, test } from "bun:test";
import path from "node:path";
import { AkanError } from "akanjs/base";
import { ConformanceEnv } from "../../test/conformance";
import type { AkanJob } from "../ipcTypes";
import type { BullQueue } from "./queue.adaptor";
import { newBackend, openQueue, type QueueKind } from "./queue.conformance.fixture";
import { SolidQueue } from "./solidQueue.adaptor";

// Solid's answers are the contract, except where `PLAN.md` decided otherwise (D9: priority reads the way bullmq reads
// it). A known divergence is `test.failingIf(<kind>)` with its id from `local/database-modes/01-multiple-redis.md`.

const instanceEntry = path.join(import.meta.dir, "queue.conformance.instance.ts");

/** Has another process take the next "mail" job and kills it while the job runs, as a container out of memory is. */
const killedMidRun = async (kind: QueueKind, location: string, leaseMs: number) => {
  const child = Bun.spawn(["bun", instanceEntry], {
    cwd: path.join(import.meta.dir, "../.."),
    env: { ...ConformanceEnv.isolatedProcessEnv(), AKAN_TEST_QUEUE: JSON.stringify({ kind, location, leaseMs }) },
    stdout: "pipe",
    stderr: "inherit",
  });
  let said = "";
  for await (const chunk of child.stdout) {
    said += new TextDecoder().decode(chunk);
    if (said.includes("\n")) break;
  }
  child.kill("SIGKILL");
  await child.exited;
  return said.trim();
};

/** What a server finds after the one that runs the job stood still: a run whose lease is over. */
const loseLease = async (queue: SolidQueue | BullQueue, location: string, id: string) => {
  if (!(queue instanceof SolidQueue)) {
    await queue.redis.del(`${queue.prefix}:mail:${id}:lock`);
    return;
  }
  const db = new Database(location);
  db.query(`UPDATE "_akan_solid_jobs" SET "lockedUntil" = 0 WHERE "id" = ?`).run(id);
  db.close();
};

const until = async (condition: () => boolean | Promise<boolean>, timeoutMs = 10_000) => {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error(`condition not met within ${timeoutMs}ms`);
    await Bun.sleep(10);
  }
};

interface Timeline {
  now: () => number;
  pass: (ms: number) => Promise<void>;
}

//? bullmq schedules a retry on Redis by the wall clock, so only Solid's time is the test's to move.
const wallTimeline: Timeline = { now: () => Date.now(), pass: async (ms) => await Bun.sleep(ms) };

//? A millisecond a step, each settled before the next, so an attempt runs and records the very millisecond it fell due.
const steppedTimeline = (queue: SolidQueue): Timeline => {
  let at = Date.now();
  queue.now = () => at;
  return {
    now: () => at,
    pass: async (ms) => {
      //? A run the caller just saw start settles first: its retry time is counted from the clock as it fails.
      await new Promise((resolve) => setImmediate(resolve));
      for (let step = 0; step < ms; step++) {
        at += 1;
        queue.wake();
        await new Promise((resolve) => setImmediate(resolve));
      }
    },
  };
};

const kinds: QueueKind[] = ["solid", ...(ConformanceEnv.has("queue conformance", "redis") ? (["bull"] as const) : [])];

for (const kind of kinds) {
  describe(`queue conformance (${kind})`, () => {
    const cleanups: (() => Promise<void>)[] = [];
    const openHeard = async (location: string, options?: { leaseMs?: number }) => {
      const opened = await openQueue(kind, location, options);
      cleanups.push(opened.close);
      return opened;
    };
    const open = async (location: string, options?: { leaseMs?: number }) => (await openHeard(location, options)).queue;
    const backend = async () => {
      const created = await newBackend(kind);
      cleanups.push(created.remove);
      return created.location;
    };
    const openTimed = async () => {
      const queue = await open(await backend());
      return { queue, timeline: queue instanceof SolidQueue ? steppedTimeline(queue) : wallTimeline };
    };

    afterEach(async () => {
      for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
    });
    afterAll(async () => {
      for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
    });

    test("[Q-1][Q-2] a job reaches its worker with its arguments", async () => {
      const queue = await open(await backend());
      const received: unknown[] = [];
      queue.registerProcessWorker("mail", async (job: AkanJob) => {
        received.push(job.data);
      });
      await queue.registerProcessQueue("mail", ["to@example.com", 3]);
      await until(() => received.length === 1);
      expect(received).toEqual([["to@example.com", 3]]);
    });

    test("[Q-1] two instances on one backend run every job exactly once", async () => {
      const location = await backend();
      const [first, second] = [await open(location), await open(location)];
      const runs: string[] = [];
      const handler = async (job: AkanJob) => {
        runs.push(job.id);
        await Bun.sleep(5);
      };
      first.registerProcessWorker("mail", handler);
      second.registerProcessWorker("mail", handler);
      const ids: string[] = [];
      for (let idx = 0; idx < 20; idx++) ids.push((await first.registerProcessQueue("mail", [idx])).id);
      await until(() => runs.length >= 20);
      await Bun.sleep(50);
      expect(runs.sort((a, b) => a.localeCompare(b))).toEqual(ids.sort((a, b) => a.localeCompare(b)));
    });

    describe("a worker with a concurrency", () => {
      const busyWorker = (queue: Awaited<ReturnType<typeof open>>, options?: { concurrency: number }, full = 1) => {
        const seen = { ids: [] as string[], order: [] as unknown[], now: 0, most: 0 };
        const isFull = Promise.withResolvers<void>();
        queue.registerProcessWorker(
          "mail",
          async (job: AkanJob) => {
            seen.ids.push(job.id);
            seen.order.push(...(job.data as unknown[]));
            seen.now += 1;
            seen.most = Math.max(seen.most, seen.now);
            if (seen.now === full) isFull.resolve();
            await isFull.promise;
            await Bun.sleep(50);
            seen.now -= 1;
          },
          options,
        );
        return seen;
      };
      const enqueue = async (queue: Awaited<ReturnType<typeof open>>, count: number) => {
        const ids: string[] = [];
        for (let idx = 0; idx < count; idx++) ids.push((await queue.registerProcessQueue("mail", [idx])).id);
        return ids;
      };

      test("runs that many jobs at once and never more", async () => {
        const queue = await open(await backend());
        await enqueue(queue, 20);
        const seen = busyWorker(queue, { concurrency: 5 }, 5);
        await until(() => seen.ids.length === 20 && !seen.now, 10_000);
        expect(seen.most).toBe(5);
      }, 20_000);

      test("fills up again for jobs that come one by one", async () => {
        const queue = await open(await backend());
        const seen = busyWorker(queue, { concurrency: 5 }, 5);
        await Promise.all(
          Array.from({ length: 10 }, async (_, idx) => await queue.registerProcessQueue("mail", [idx])),
        );
        await until(() => seen.ids.length === 10 && !seen.now, 10_000);
        expect(seen.most).toBe(5);
      }, 20_000);

      test("runs one job after another in their order without it", async () => {
        const queue = await open(await backend());
        await enqueue(queue, 8);
        const seen = busyWorker(queue);
        await until(() => seen.ids.length === 8 && !seen.now, 10_000);
        expect({ most: seen.most, order: seen.order }).toEqual({ most: 1, order: [0, 1, 2, 3, 4, 5, 6, 7] });
      }, 20_000);

      test("runs no job twice where two servers run five each", async () => {
        const location = await backend();
        const [first, second] = [await open(location), await open(location)];
        const ids = await enqueue(first, 30);
        const [one, two] = [busyWorker(first, { concurrency: 5 }), busyWorker(second, { concurrency: 5 })];
        await until(() => one.ids.length + two.ids.length >= 30 && !one.now && !two.now, 10_000);
        expect([...one.ids, ...two.ids].sort()).toEqual(ids.sort());
        expect(Math.max(one.most, two.most)).toBeLessThanOrEqual(5);
      }, 20_000);

      describe("that stood still for longer than its lease", () => {
        const leaseMs = 300;
        const standingStill = async (concurrency: number, attempts: number, end: (job: AkanJob) => void) => {
          const queue = await open(await backend(), { leaseMs });
          const jobNum = Math.max(1, concurrency - 1);
          const seen = { runs: [] as number[], ended: 0, failed: [] as string[] };
          const stoodStill = Promise.withResolvers<void>();
          queue.registerProcessWorker(
            "mail",
            async (job: AkanJob) => {
              seen.runs.push(job.attemptsMade);
              if (seen.runs.length === jobNum) {
                await Bun.sleep(50);
                Bun.sleepSync(leaseMs * 2);
                stoodStill.resolve();
              }
              await stoodStill.promise;
              await Bun.sleep(leaseMs * 3);
              seen.ended += 1;
              end(job);
            },
            { concurrency, onFailed: (job) => void seen.failed.push(job.id) },
          );
          for (let idx = 0; idx < jobNum; idx++) await queue.registerProcessQueue("mail", [idx], { attempts });
          return { queue, seen, jobNum };
        };

        test.each([
          [1, 1],
          [1, 2],
          [5, 1],
          [5, 2],
        ])(
          "runs each job once, at %i with %i attempt(s)",
          async (concurrency, attempts) => {
            const { seen, jobNum } = await standingStill(concurrency, attempts, () => undefined);
            await until(() => seen.ended >= jobNum, 10_000);
            await Bun.sleep(leaseMs * 5);
            expect(seen).toEqual({ runs: Array.from({ length: jobNum }, () => 1), ended: jobNum, failed: [] });
          },
          30_000,
        );

        test.each([1, 5])(
          "spends no attempt on it, at %i",
          async (concurrency) => {
            const { seen, jobNum } = await standingStill(concurrency, 2, ({ attemptsMade }) => {
              if (attemptsMade === 1) throw new Error("refused at first");
            });
            await until(() => seen.ended >= jobNum * 2, 10_000);
            await Bun.sleep(leaseMs * 5);
            expect({ ...seen, runs: seen.runs.toSorted() }).toEqual({
              runs: [1, 2].flatMap((run) => Array.from({ length: jobNum }, () => run)),
              ended: jobNum * 2,
              failed: [],
            });
          },
          30_000,
        );
      });

      test("ends on a stop what ends in time and puts the rest back, no attempt spent", async () => {
        const location = await backend();
        const queue = await open(location);
        const seen: string[] = [];
        const run = (hangs: number[]) => async (job: AkanJob) => {
          const [idx = -1] = job.data as number[];
          seen.push(`${idx} run ${job.attemptsMade}`);
          await Bun.sleep(hangs.includes(idx) ? 5_000 : 100);
          seen.push(`${idx} done`);
        };
        await enqueue(queue, 8);
        queue.registerProcessWorker("mail", run([1, 3]), { concurrency: 5 });
        await until(() => seen.length === 5, 10_000);
        await queue.drain(600);
        expect(seen.toSorted()).toEqual([
          "0 done",
          "0 run 1",
          "1 run 1",
          "2 done",
          "2 run 1",
          "3 run 1",
          "4 done",
          "4 run 1",
        ]);
        seen.length = 0;
        const next = await open(location);
        next.registerProcessWorker("mail", run([]), { concurrency: 5 });
        await until(() => seen.length === 10, 10_000);
        expect(seen.toSorted()).toEqual([1, 3, 5, 6, 7].flatMap((idx) => [`${idx} done`, `${idx} run 1`]));
      }, 30_000);
    });

    describe("its numbers", () => {
      const none = { waiting: 0, delayed: 0, running: 0, failed: 0 };
      const statsOf = async (queue: Awaited<ReturnType<typeof open>>) => {
        const [stats] = await queue.stats(["mail"]);
        if (!stats) throw new Error("no numbers of mail");
        return stats;
      };

      test("count the jobs of each name by state, as another server sees them", async () => {
        const location = await backend();
        const [server, other] = [await open(location), await open(location)];
        const { promise: finished, resolve: finish } = Promise.withResolvers<void>();
        const failed: string[] = [];
        const run = async (job: AkanJob) => {
          const [kind] = job.data as string[];
          if (kind !== "slow") throw new Error("refused");
          await finished;
        };
        const worker = server.registerProcessWorker("mail", run, { onFailed: (job) => void failed.push(job.id) });
        await server.registerProcessQueue("mail", ["broken"]);
        await server.registerProcessQueue("mail", ["retried"], { attempts: 2, backoff: 60_000 });
        await server.registerProcessQueue("mail", ["slow"]);
        await server.registerProcessQueue("mail", ["later"], { delay: 60_000 });
        for (let idx = 0; idx < 3; idx++) await server.registerProcessQueue("mail", ["next"]);
        await until(() => failed.length === 1);
        await until(async () => (await statsOf(other)).running > 0);
        const [mail, invoice] = await other.stats(["mail", "invoice"]);
        expect(mail).toMatchObject({ name: "mail", waiting: 3, delayed: 2, running: 1, failed: 1 });
        expect(invoice).toEqual({ name: "invoice", ...none, oldestWaitingMs: 0 });
        const closed = worker.close();
        finish();
        await closed;
      });

      test("tell how long the first job has been due, the one others pass among them", async () => {
        const queue = await open(await backend());
        await queue.registerProcessQueue("mail", ["later"], { delay: 60_000 });
        expect((await statsOf(queue)).oldestWaitingMs).toBe(0);
        const askedAt = Date.now();
        await queue.registerProcessQueue("mail", ["passed"], { priority: 9 });
        await Bun.sleep(150);
        await queue.registerProcessQueue("mail", ["first"], { priority: 1 });
        await queue.registerProcessQueue("mail", ["plain"]);
        const { waiting, delayed, oldestWaitingMs } = await statsOf(queue);
        expect({ waiting, delayed }).toEqual({ waiting: 3, delayed: 1 });
        expect(oldestWaitingMs).toBeWithin(140, Date.now() - askedAt + 1);
      });

      test.if(kind === "bull")("leave the arguments of the first jobs in Redis", async () => {
        const queue = (await open(await backend())) as BullQueue;
        await queue.registerProcessQueue("mail", ["x".repeat(1_000_000)]);
        await queue.registerProcessQueue("mail", ["x".repeat(1_000_000)], { priority: 1 });
        const { stream } = queue.redis;
        const before = stream.bytesRead;
        expect((await statsOf(queue)).waiting).toBe(2);
        expect(stream.bytesRead - before).toBeWithin(1, 10_000);
      });

      test("count a retry as due from the end of its backoff", async () => {
        const queue = await open(await backend());
        const worker = queue.registerProcessWorker("mail", async () => {
          throw new Error("refused");
        });
        const askedAt = Date.now();
        await queue.registerProcessQueue("mail", ["retried"], { attempts: 2, backoff: 600 });
        await until(async () => (await statsOf(queue)).delayed > 0);
        await worker.close();
        await Bun.sleep(700);
        const { oldestWaitingMs } = await statsOf(queue);
        expect(oldestWaitingMs).toBeLessThanOrEqual(Date.now() - askedAt - 600);
      });
    });

    describe("a job that failed for good", () => {
      const failing = async (location: string, options?: { leaseMs?: number }) => {
        const queue = await open(location, options);
        const seen = { runs: [] as number[], failed: [] as string[], isMended: false };
        queue.registerProcessWorker(
          "mail",
          async (job: AkanJob) => {
            seen.runs.push(job.attemptsMade);
            if (!seen.isMended) throw new Error(`refused ${(job.data as string[])[0]}`);
          },
          { onFailed: (job) => void seen.failed.push(job.id) },
        );
        return { queue, seen };
      };

      test("is listed, the latest first, and runs again with all its attempts", async () => {
        const { queue, seen } = await failing(await backend());
        const askedAt = Date.now();
        const { id } = await queue.registerProcessQueue("mail", ["ann"], { attempts: 2 });
        await until(() => seen.failed.length === 1);
        const [job, ...others] = await queue.failedJobs("mail");
        expect(others).toEqual([]);
        expect(job).toMatchObject({ id, name: "mail", attempts: 2, args: ["ann"] });
        expect(job?.error).toContain("refused ann");
        expect(job?.failedAt.getTime()).toBeWithin(askedAt, Date.now() + 1);

        await Bun.sleep(5);
        const { id: laterId } = await queue.registerProcessQueue("mail", ["ben"]);
        await until(() => seen.failed.length === 2);
        expect((await queue.failedJobs("mail")).map((failed) => failed.id)).toEqual([laterId, id]);
        expect((await queue.failedJobs("mail", 1)).map((failed) => failed.id)).toEqual([laterId]);

        seen.runs.length = 0;
        expect(await queue.rerunFailed("mail", id)).toBe(true);
        await until(() => seen.failed.length === 3);
        expect(seen.runs).toEqual([1, 2]);
        seen.isMended = true;
        expect(await queue.rerunFailed("mail", id)).toBe(true);
        await until(() => seen.runs.length === 3);
        expect(seen.runs).toEqual([1, 2, 1]);
        expect((await queue.failedJobs("mail")).map((failed) => failed.id)).toEqual([laterId]);
        expect(await queue.rerunFailed("mail", id)).toBe(false);
      });

      test("is dropped by its id, and only where it failed", async () => {
        const location = await backend();
        const { queue, seen } = await failing(location);
        const { id } = await queue.registerProcessQueue("mail", ["ann"]);
        const { id: waitingId } = await queue.registerProcessQueue("mail", ["later"], { delay: 60_000 });
        await until(() => seen.failed.length === 1);
        expect(await queue.rerunFailed("invoice", id)).toBe(false);
        expect(await queue.dropFailed("invoice", id)).toBe(false);
        expect(await queue.rerunFailed("mail", waitingId)).toBe(false);
        expect(await queue.dropFailed("mail", waitingId)).toBe(false);
        expect(await queue.dropFailed("mail", id)).toBe(true);
        expect(await queue.dropFailed("mail", id)).toBe(false);
        expect((await queue.stats(["mail"]))[0]).toMatchObject({ delayed: 1, failed: 0 });
      });

      test("keeps the failure of its second run though the first is on and ends well", async () => {
        const [location, leaseMs] = [await backend(), 500];
        const [server, other] = [await open(location, { leaseMs }), await open(location, { leaseMs })];
        const [first, second, filler] = [0, 1, 2].map(() => Promise.withResolvers<void>());
        const seen = { runs: 0, fills: 0, failed: [] as string[] };
        const onFailed = (_job: AkanJob, error: unknown) => void seen.failed.push((error as Error).message);
        const run = async (job: AkanJob) => {
          if ((job.data as string[])[0] === "filler") {
            seen.fills += 1;
            return await filler?.promise;
          }
          seen.runs += 1;
          if (seen.runs === 1) return await first?.promise;
          await second?.promise;
          throw new Error("the second run was refused");
        };
        server.registerProcessWorker("mail", run, { concurrency: 2, onFailed });
        const { id } = await server.registerProcessQueue("mail", ["ann"]);
        await server.registerProcessQueue("mail", ["filler"]);
        await until(() => seen.runs === 1 && seen.fills === 1);
        await loseLease(server, location, id);
        other.registerProcessWorker("mail", async () => undefined, { onFailed });
        await until(() => seen.failed.length === 1, 10_000);
        await other.drain();

        filler?.resolve();
        expect(await server.rerunFailed("mail", id)).toBe(true);
        await until(() => seen.runs === 2, 10_000);
        first?.resolve();
        await Bun.sleep(leaseMs * 4);
        second?.resolve();
        await until(() => seen.failed.length === 2, 10_000);
        expect(seen.runs).toBe(2);
        const [job, ...others] = await server.failedJobs("mail");
        expect(others).toEqual([]);
        expect(job).toMatchObject({ id, attempts: 1 });
        expect(job?.error).toContain("the second run was refused");
      }, 60_000);

      test.if(kind === "bull")("leaves no key behind for a name it does not know", async () => {
        const queue = (await open(await backend())) as BullQueue;
        expect(await queue.failedJobs("mial")).toEqual([]);
        await Bun.sleep(100);
        expect(await queue.redis.exists(`${queue.prefix}:mial:meta`)).toBe(0);
      });

      test("runs again though the process that ran it was killed", async () => {
        const location = await backend();
        const leaseMs = 1_000;
        const producer = await open(location, { leaseMs });
        const { id } = await producer.registerProcessQueue("mail", ["ann"]);
        await killedMidRun(kind, location, leaseMs);
        const { queue, seen } = await failing(location, { leaseMs });
        await until(() => seen.failed.length === 1, 15_000);
        expect(await queue.failedJobs("mail")).toMatchObject([{ id, attempts: 1 }]);
        expect(seen.runs).toEqual([]);
        seen.isMended = true;
        expect(await queue.rerunFailed("mail", id)).toBe(true);
        await until(() => seen.runs.length === 1);
        expect(seen.runs).toEqual([1]);
      }, 30_000);
    });

    test("[Q-3] priority: no priority first, then the smallest number (D9)", async () => {
      const queue = await open(await backend());
      await queue.registerProcessQueue("mail", ["five"], { priority: 5 });
      await queue.registerProcessQueue("mail", ["none"]);
      await queue.registerProcessQueue("mail", ["one"], { priority: 1 });
      const order: unknown[] = [];
      queue.registerProcessWorker("mail", async (job: AkanJob) => {
        order.push((job.data as unknown[])[0]);
      });
      await until(() => order.length === 3);
      expect(order).toEqual(["none", "one", "five"]);
    });

    test("a job that fails every attempt reaches onFailed once, retried on a capped backoff", async () => {
      const { queue, timeline } = await openTimed();
      const runs: number[] = [];
      const dead: unknown[] = [];
      queue.registerProcessWorker(
        "mail",
        async () => {
          runs.push(timeline.now());
          throw new Error("refused");
        },
        { onFailed: (job) => void dead.push(job.data) },
      );
      await queue.registerProcessQueue("mail", ["to@example.com"], {
        attempts: 3,
        backoff: { type: "exponential", delay: 40, maxDelay: 60 },
      });
      await until(() => runs.length === 1);
      await timeline.pass(40);
      await until(() => runs.length === 2);
      await timeline.pass(60);
      await until(() => dead.length === 1, 5_000);
      await timeline.pass(100);
      expect(dead).toEqual([["to@example.com"]]);
      expect(runs).toHaveLength(3);
      const [first = 0, second = 0, third = 0] = runs;
      expect(second - first).toBeGreaterThanOrEqual(35);
      expect(third - second).toBeGreaterThanOrEqual(55);
      expect(third - second).toBeLessThan(1_000);
    });

    test("[Q-7] a destroyed adaptor stops taking jobs", async () => {
      const location = await backend();
      const worker = await openQueue(kind, location);
      const producer = await open(location);
      const received: unknown[] = [];
      worker.queue.registerProcessWorker("mail", async (job: AkanJob) => {
        received.push(job.data);
      });
      await worker.close();
      await producer.registerProcessQueue("mail", ["after-destroy"]);
      await Bun.sleep(200);
      expect(received).toEqual([]);
    });

    test("[Q-5] a failing job retries on bullmq's exponential schedule", async () => {
      const { queue, timeline } = await openTimed();
      const attempts: number[] = [];
      queue.registerProcessWorker("mail", async () => {
        attempts.push(timeline.now());
        throw new Error("try again");
      });
      await queue.registerProcessQueue("mail", ["retry"], {
        attempts: 3,
        backoff: { type: "exponential", delay: 100 },
      });
      await until(() => attempts.length === 1);
      await timeline.pass(100);
      await until(() => attempts.length === 2);
      await timeline.pass(200);
      await until(() => attempts.length === 3, 5_000);
      const [first, second, third] = attempts as [number, number, number];
      expect(second - first).toBeGreaterThanOrEqual(90);
      expect(third - second).toBeGreaterThanOrEqual(190);
    });

    test("a failing job whose backoff names no type waits its delay before the next attempt", async () => {
      const { queue, timeline } = await openTimed();
      const attempts: number[] = [];
      queue.registerProcessWorker("mail", async () => {
        attempts.push(timeline.now());
        throw new Error("try again");
      });
      await queue.registerProcessQueue("mail", ["untyped"], { attempts: 2, backoff: { delay: 100 } });
      await until(() => attempts.length === 1);
      await timeline.pass(100);
      await until(() => attempts.length === 2, 5_000);
      const [first = 0, second = 0] = attempts;
      expect(second - first).toBeGreaterThanOrEqual(90);
    });

    test("a job reads the number of its run, the first being 1, in the worker and in onFailed", async () => {
      const queue = await open(await backend());
      const seen: string[] = [];
      queue.registerProcessWorker(
        "mail",
        async (job) => {
          seen.push(`run ${job.attemptsMade} of ${job.opts?.attempts}`);
          throw new Error("refused");
        },
        { onFailed: (job) => void seen.push(`failed after ${job.attemptsMade}`) },
      );
      await queue.registerProcessQueue("mail", [], { attempts: 3 });
      await until(() => seen.length === 4);
      expect(seen).toEqual(["run 1 of 3", "run 2 of 3", "run 3 of 3", "failed after 3"]);
    });

    test("a job that rejects with nothing fails like any other, and onFailed is given an error", async () => {
      const queue = await open(await backend());
      const runs: number[] = [];
      const failed = Promise.withResolvers<unknown>();
      queue.registerProcessWorker(
        "mail",
        async ({ attemptsMade }) => {
          runs.push(attemptsMade);
          await new Promise<void>((_, reject) => setTimeout(reject, 1));
        },
        { onFailed: (_, error) => failed.resolve(error) },
      );
      await queue.registerProcessQueue("mail", [], { attempts: 2 });
      expect(AkanError.is(await failed.promise, "nonErrorThrown")).toBe(true);
      expect(runs).toEqual([1, 2]);
      const [kept] = await queue.failedJobs("mail");
      expect(kept?.error).toContain("undefined");
    });

    test("a run that fails is told in a line while the job runs again, and with its stack once it fails for good", async () => {
      const { queue, lines } = await openHeard(await backend());
      let runs = 0;
      const sendMail = async () => {
        runs++;
        throw new TypeError(`refused ${runs}`);
      };
      queue.registerProcessWorker("mail", sendMail);
      const { id } = await queue.registerProcessQueue("mail", [], { attempts: 2 });
      await until(() => lines.length > 1);
      await Bun.sleep(50);
      expect(lines).toEqual([
        `warn Job mail/${id} failed in run 1 of 2 and runs again: refused 1`,
        expect.stringMatching(new RegExp(`^error .*mail/${id}: TypeError: refused 2\\n.*sendMail`)),
      ]);
    });

    test("many runs that fail at once are told once a minute for each process", async () => {
      const { queue, lines } = await openHeard(await backend());
      const ended: string[] = [];
      for (const name of ["mail", "charge"])
        queue.registerProcessWorker(name, async ({ id, attemptsMade }: AkanJob) => {
          if (attemptsMade === 1) throw new Error("the provider is down");
          ended.push(`${name}/${id}`);
        });
      for (const name of ["mail", "charge", "mail", "charge", "mail"])
        await queue.registerProcessQueue(name, [], { attempts: 2 });
      await until(() => ended.length === 5);
      expect(lines.map((line) => line.replace(/\/\S+/, "")).sort()).toEqual([
        "warn Job charge failed in run 1 of 2 and runs again: the provider is down",
        "warn Job mail failed in run 1 of 2 and runs again: the provider is down",
      ]);
    });

    describe("a job whose process is killed", () => {
      //? A lease long enough that a busy machine never lets a living worker's lapse.
      const leaseMs = 1_500;
      const rescue = async (location: string, run: (job: AkanJob) => Promise<unknown>) => {
        const seen: string[] = [];
        const queue = await open(location, { leaseMs });
        queue.registerProcessWorker(
          "mail",
          async (job) => {
            seen.push(`run ${job.attemptsMade}`);
            await run(job);
          },
          {
            onFailed: (job, error) =>
              void seen.push(
                `failed after ${job.attemptsMade}: ${AkanError.is(error, "jobStalled") ? "jobStalled" : String(error)}`,
              ),
          },
        );
        return seen;
      };

      test("runs no more once its attempts are spent, and reaches onFailed as jobStalled", async () => {
        const location = await backend();
        const producer = await open(location, { leaseMs });
        const { id } = await producer.registerProcessQueue("mail", ["pay"]);
        expect(await killedMidRun(kind, location, leaseMs)).toBe("running 1");
        const seen = await rescue(location, async () => undefined);
        await until(() => seen.length > 0, 20_000);
        await Bun.sleep(100);
        expect({ id, seen }).toEqual({ id, seen: ["failed after 1: jobStalled"] });
      }, 40_000);

      test("runs again while an attempt is left, and never more often than its attempts in all", async () => {
        const location = await backend();
        const producer = await open(location, { leaseMs });
        await producer.registerProcessQueue("mail", ["pay"], { attempts: 2 });
        expect(await killedMidRun(kind, location, leaseMs)).toBe("running 1");
        const seen = await rescue(location, async () => {
          throw new Error("refused");
        });
        await until(() => seen.length === 2, 20_000);
        await Bun.sleep(300);
        expect(seen).toEqual(["run 2", "failed after 2: Error: refused"]);
      }, 40_000);

      test("runs as often as its attempts say when each run is killed", async () => {
        const location = await backend();
        const producer = await open(location, { leaseMs });
        await producer.registerProcessQueue("mail", ["pay"], { attempts: 3 });
        expect(await killedMidRun(kind, location, leaseMs)).toBe("running 1");
        expect(await killedMidRun(kind, location, leaseMs)).toBe("running 2");
        const seen = await rescue(location, async () => undefined);
        await until(() => seen.length > 0, 20_000);
        expect(seen).toEqual(["run 3"]);
      }, 60_000);

      test("reaches onFailed while other jobs keep the worker busy without a pause", async () => {
        const location = await backend();
        const producer = await open(location, { leaseMs });
        await producer.registerProcessQueue("mail", ["pay"]);
        expect(await killedMidRun(kind, location, leaseMs)).toBe("running 1");
        for (let idx = 0; idx < 3; idx++) await producer.registerProcessQueue("mail", ["news"]);
        const isTold = () => seen.includes("failed after 1: jobStalled");
        const stopsAt = performance.now() + 12_000;
        const seen = await rescue(location, async () => {
          if (!isTold() && performance.now() < stopsAt) await producer.registerProcessQueue("mail", ["news"]);
          await Bun.sleep(50);
        });
        await until(() => isTold() || performance.now() >= stopsAt, 20_000);
        expect(isTold()).toBe(true);
      }, 40_000);
    });

    describe("a queue that is drained", () => {
      test("ends its running job and starts no other, which the next instance finds", async () => {
        const location = await backend();
        const queue = await open(location);
        const started: unknown[] = [];
        const running = Promise.withResolvers<void>();
        const paid = Promise.withResolvers<void>();
        queue.registerProcessWorker("mail", async (job) => {
          started.push(job.data);
          running.resolve();
          await paid.promise;
        });
        await queue.registerProcessQueue("mail", ["first"]);
        await queue.registerProcessQueue("mail", ["second"]);
        await running.promise;
        const drained = queue.drain(20_000);
        //? What still runs of a server, an endpoint or a `destroy` internal, may queue a job meanwhile.
        await queue.registerProcessQueue("mail", ["third"]);
        await Bun.sleep(50);
        paid.resolve();
        await drained;
        expect(started).toEqual([["first"]]);

        const next = await open(location);
        next.registerProcessWorker("mail", async (job) => void started.push(job.data));
        await until(() => started.length === 3);
        await Bun.sleep(50);
        expect(started).toEqual([["first"], ["second"], ["third"]]);
      }, 30_000);

      test.each([
        ["the budget", [400]],
        ["the least budget it was given", [20_000, 400]],
      ])(
        "puts a job back that runs on past %s, ahead of the others and its attempt not spent",
        async (_, budgets) => {
          const location = await backend();
          const { queue, lines } = await openHeard(location);
          const seen: string[] = [];
          const running = Promise.withResolvers<void>();
          const late = Promise.withResolvers<void>();
          const onFailed = (job: AkanJob) => void seen.push(`${(job.data as string[])[0]} failed`);
          queue.registerProcessWorker(
            "mail",
            async (job) => {
              seen.push(`${(job.data as string[])[0]} ${job.attemptsMade}`);
              running.resolve();
              await late.promise;
              throw new Error("the database is closed by now");
            },
            { onFailed },
          );
          const { id } = await queue.registerProcessQueue("mail", ["long"]);
          await queue.registerProcessQueue("mail", ["next"]);
          await running.promise;
          const since = performance.now();
          await Promise.all(budgets.map((budgetMs) => queue.drain(budgetMs)));
          expect(performance.now() - since).toBeWithin(250, 10_000);
          expect(lines).toEqual([`warn Stopping with jobs still running, which go back to the queue: mail/${id}`]);

          const next = await open(location);
          next.registerProcessWorker(
            "mail",
            async (job) => {
              seen.push(`${(job.data as string[])[0]} ${job.attemptsMade}`);
            },
            { onFailed },
          );
          await until(() => seen.length === 3);
          late.resolve();
          await Bun.sleep(100);
          expect(seen).toEqual(["long 1", "long 1", "next 1"]);
          expect(lines).toHaveLength(1);
        },
        30_000,
      );

      test("waits for the onFailed of its last job", async () => {
        const queue = await open(await backend());
        const running = Promise.withResolvers<void>();
        let told = false;
        queue.registerProcessWorker(
          "mail",
          async () => {
            running.resolve();
            await Bun.sleep(50);
            throw new Error("refused");
          },
          {
            onFailed: async () => {
              await Bun.sleep(100);
              told = true;
            },
          },
        );
        await queue.registerProcessQueue("mail", []);
        await running.promise;
        await queue.drain(20_000);
        expect(told).toBe(true);
      }, 30_000);

      test("is done at once with no job running", async () => {
        const queue = await open(await backend());
        let ran = false;
        queue.registerProcessWorker("mail", async () => {
          ran = true;
        });
        await queue.registerProcessQueue("mail", []);
        await until(() => ran);
        await Bun.sleep(50);
        const since = performance.now();
        await queue.drain(20_000);
        expect(performance.now() - since).toBeLessThan(2_000);
      });
    });
  });
}
