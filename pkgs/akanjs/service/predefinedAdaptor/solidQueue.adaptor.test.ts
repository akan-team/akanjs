import { Database, type Statement } from "bun:sqlite";
import { afterEach, describe, expect, setSystemTime, spyOn, test } from "bun:test";
import { AsyncLocalStorage } from "node:async_hooks";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { AkanError } from "akanjs/base";
import type { AkanJob } from "../ipcTypes";
import { LoopClock } from "../loopTurn.fixture";
import { ServerHold } from "../serverHold";
import { ServerWake } from "../serverWake";
import { SolidQueue } from "./solidQueue.adaptor";
import { getSolidConfig, type SolidConfig } from "./solidSqlite";

const queueName = "queue-test-app-testing-local";
const filePaths: string[] = [];
const openQueues = new Set<SolidQueue>();

const newFilePath = () => {
  const filePath = path.join(tmpdir(), `solid-queue-test-${crypto.randomUUID()}.db`);
  filePaths.push(filePath);
  return filePath;
};

const openQueue = async (filePath: string, solid: SolidConfig = {}) => {
  const queue = new SolidQueue();
  Object.assign(queue, {
    config: getSolidConfig({ solid: { queuePollIntervalMs: 60_000, cleanupIntervalMs: 60_000, ...solid, filePath } }),
    queueName,
    workerId: "test-worker",
    logger: { error: () => undefined, warn: () => undefined, verbose: () => undefined },
  });
  await queue.onInit();
  openQueues.add(queue);
  return queue;
};

const closeQueue = async (queue: SolidQueue) => {
  openQueues.delete(queue);
  await queue.onDestroy();
};

const rowsOf = (filePath: string) => {
  const db = new Database(filePath, { readonly: true });
  try {
    return db.query(`SELECT "id", "status" FROM "_akan_solid_jobs" ORDER BY "createdAt" ASC`).all() as {
      id: string;
      status: string;
    }[];
  } finally {
    db.close();
  }
};

interface ClaimRow {
  status: string;
  lockedBy: string | null;
  lockedUntil: number | null;
  attempts: number;
  lastError: string | null;
}

const claimRowOf = (filePath: string, id: string) => {
  const db = new Database(filePath, { readonly: true });
  try {
    return db
      .query(
        `SELECT "status", "lockedBy", "lockedUntil", "attempts", "lastError" FROM "_akan_solid_jobs" WHERE "id" = ?`,
      )
      .get(id) as ClaimRow | null;
  } finally {
    db.close();
  }
};

const until = async (condition: () => boolean, timeoutMs = 10_000) => {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`condition not met within ${timeoutMs}ms`);
    await Bun.sleep(10);
  }
};

const runOne = async (
  queue: SolidQueue,
  name: string,
  handler: (job: AkanJob) => Promise<unknown>,
  options: Parameters<SolidQueue["runJob"]>[2] = {},
) => {
  const job = await queue.claimJob(name);
  if (!job) throw new Error(`no job to claim for ${name}`);
  await queue.runJob(job, handler, options);
};

const succeed = async () => "ok";
const fail = async () => {
  throw new Error("job failed on purpose");
};

afterEach(async () => {
  LoopClock.stop();
  for (const queue of [...openQueues]) await closeQueue(queue);
  for (const filePath of filePaths.splice(0))
    for (const suffix of ["", "-wal", "-shm"]) rmSync(`${filePath}${suffix}`, { force: true });
});

describe("SolidQueue backlog", () => {
  test("lets the loop go round while jobs that wait for nothing run one after another", async () => {
    const queue = await openQueue(newFilePath());
    for (let job = 0; job < 1000; job++) await queue.registerProcessQueue("mail", [job]);
    await LoopClock.start({ step: 0.1 });
    const { promise, resolve } = Promise.withResolvers<void>();
    let run = 0;
    queue.registerProcessWorker("mail", async () => void (++run === 1000 && resolve()));
    expect(await LoopClock.roundsDuring(() => promise)).toBeGreaterThan(4);
  });
});

