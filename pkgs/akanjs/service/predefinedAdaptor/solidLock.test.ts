import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseUnavailableError } from "../databaseUnavailableError";
import { commitAfterTurns } from "./lockHolder.fixture";
import { SolidCache } from "./solidCache.adaptor";
import { SolidQueue } from "./solidQueue.adaptor";
import { getSolidConfig, type SolidConfig } from "./solidSqlite";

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
  const lock = () => {
    const other = new Database(filePath, { create: true });
    other.run("PRAGMA journal_mode = WAL");
    other.run("BEGIN IMMEDIATE");
    return other;
  };
  const hold = async (ms: number) => {
    const other = lock();
    await Bun.sleep(ms);
    other.run("COMMIT");
    other.close();
  };
  const holdForTurns = () => {
    const other = lock();
    const holding = { isOver: false, over: Promise.resolve() };
    holding.over = commitAfterTurns(other).then(() => {
      holding.isOver = true;
      other.close();
    });
    return holding;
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
    const atBoot = holdForTurns();
    const cache = await start(new SolidCache());
    expect(atBoot.isOver).toBe(true);
    const queue = await start(new SolidQueue());
    const ran: unknown[] = [];
    queue.registerProcessWorker("mail", async (job) => void ran.push(...(job.data as unknown[])));
    await cache.set("topic", "read", "kept");
    const held = holdForTurns();
    expect(await cache.get<string>("topic", "read")).toBe("kept");
    expect(held.isOver).toBe(false);
    const counts = [1, 2, 3].map(async () => await cache.incr("topic", "count"));
    await queue.registerProcessQueue("mail", ["once"]);
    expect(await Promise.all(counts)).toEqual([1, 2, 3]);
    expect(held.isOver).toBe(true);
    await until(() => ran.length > 0);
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
