import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, truncateSync, writeFileSync } from "node:fs";
import * as fsPromises from "node:fs/promises";
import path from "node:path";
import { takeBackDatabase } from "../../../@akanjs/native/packages/desktop/src/serverData.ts";
import { TestFolders } from "../../test/testFolders";

const real = { ...fsPromises };
/** The write to the disk that fails, counted from the start of a `take`, and whether the process goes on after it. */
let failure: { at: number; error: Error; ends: boolean } | null = null;
let writes = 0;
const isFailing = () => {
  writes += 1;
  return !!failure && (failure.ends ? writes >= failure.at : writes === failure.at);
};
const counted =
  <Args extends unknown[], Result>(run: (...args: Args) => Promise<Result>) =>
  async (...args: Args) => {
    if (isFailing()) throw failure?.error;
    return await run(...args);
  };
mock.module("node:fs/promises", () => ({
  ...real,
  rm: counted(async (file: string, options?: { force?: boolean }) => await real.rm(file, options)),
  rename: counted(async (from: string, to: string) => await real.rename(from, to)),
  writeFile: counted(async (file: string, text: string) => await real.writeFile(file, text)),
  open: counted(async (file: string, flags: string) => await real.open(file, flags)),
}));
const { SqliteSnapshot } = await import("../ops/sqliteSnapshot");
const { DatabaseCopy } = await import("./databaseCopy");

const vacuumInto = SqliteSnapshot.vacuumInto;
let onCopy: ((target: string) => void) | null = null;
const killed = new Error("this process was killed");
const noSpace = Object.assign(new Error("database or disk is full"), { code: "SQLITE_FULL" });

let dir = "";
let database = "";
beforeEach(() => {
  dir = TestFolders.make("akan-database-copy").dir;
  database = path.join(dir, "app.db");
  const db = new Database(database);
  db.run("PRAGMA journal_mode = WAL");
  db.run("CREATE TABLE note (text TEXT)");
  db.run("INSERT INTO note VALUES ('old')");
  db.close();
  SqliteSnapshot.vacuumInto = (source, target) => {
    const isCut = isFailing();
    onCopy?.(target);
    vacuumInto(source, target);
    if (!isCut) return;
    //? What each leaves behind: a kill the pages it got to, and a full disk an empty file, seen on a real one.
    truncateSync(target, failure?.ends ? 5000 : 0);
    throw failure?.error;
  };
});
afterEach(() => {
  failure = null;
  onCopy = null;
  SqliteSnapshot.vacuumInto = vacuumInto;
});

const inDatabase = <T>(file: string, run: (db: Database) => T): T => {
  const db = new Database(file, { readwrite: true, create: false });
  try {
    return run(db);
  } finally {
    db.close();
  }
};
/** The rows of a database that is whole. */
const rowsOf = (file: string) =>
  inDatabase(file, (db) => {
    expect(db.query("PRAGMA integrity_check").values()).toEqual([["ok"]]);
    return db
      .query<{ text: string }, []>("SELECT text FROM note")
      .all()
      .map(({ text }) => text);
  });
const migrate = (text: string) => void inDatabase(database, (db) => db.run("UPDATE note SET text = ?", [text]));
const run = (session: string) => new DatabaseCopy(database, dir, session);
const recorded = () => {
  const file = path.join(dir, DatabaseCopy.recordName);
  return existsSync(file)
    ? (JSON.parse(readFileSync(file, "utf8")) as { session: string; copy: string; finished?: boolean })
    : null;
};
const staged = () => readdirSync(dir).filter((file) => /^app\.db\..*\.tmp$/.test(file));
const copy = () => run("").path;
const beforeFailure = () => run("").beforeFailure;

/** `take` in a process that fails at its `at`-th write; true once that is past its last one. */
const takeFailing = async (session: string, at: number, how: { error: Error; ends: boolean }) => {
  writes = 0;
  failure = { at, ...how };
  try {
    await run(session).take();
    return true;
  } catch (error) {
    expect(error).toBe(how.error);
    return false;
  } finally {
    failure = null;
  }
};