describe("SolidQueue lanes", () => {
  test("run a job, and those after it, outside the request that queued it", async () => {
    const queue = await openQueue(newFilePath());
    const request = new AsyncLocalStorage<string>();
    const ran: unknown[] = [];
    queue.registerProcessWorker("mail", async ({ data }) => {
      const [name] = data as [string];
      if (name === "first") await queue.registerProcessQueue("mail", ["next"]);
      ran.push([name, request.getStore()]);
    });
    await Bun.sleep(20);
    await request.run("of a customer", async () => await queue.registerProcessQueue("mail", ["first"]));
    await until(() => ran.length === 2);
    expect(ran).toEqual([
      ["first", undefined],
      ["next", undefined],
    ]);
  });

  test("start a job that comes in the very step another lane found none left", async () => {
    const queue = await openQueue(newFilePath());
    const ran: string[] = [];
    let isFirstOver = Promise.withResolvers<void>();
    let steps = 0;
    queue.registerProcessWorker(
      "mail",
      async ({ data }) => {
        const [name] = data as [string];
        ran.push(name);
        if (name !== "first") return;
        for (let step = 0; step < steps; step++) await null;
        await queue.registerProcessQueue("mail", ["second"]);
        await isFirstOver.promise;
      },
      { concurrency: 2 },
    );
    const late: number[] = [];
    for (; steps < 20; steps++) {
      isFirstOver = Promise.withResolvers<void>();
      await queue.registerProcessQueue("mail", ["first"]);
      await until(() => ran.includes("second"), 500).catch(() => late.push(steps));
      isFirstOver.resolve();
      await until(() => ran.includes("second"));
      await Bun.sleep(5);
      ran.length = 0;
    }
    expect(late).toEqual([]);
  });
});

