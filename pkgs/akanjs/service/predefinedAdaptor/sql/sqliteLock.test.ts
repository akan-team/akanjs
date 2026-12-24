import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { ConformanceEnv, type SqlDriver } from "../../../test/conformance";
import { DatabaseUnavailableError } from "../../databaseUnavailableError";
import type { SqliteDatabase } from "../database.adaptor";
import type { SqliteDatabaseConfig } from "./types";

/** Another process's connection to the same file. */
class OtherProcess {
  readonly db: Database;
  constructor(database: SqliteDatabase) {
    this.db = new Database(database.config.filePath);
  }
  hold(ms: number, begin = "BEGIN IMMEDIATE") {
    this.db.run(begin);
    if (begin === "BEGIN") this.db.query(`SELECT * FROM "probe"`).all();
    return Bun.sleep(ms).then(() => {
      this.db.run("COMMIT");
    });
  }
}

/** The longest this process went without answering anything while `run` was waited for. */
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

//? The lock is let go by this same process, so a wait that blocked it would last its whole `busyTimeoutMs`.
const blockedMs = 1_000;

const journals = ["WAL", "DELETE"] as const;

describe.each(journals)("a SQLite file (%s) another process has locked", (journalMode) => {
  let driver: SqlDriver;
  let database: SqliteDatabase;
  let other: OtherProcess;

  const open = async (sqlite: SqliteDatabaseConfig = {}) => {
    driver = await ConformanceEnv.openSqlDriver("sqlite", { sqlite: { journalMode, ...sqlite } });
    database = driver.database as SqliteDatabase;
    await database.getConnection().execute(`CREATE TABLE "probe" ("id" INTEGER PRIMARY KEY, "title" TEXT NOT NULL)`);
    other = new OtherProcess(database);
  };
  const insert = async (title: string) =>
    await database
      .getConnection()
      .prepare(`INSERT INTO "probe" ("title") VALUES (?) RETURNING "title"`)
      .get<{ title: string }>(title);
  const insertPair = async (title: string) =>
    await database.transaction(async () => {
      await insert(`${title}-1`);
      await Bun.sleep(1);
      await insert(`${title}-2`);
    });
  const titles = async () =>
    (await database.getConnection().prepare(`SELECT "title" FROM "probe" ORDER BY "id"`).all<{ title: string }>()).map(
      ({ title }) => title,
    );

  afterEach(async () => {
    other?.db.close();
    await driver?.close();
  });

  test("keeps this one answering, and its writes land once, in the order asked, when the lock is free", async () => {
    await open();
    const held = other.hold(300);
    const stall = await longestStall(async () => {
      await Promise.all([insert("first"), insertPair("second"), insert("third"), database.setMeta("fourth", "kept")]);
    });
    await held;
    expect(stall).toBeLessThan(blockedMs);
    expect(await titles()).toEqual(["first", "second-1", "second-2", "third"]);
    expect(await database.getMeta("fourth")).toBe("kept");
  });

  test("refuses what waited past the limit as a 503 that says when to ask again, and writes none of it", async () => {
    await open({ busyTimeoutMs: 100 });
    const held = other.hold(1_500);
    const askedAt = performance.now();
    const refused = await Promise.all(
      [insert("one"), insertPair("two"), ...Array.from({ length: 20 }, () => insert("more"))].map(
        async (write) => await write.catch((error: unknown) => error),
      ),
    );
    expect(performance.now() - askedAt).toBeLessThan(1_000);
    for (const error of refused) {
      expect(DatabaseUnavailableError.is(error, "databaseLocked")).toBe(true);
      expect(error).toMatchObject({ statusCode: 503, data: { seconds: 1 }, cause: { code: "SQLITE_BUSY" } });
    }
    await held;
    expect(await titles()).toEqual([]);
    await insertPair("later");
    expect(await titles()).toEqual(["later-1", "later-2"]);
  });

  test("starts beside a process that is still preparing it, however short a write's own wait is", async () => {
    await open({ busyTimeoutMs: 20 });
    const held = other.hold(300);
    const stall = await longestStall(async () => {
      const second = await driver.sibling();
      expect(await second.database.getMeta("anything")).toBeUndefined();
      await second.close();
    });
    await held;
    expect(stall).toBeLessThan(blockedMs);
  });
});

describe("a rollback-journal SQLite file another process reads", () => {
  test("commits once that read is over, and gives a transaction that waited too long back whole", async () => {
    const driver = await ConformanceEnv.openSqlDriver("sqlite", {
      sqlite: { journalMode: "DELETE", busyTimeoutMs: 200 },
    });
    const database = driver.database as SqliteDatabase;
    const write = async (title: string) =>
      await database.transaction(async () => {
        for (const part of [1, 2])
          await database.getConnection().prepare(`INSERT INTO "probe" ("title") VALUES (?)`).run(`${title}-${part}`);
      });
    const titles = async () => await database.getConnection().prepare(`SELECT "title" FROM "probe"`).all();
    try {
      await database.getConnection().execute(`CREATE TABLE "probe" ("id" INTEGER PRIMARY KEY, "title" TEXT NOT NULL)`);
      const other = new OtherProcess(database);
      const short = other.hold(80, "BEGIN");
      await write("waited");
      await short;
      expect(await titles()).toHaveLength(2);
      const long = other.hold(500, "BEGIN");
      await expect(write("refused")).rejects.toMatchObject({ code: "databaseLocked", statusCode: 503 });
      expect(await titles()).toHaveLength(2);
      await long;
      await write("later");
      expect(await titles()).toHaveLength(4);
      other.db.close();
    } finally {
      await driver.close();
    }
  });
});