describe("the copy of a database about to be migrated", () => {
  test("is whole while another process writes, and holds up none of its writes", async () => {
    inDatabase(database, (db) => {
      db.run("CREATE TABLE pair (n INTEGER, half TEXT, filling TEXT)");
      const add = db.query("INSERT INTO pair VALUES (0, 'none', ?)");
      db.transaction(() => {
        for (let idx = 0; idx < 5000; idx++) add.run("x".repeat(1000));
      })();
    });
    const writer = Bun.spawn(
      [
        process.execPath,
        "-e",
        `import { Database } from "bun:sqlite";
const db = new Database(${JSON.stringify(database)});
const add = db.query("INSERT INTO pair VALUES (?, ?, 'x')");
const both = db.transaction((n) => { add.run(n, "first"); add.run(n, "second"); });
process.on("message", () => { db.close(); process.exit(0); });
for (let n = 1; ; n++) {
  both(n);
  if (n === 1) process.send("writing");
  if (n % 20 === 0) await Bun.sleep(0);
}`,
      ],
      { stdout: "inherit", stderr: "inherit", ipc: () => writing.resolve() },
    );
    const writing = Promise.withResolvers<void>();
    await writing.promise;
    const written = () =>
      inDatabase(database, (db) => db.query<{ n: number }, []>("SELECT max(n) AS n FROM pair").get()?.n ?? 0);
    for (const session of ["s1", "s2", "s3"]) {
      const before = written();
      await run(session).take();
      const after = written();
      expect(rowsOf(copy())).toEqual(["old"]);
      const { last, halves } = inDatabase(copy(), (db) => ({
        last: db.query<{ n: number }, []>("SELECT max(n) AS n FROM pair").get()?.n ?? 0,
        halves: db.query("SELECT n FROM pair WHERE n > 0 GROUP BY n HAVING count(*) <> 2").all(),
      }));
      expect(halves).toEqual([]);
      expect(last).toBeGreaterThanOrEqual(before);
      expect(last).toBeLessThanOrEqual(after);
      await run(session).finish();
    }
    const last = written();
    while (written() === last) await Bun.sleep(1);
    writer.send("stop");
    expect(await writer.exited).toBe(0);
  }, 30_000);

  const earlier = {
    "no run before it": async () => {},
    "a run that failed halfway": async () => {
      await run("s0").take();
      migrate("half");
    },
    "two runs that failed halfway": async () => {
      await run("s0").take();
      migrate("half");
      await run("s0b").take();
    },
    "a run that migrated": async () => {
      await run("s0").take();
      migrate("done");
      await run("s0").finish();
    },
  };

  test.each(Object.entries(earlier))(
    "cut off at any step is not taken for one, and loses no older rows: %s",
    async (name, prepare) => {
      const hasFailed = name.includes("failed");
      for (let at = 1, isDone = false; !isDone; at++) {
        for (const file of readdirSync(dir)) if (/pre-|migration\.json/.test(file)) await real.rm(path.join(dir, file));
        migrate("old");
        await prepare();
        const now = rowsOf(database);
        isDone = await takeFailing("s1", at, { error: killed, ends: true });

        const record = recorded();
        if (record?.session === "s1") expect(rowsOf(record.copy)).toEqual(now);
        await run("an older release").drop();
        if (!recorded()) expect(existsSync(copy())).toBe(false);
        if (hasFailed) expect([copy(), beforeFailure()].filter(existsSync).map(rowsOf)).toContainEqual(["old"]);

        await run("s2").take();
        expect(recorded()).toMatchObject({ session: "s2", copy: copy() });
        expect(rowsOf(copy())).toEqual(now);
        expect(rowsOf(database)).toEqual(now);
        expect(staged()).toEqual([]);
        if (hasFailed) expect(rowsOf(beforeFailure())).toEqual(["old"]);
        else if (existsSync(beforeFailure())) expect(rowsOf(beforeFailure())).toEqual(now);
      }
    },
    30_000,
  );

  test("on a disk that is full at any step fails, and is made by the same run once there is room", async () => {
    await run("s0").take();
    migrate("half");
    for (let at = 1; !(await takeFailing(`s${at}`, at, { error: noSpace, ends: false })); at++) {
      const record = recorded();
      if (record?.session === `s${at}`) expect(rowsOf(record.copy)).toEqual(["half"]);
      await run(`s${at}`).take();
      expect(recorded()?.session).toBe(`s${at}`);
      expect(rowsOf(copy())).toEqual(["half"]);
      expect(rowsOf(beforeFailure())).toEqual(["old"]);
      expect(rowsOf(database)).toEqual(["half"]);
      expect(staged()).toEqual([]);
    }
  });

  test("is made after the outdated one is gone, so the disk needs room for the database twice", async () => {
    await run("s1").take();
    migrate("done");
    await run("s1").finish();
    let outdated: string[] = [];
    onCopy = () => (outdated = [copy(), beforeFailure()].filter(existsSync));
    await run("s2").take();
    expect(outdated).toEqual([]);
    expect(rowsOf(copy())).toEqual(["done"]);

    await real.rm(path.join(dir, DatabaseCopy.recordName));
    await run("s3").take();
    expect(outdated).toEqual([]);
  });

  test("stays the one from before the first start of a trial", async () => {
    await run("trial").take();
    migrate("half");
    await run("trial").take();
    expect(rowsOf(copy())).toEqual(["old"]);
    expect(existsSync(beforeFailure())).toBe(false);
  });

  test("is put back after a failed update, and the next update takes a new one", async () => {
    await run("s1").take();
    migrate("new");
    expect(await takeBackDatabase(dir, "s1")).toBe(true);
    expect(rowsOf(database)).toEqual(["old"]);
    expect(rowsOf(`${database}.pre-rollback`)).toEqual(["new"]);
    expect([existsSync(copy()), recorded()]).toEqual([false, null]);

    await run("s2").take();
    migrate("newer");
    expect(await takeBackDatabase(dir, "s1")).toBe(false);
    expect(await takeBackDatabase(dir, "s2")).toBe(true);
    expect(rowsOf(database)).toEqual(["old"]);
  });

  test("goes once a later run has nothing left to migrate, with what a killed copy left", async () => {
    await run("s1").take();
    migrate("new");
    await run("s1").finish();
    expect(await takeBackDatabase(dir, "s1")).toBe(true);
    await run("s2").take();
    writeFileSync(`${copy()}.tmp`, "half a copy");
    await run("s2").drop();
    expect([existsSync(copy()), staged()]).toEqual([true, []]);
    await run("s3").drop();
    expect(readdirSync(dir).filter((file) => !/-(wal|shm)$/.test(file))).toEqual(["app.db"]);
  });

  test("of a run killed after its last migration is no failed one's", async () => {
    await run("s1").take();
    migrate("done");
    await run("s1").drop();
    await run("s2").take();
    expect(existsSync(beforeFailure())).toBe(false);
    expect(rowsOf(copy())).toEqual(["done"]);
  });
});