describe("SolidQueue job retention", () => {
  test("drops a completed job by default", async () => {
    const filePath = newFilePath();
    const queue = await openQueue(filePath);
    await queue.registerProcessQueue("mail", ["a"]);
    await runOne(queue, "mail", succeed);
    expect(rowsOf(filePath)).toEqual([]);
  });

  test("keeps a completed job when removeOnComplete is false", async () => {
    const filePath = newFilePath();
    const queue = await openQueue(filePath);
    const { id } = await queue.registerProcessQueue("mail", ["a"], { removeOnComplete: false });
    await runOne(queue, "mail", succeed);
    expect(rowsOf(filePath)).toEqual([{ id, status: "completed" }]);
  });

  test("keeps only the newest N completed jobs when removeOnComplete is a number", async () => {
    const filePath = newFilePath();
    const queue = await openQueue(filePath);
    let at = 1_000_000;
    queue.now = () => at;
    const ids: string[] = [];
    for (const arg of ["a", "b", "c"]) {
      ids.push((await queue.registerProcessQueue("mail", [arg], { removeOnComplete: 2 })).id);
      await runOne(queue, "mail", succeed);
      at += 1;
    }
    expect(rowsOf(filePath).map(({ id }) => id)).toEqual(ids.slice(1));
  });

  test("keeps a failed job by default", async () => {
    const filePath = newFilePath();
    const queue = await openQueue(filePath);
    const { id } = await queue.registerProcessQueue("mail", ["a"]);
    await runOne(queue, "mail", fail);
    expect(rowsOf(filePath)).toEqual([{ id, status: "failed" }]);
  });

  test("drops a failed job when removeOnFail is true", async () => {
    const filePath = newFilePath();
    const queue = await openQueue(filePath);
    await queue.registerProcessQueue("mail", ["a"], { removeOnFail: true });
    await runOne(queue, "mail", fail);
    expect(rowsOf(filePath)).toEqual([]);
  });

  test("settles a retried job only after its last attempt", async () => {
    const filePath = newFilePath();
    const queue = await openQueue(filePath);
    const { id } = await queue.registerProcessQueue("mail", ["a"], { attempts: 2 });
    await runOne(queue, "mail", fail);
    expect(rowsOf(filePath)).toEqual([{ id, status: "pending" }]);
    await runOne(queue, "mail", succeed);
    expect(rowsOf(filePath)).toEqual([]);
  });

  test("hands a job to onFailed once, after its last attempt, and not when a retry is left", async () => {
    const queue = await openQueue(newFilePath());
    const dead: string[] = [];
    const onFailed = (job: AkanJob, error: unknown) => {
      dead.push(`${job.name}:${error instanceof Error ? error.message : error}`);
    };
    await queue.registerProcessQueue("mail", ["a"], { attempts: 2 });
    await runOne(queue, "mail", fail, { onFailed });
    expect(dead).toEqual([]);
    await runOne(queue, "mail", fail, { onFailed });
    expect(dead).toEqual(["mail:job failed on purpose"]);
  });

  test("waits no longer than backoff.maxDelay before the next attempt", async () => {
    const queue = await openQueue(newFilePath());
    let at = 1_000_000;
    queue.now = () => at;
    await queue.registerProcessQueue("mail", ["a"], {
      attempts: 3,
      backoff: { type: "exponential", delay: 60_000, maxDelay: 2_000 },
    });
    await runOne(queue, "mail", fail);
    at += 1_999;
    expect(await queue.claimJob("mail")).toBeNull();
    at += 1;
    expect(await queue.claimJob("mail")).toMatchObject({ attemptsMade: 2 });
  });

  test("boot cleanup drops completed rows from earlier versions and expired failures", async () => {
    const filePath = newFilePath();
    await closeQueue(await openQueue(filePath));
    const db = new Database(filePath);
    const insert = db.query(
      `INSERT INTO "_akan_solid_jobs" ("id", "queue", "name", "payload", "status", "priority", "runAt", "attempts", "maxAttempts", "createdAt", "updatedAt")
       VALUES (?, ?, 'mail', ?, ?, 0, 0, 1, 1, ?, ?)`,
    );
    const old = Date.now() - 60_000;
    const now = Date.now();
    const payload = (opts: object) => JSON.stringify({ args: [], opts });
    insert.run("legacy-completed", queueName, payload({}), "completed", old, old);
    insert.run("kept-completed", queueName, payload({ removeOnComplete: false }), "completed", old + 1, old + 1);
    insert.run("expired-failed", queueName, payload({}), "failed", old + 2, old + 2);
    insert.run("kept-failed", queueName, payload({ removeOnFail: false }), "failed", old + 3, old + 3);
    insert.run("fresh-failed", queueName, payload({}), "failed", now, now);
    db.close();

    await openQueue(filePath, { queueFailedRetentionMs: 1_000 });
    await Bun.sleep(20);
    expect(rowsOf(filePath).map(({ id }) => id)).toEqual(["kept-completed", "kept-failed", "fresh-failed"]);
  });
});

describe("SolidQueue under a host that stops an idle app", () => {
  test("holds the server while a job runs, and names the next waiting job of its workers as the time to wake", async () => {
    const queue = await openQueue(newFilePath());
    expect(await ServerWake.next()).toBeNull();
    await queue.registerProcessQueue("unworked", ["x"], { delay: 1_000 });
    expect(await ServerWake.next()).toBeNull();

    const held: number[] = [];
    const stopWaited: boolean[] = [];
    const done = Promise.withResolvers<void>();
    queue.registerProcessWorker("mail", async () => {
      held.push(ServerHold.count);
      //? A stop does not wait on the job here: closing the worker does, and takes no next one.
      stopWaited.push(!(await ServerHold.settled(50)));
      done.resolve();
    });
    const before = Date.now();
    await queue.registerProcessQueue("mail", ["later"], { delay: 60_000 });
    const due = await ServerWake.next();
    expect(due).toBeGreaterThanOrEqual(before + 60_000);
    expect(due).toBeLessThan(before + 62_000);

    await queue.registerProcessQueue("mail", ["now"]);
    await done.promise;
    expect(held).toEqual([1]);
    expect(stopWaited).toEqual([false]);
    await Bun.sleep(20);
    expect(ServerHold.count).toBe(0);

    await closeQueue(queue);
    expect(await ServerWake.next()).toBeNull();
  });

  test("names the end of a lease a dead process left as the time to wake", async () => {
    const filePath = newFilePath();
    const dead = await openQueue(filePath, { queueLeaseMs: 3_000 });
    await dead.registerProcessQueue("mail", ["a"], { attempts: 3 });
    const before = Date.now();
    expect(await dead.claimJob("mail")).not.toBeNull();
    await closeQueue(dead);

    const next = await openQueue(filePath, { queueLeaseMs: 3_000 });
    Object.assign(next, { claimJob: () => null });
    next.registerProcessWorker("mail", succeed);
    const due = await ServerWake.next();
    expect(due).toBeGreaterThanOrEqual(before + 3_000);
    expect(due).toBeLessThan(before + 5_000);
  });
});

