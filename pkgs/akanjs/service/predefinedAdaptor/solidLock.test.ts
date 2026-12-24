import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseUnavailableError } from "../databaseUnavailableError";
import { SolidCache } from "./solidCache.adaptor";
import { SolidQueue } from "./solidQueue.adaptor";
import { getSolidConfig, type SolidConfig } from "./solidSqlite";

const longestStall = async (run: () => Promise<unknown>) => {
  let longest = 0;
  let last = performance.now();
  const beat = () => {
    longest = Math.max(longest, performance.now() - last);
    last = performance.now();
  };
  const timer = setInterval(beat, 5);
  try {
    await run();
  } finally {
    clearInterval(timer);
  }
  beat();
  return longest;
};

describe("a cache and queue file another process has locked", () => {
  const filePath = path.join(tmpdir(), `solid-lock-${crypto.randomUUID()}.db`);
  const open: { onDestroy(): Promise<void> }[] = [];
  const warnings: string[] = [];

  const start = async <T extends SolidCache | SolidQueue>(adaptor: T, solid: SolidConfig = {}) => {
    Object.assign(adaptor, {
      config: getSolidConfig({ solid: { queuePollIntervalMs: 20, ...solid, filePath } }),
      queueName: "queue-test",
      workerId: crypto.randomUUID(),
      logger: { error: () => undefined, warn: (line: string) => warnings.push(line), verbose: () => undefined },
    });
    await adaptor.onInit();
    open.push(adaptor);
    return adaptor;
  };
  const hold = (ms: number) => {
    const other = new Database(filePath, { create: true });
    other.run("PRAGMA journal_mode = WAL");
    other.run("BEGIN IMMEDIATE");
    return Bun.sleep(ms).then(() => {
      other.run("COMMIT");
      other.close();
    });
  };
  const until = async (done: () => boolean) => {
    for (const from = Date.now(); !done(); await Bun.sleep(5)) if (Date.now() - from > 3000) throw new Error("late");
  };

  afterEach(async () => {
    for (const adaptor of open.splice(0)) await adaptor.onDestroy();
    warnings.length = 0;
    for (const suffix of ["", "-wal", "-shm"]) rmSync(`${filePath}${suffix}`, { force: true });
  });

  test("is waited for while this process goes on answering, at boot and after it", async () => {
    const atBoot = hold(200);
    let cache!: SolidCache;
    let queue!: SolidQueue;
    const booting = await longestStall(async () => {
      cache = await start(new SolidCache());
      queue = await start(new SolidQueue());
    });
    await atBoot;
    const ran: unknown[] = [];
    queue.registerProcessWorker("mail", async (job) => void ran.push(...(job.data as unknown[])));
    await cache.set("topic", "read", "kept");
    const held = hold(300);
    const stall = await longestStall(async () => {
      expect(await cache.get<string>("topic", "read")).toBe("kept");
      const counts = [1, 2, 3].map(async () => await cache.incr("topic", "count"));
      await queue.registerProcessQueue("mail", ["once"]);
      expect(await Promise.all(counts)).toEqual([1, 2, 3]);
      await until(() => ran.length > 0);
    });
    await held;
    //? The lock is let go by this same process, so a wait that blocked it would last its whole `busyTimeoutMs`.
    expect(Math.max(booting, stall)).toBeLessThan(1000);
    expect(ran).toEqual(["once"]);
  });

  test("refuses a write as a 503 once its own wait is over, and gives a lease its whole time from when it was won", async () => {
    const cache = await start(new SolidCache(), { busyTimeoutMs: 60 });
    const long = hold(200);
    const refused = await cache.set("topic", "key", "late").catch((error: unknown) => error);
    expect(DatabaseUnavailableError.is(refused, "databaseLocked")).toBe(true);
    await long;
    expect(await cache.get("topic", "key")).toBeUndefined();
    const patient = await start(new SolidCache());
    const held = hold(200);
    expect(await patient.acquireLease("lease", "one", "me", 150)).toBe(true);
    await held;
    expect(await cache.acquireLease("lease", "one", "other", 150)).toBe(false);
  });

  test("keeps a finished job's outcome until it can be written, so the job does not run again", async () => {
    const queue = await start(new SolidQueue(), { busyTimeoutMs: 40, queueLeaseMs: 120 });
    let runs = 0;
    let held!: Promise<void>;
    queue.registerProcessWorker("mail", async () => {
      runs++;
      held = hold(400);
    });
    await queue.registerProcessQueue("mail", ["once"], { attempts: 3 });
    await until(() => runs > 0);
    await held;
    await Bun.sleep(200);
    expect(runs).toBe(1);
    const db = new Database(filePath, { readonly: true });
    expect(db.query(`SELECT "id" FROM "_akan_solid_jobs"`).all()).toEqual([]);
    db.close();
  });
});