describe("SolidQueue leases", () => {
  test("claims a job again once its lease runs out while an attempt is left", async () => {
    const queue = await openQueue(newFilePath(), { queueLeaseMs: 1_000 });
    let at = 1_000_000;
    queue.now = () => at;
    const { id } = await queue.registerProcessQueue("mail", ["a"], { attempts: 2 });
    expect(await queue.claimJob("mail")).toMatchObject({ id, attemptsMade: 1 });
    at += 999;
    expect(await queue.claimJob("mail")).toBeNull();
    at += 1;
    expect(await queue.claimJob("mail")).toMatchObject({ id, attemptsMade: 2 });
  });

  test("fails a job whose lease ran out on its last attempt and hands it to onFailed as jobStalled, never running it again", async () => {
    const filePath = newFilePath();
    const queue = await openQueue(filePath, { queueLeaseMs: 1_000 });
    let at = 1_000_000;
    queue.now = () => at;
    const { id } = await queue.registerProcessQueue("mail", ["a"]);
    expect(await queue.claimJob("mail")).toMatchObject({ id, attemptsMade: 1 });
    at += 1_000;
    expect(await queue.claimJob("mail")).toBeNull();

    const ran: string[] = [];
    const failed = Promise.withResolvers<{ job: AkanJob; error: unknown }>();
    queue.registerProcessWorker("mail", async (job) => void ran.push(job.id), {
      onFailed: (job, error) => failed.resolve({ job, error }),
    });
    const { job, error } = await failed.promise;
    expect(job).toMatchObject({ id, name: "mail", data: ["a"], attemptsMade: 1 });
    expect(AkanError.is(error, "jobStalled")).toBe(true);
    expect(error).toMatchObject({
      statusCode: 500,
      message: "Its lease ran out on the last attempt: the process running it died or stopped answering",
    });
    expect(ran).toEqual([]);
    expect(rowsOf(filePath)).toEqual([{ id, status: "failed" }]);
  });

  test.each([1, 2])(
    "renews the lease of a job that runs past it, so with %i attempt(s) it is neither run again nor failed as stalled",
    async (attempts) => {
      const filePath = newFilePath();
      const solid = { queueLeaseMs: 120, queuePollIntervalMs: 20 };
      const [first, second] = [await openQueue(filePath, solid), await openQueue(filePath, solid)];
      let at = 1_000_000;
      let looks = 0;
      const claim = second.claimJob.bind(second);
      first.now = () => at;
      Object.assign(second, {
        workerId: "other-worker",
        now: () => at,
        claimJob: async (name: string) => await claim(name).finally(() => (looks += 1)),
      });
      const ended = Promise.withResolvers<void>();
      const runs: string[] = [];
      const failed: string[] = [];
      const onFailed = (job: AkanJob) => void failed.push(job.id);
      const { id } = await first.registerProcessQueue("mail", ["a"], { attempts, removeOnComplete: false });
      first.registerProcessWorker(
        "mail",
        async (job) => {
          runs.push(job.id);
          await ended.promise;
        },
        { onFailed },
      );
      await until(() => runs.length === 1);
      second.registerProcessWorker("mail", async (job) => void runs.push(job.id), { onFailed });
      try {
        for (let renewal = 0; renewal < 4; renewal += 1) {
          at += 100;
          await until(() => claimRowOf(filePath, id)?.lockedUntil === at + solid.queueLeaseMs);
          const looked = looks;
          await until(() => looks > looked + 1);
        }
      } finally {
        ended.resolve();
      }
      await until(() => claimRowOf(filePath, id)?.status === "completed");
      expect(runs).toEqual([id]);
      expect(failed).toEqual([]);
      expect(claimRowOf(filePath, id)).toMatchObject({ attempts: 1, lastError: null });
    },
  );

  test.each([1, 2])(
    "neither fails nor repeats its own running jobs once the clock jumped, with %i attempt(s)",
    async (attempts) => {
      const filePath = newFilePath();
      const queue = await openQueue(filePath);
      let at = 1_000_000;
      queue.now = () => at;
      const seen = { runs: 0, failed: 0 };
      const mayEnd = Promise.withResolvers<void>();
      const worker = queue.registerProcessWorker(
        "mail",
        async () => {
          seen.runs += 1;
          await mayEnd.promise;
        },
        { concurrency: 5, onFailed: () => void (seen.failed += 1) },
      );
      for (let idx = 0; idx < 4; idx++) await queue.registerProcessQueue("mail", [idx], { attempts });
      await until(() => seen.runs === 4);
      at += 3_600_000;
      const { id } = await queue.registerProcessQueue("mail", ["after the jump"], { attempts });
      await until(() => claimRowOf(filePath, id)?.status === "running");
      mayEnd.resolve();
      await worker.close();
      expect(seen).toEqual({ runs: 5, failed: 0 });
      expect(rowsOf(filePath)).toEqual([]);
    },
  );

  test.each([1, 2])(
    "finds the job of a dead server and leaves that of a living one, though the clock jumps at every look, with %i attempt(s)",
    async (attempts) => {
      const filePath = newFilePath();
      let jumps = 0;
      const now = () => Date.now() + 3_600_000 * jumps++;
      const [dead, living, other] = [await openServer("dead"), await openServer("living"), await openServer("other")];
      async function openServer(workerId: string) {
        const queue = await openQueue(filePath, { queueLeaseMs: 300, queuePollIntervalMs: 20 });
        return Object.assign(queue, { workerId, now });
      }
      const lost = await dead.registerProcessQueue("mail", ["lost"], { attempts });
      expect(await dead.claimJob("mail")).toMatchObject({ id: lost.id });

      const seen: string[] = [];
      const work = (queue: SolidQueue, run: () => Promise<void>) =>
        queue.registerProcessWorker(
          "mail",
          async (job) => {
            seen.push(`${queue.workerId} runs ${String(job.data)}`);
            await run();
          },
          { onFailed: (job) => void seen.push(`${queue.workerId} fails ${String(job.data)}`) },
        );
      const mayEnd = Promise.withResolvers<void>();
      const held = await living.registerProcessQueue("mail", ["held"], { attempts });
      const worker = work(living, () => mayEnd.promise);
      await until(() => claimRowOf(filePath, held.id)?.status === "running");
      work(other, async () => undefined);
      await until(() => seen.length > 1);
      expect(seen[0]).toBe("living runs held");
      //? A server with no free lane looks for the jobs of dead ones too, so either of the two may tell of it.
      expect(seen[1]).toMatch(attempts === 1 ? /^(living|other) fails lost$/ : /^other runs lost$/);
      await until(() => jumps > 200);
      mayEnd.resolve();
      await worker.close();
      expect(seen).toHaveLength(2);
      expect(claimRowOf(filePath, held.id)).toBeNull();
    },
  );

  test("leaves a lease that began in the very millisecond another server read its clock", async () => {
    const filePath = newFilePath();
    const at = Date.now();
    setSystemTime(at);
    try {
      const [living, other] = [await openQueue(filePath), await openQueue(filePath)];
      await living.registerProcessQueue("mail", ["held"], { attempts: 2 });
      expect(await living.claimJob("mail")).not.toBeNull();
      setSystemTime(at + 3_600_000);
      expect(await other.claimJob("mail")).toBeNull();
    } finally {
      setSystemTime();
    }
  });

  test("drops the outcome of a run that lost its lease to a later claim, leaving that claim's row alone", async () => {
    const filePath = newFilePath();
    const first = await openQueue(filePath, { queueLeaseMs: 1_000 });
    const second = await openQueue(filePath, { queueLeaseMs: 1_000 });
    Object.assign(second, { workerId: "other-worker" });
    let at = 1_000_000;
    first.now = () => at;
    second.now = () => at;
    const failed: string[] = [];
    const onFailed = (job: AkanJob) => void failed.push(job.id);
    const { id } = await first.registerProcessQueue("mail", ["a"], { attempts: 2, removeOnComplete: false });
    const stale = await first.claimJob("mail");
    at += 1_000;
    const current = await second.claimJob("mail");
    if (!stale || !current) throw new Error("the job was not claimed twice");

    await first.runJob(stale, succeed);
    await first.runJob(stale, fail, { onFailed });
    expect(claimRowOf(filePath, id)).toMatchObject({ status: "running", lockedBy: "other-worker#1", attempts: 2 });
    expect(failed).toEqual([]);

    await second.runJob(current, succeed);
    expect(claimRowOf(filePath, id)).toMatchObject({ status: "completed", lockedBy: null });
  });

  test("leaves a job failed as stalled when the run that held it finishes late", async () => {
    const filePath = newFilePath();
    const queue = await openQueue(filePath, { queueLeaseMs: 1_000 });
    let at = 1_000_000;
    queue.now = () => at;
    const failed: string[] = [];
    const { id } = await queue.registerProcessQueue("mail", ["a"]);
    const stale = await queue.claimJob("mail");
    if (!stale) throw new Error("the job was not claimed");
    at += 1_000;
    await queue.failStalled("mail", { onFailed: (job) => void failed.push(job.id) });

    await queue.runJob(stale, succeed);
    expect(rowsOf(filePath)).toEqual([{ id, status: "failed" }]);
    expect(failed).toEqual([id]);
  });
});

describe("SolidQueue under faults", () => {
  test("logs a database error a pump meets rather than leaving it unhandled, and runs the job on the next pump", async () => {
    const filePath = newFilePath();
    const queue = await openQueue(filePath, { busyTimeoutMs: 10 });
    const warnings: string[] = [];
    Object.assign(queue, {
      logger: {
        error: () => undefined,
        warn: (message: string) => void warnings.push(message),
        verbose: () => undefined,
      },
    });
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => void unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    const otherReplica = new Database(filePath);
    try {
      await queue.registerProcessQueue("mail", ["a"]);
      otherReplica.run("BEGIN IMMEDIATE");
      const ran: unknown[] = [];
      queue.registerProcessWorker("mail", async (job) => void ran.push(job.data));
      await until(() => warnings.length > 0);
      await Bun.sleep(20);
      expect(unhandled).toEqual([]);
      expect(warnings).toEqual([expect.stringContaining("database is locked")]);
      expect(ran).toEqual([]);

      otherReplica.run("ROLLBACK");
      queue.wake("mail");
      await until(() => ran.length === 1);
      expect(ran).toEqual([["a"]]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
      otherReplica.close();
    }
  });

  test("fails a job whose payload cannot be read, goes on to the next job of its name, and cleans it up later", async () => {
    const filePath = newFilePath();
    const queue = await openQueue(filePath);
    let at = 1_000_000;
    queue.now = () => at;
    const poison = await queue.registerProcessQueue("mail", ["poison"]);
    at += 1;
    const next = await queue.registerProcessQueue("mail", ["next"]);
    const db = new Database(filePath);
    db.query(`UPDATE "_akan_solid_jobs" SET "payload" = '{"args":' WHERE "id" = ?`).run(poison.id);
    db.close();

    expect(await queue.claimJob("mail")).toMatchObject({ id: next.id, data: ["next"] });
    expect(claimRowOf(filePath, poison.id)).toMatchObject({
      status: "failed",
      lockedBy: null,
      lastError: expect.stringContaining("payload"),
    });

    await closeQueue(queue);
    await openQueue(filePath);
    await Bun.sleep(20);
    expect(rowsOf(filePath)).toEqual([{ id: next.id, status: "running" }]);
  });
});

describe("SolidQueue backlog", () => {
  // Written straight into the table: a job's place in line is its priority, then when it was asked for.
  const fill = (filePath: string, jobs: { priority: number; createdAt: number; runAt: number; lapsed?: boolean }[]) => {
    const db = new Database(filePath);
    const insert = db.prepare(
      `INSERT INTO "_akan_solid_jobs" ("id", "queue", "name", "payload", "status", "priority", "runAt", "attempts", "maxAttempts", "lockedBy", "lockedUntil", "createdAt", "updatedAt")
       VALUES (?, ?, 'mail', ?, ?, ?, ?, ?, 3, ?, ?, ?, 0)`,
    );
    db.transaction(() => {
      for (const [idx, { priority, createdAt, runAt, lapsed }] of jobs.entries())
        insert.run(
          `job-${idx}`,
          queueName,
          JSON.stringify({ args: [idx] }),
          lapsed ? "running" : "pending",
          priority,
          runAt,
          lapsed ? 1 : 0,
          lapsed ? "gone" : null,
          lapsed ? 1 : null,
          createdAt,
        );
    })();
    insert.finalize();
    db.close();
  };
  const jobsOf = (length: number) =>
    Array.from({ length }, (_, idx) => ({
      priority: (idx * 7) % 3,
      createdAt: 1_000 + ((idx * 7919) % length),
      runAt: idx % 4 === 3 ? Number.MAX_SAFE_INTEGER : 1_000 + ((idx * 31) % length),
      lapsed: idx % 20 === 1,
    }));

  test.each([[40], [1_600]])("of %d jobs the due ones are claimed by priority, then by age", async (length) => {
    const filePath = newFilePath();
    const queue = await openQueue(filePath);
    const jobs = jobsOf(length);
    fill(filePath, jobs);
    const expected = jobs
      .map((job, idx) => ({ ...job, idx }))
      .filter(({ runAt }) => runAt !== Number.MAX_SAFE_INTEGER)
      .sort((a, b) => a.priority - b.priority || a.createdAt - b.createdAt)
      .map(({ idx }) => `job-${idx}`);
    const claimed: (string | undefined)[] = [];
    for (let job = await queue.claimJob("mail"); job; job = await queue.claimJob("mail")) claimed.push(job.id);
    expect(claimed).toEqual(expected);
  });

  test("a long backlog is not sorted for each job taken from it", async () => {
    const filePath = newFilePath();
    const query = spyOn(Database.prototype, "query");
    try {
      const queue = await openQueue(filePath);
      fill(filePath, jobsOf(3_000));
      const statements = query.mock.results.map(({ value }) => value as Statement);
      const taken = statements.map((statement) => spyOn(statement, "get"));
      await queue.claimJob("mail");
      const sent = statements.filter((_, idx) => taken[idx].mock.calls.length);
      const db = new Database(filePath, { readonly: true });
      const plans = sent.flatMap((statement) =>
        db
          .query(`EXPLAIN QUERY PLAN ${statement.toString()}`)
          .all()
          .map((row) => (row as { detail: string }).detail),
      );
      db.close();
      expect(plans).toContain(
        "SEARCH _akan_solid_jobs USING INDEX _akan_solid_jobs_order_idx (queue=? AND name=? AND status=?)",
      );
      expect(plans.join("\n")).not.toContain("TEMP B-TREE");
    } finally {
      query.mockRestore();
    }
  });
});
