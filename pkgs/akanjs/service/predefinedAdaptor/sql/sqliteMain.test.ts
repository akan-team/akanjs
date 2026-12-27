import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { copyFile, stat } from "node:fs/promises";
import path from "node:path";
import { ConformanceEnv } from "../../../test/conformance";
import { closeFile } from "./sqliteMain";

describe("a server that closes its SQLite file", () => {
  let dir: string;
  let remove: () => Promise<void>;
  let warned: string[];
  const logger = { warn: (text: string) => void warned.push(text) };
  const open = () => {
    const db = new Database(path.join(dir, "app.db"));
    db.run("PRAGMA journal_mode = WAL");
    db.run(`CREATE TABLE IF NOT EXISTS "probe" ("title" TEXT NOT NULL)`);
    return db;
  };
  const titlesIn = (file: string) => {
    const db = new Database(file);
    const titles = db.query<{ title: string }, []>(`SELECT "title" FROM "probe"`).all();
    db.close();
    return titles.map(({ title }) => title);
  };

  beforeEach(async () => {
    ({ dir, remove } = await ConformanceEnv.tempDir("akan-sqlite-main"));
    warned = [];
  });
  afterEach(async () => {
    await remove();
  });

  test("leaves all of it in the file and an empty log", async () => {
    const db = open();
    db.run(`INSERT INTO "probe" VALUES ('saved')`);
    closeFile(db, logger);
    const log = await stat(path.join(dir, "app.db-wal")).catch(() => null);
    expect(log?.size ?? 0).toBe(0);
    await copyFile(path.join(dir, "app.db"), path.join(dir, "copy.db"));
    expect(titlesIn(path.join(dir, "copy.db"))).toEqual(["saved"]);
    expect(warned).toEqual([]);
  });

  test("leaves the log to another server that wrote while the disk took it, and keeps that one from no write", () => {
    const [db, other] = [open(), open()];
    db.run(`INSERT INTO "probe" VALUES ('saved')`);
    const [query, run] = [db.query.bind(db), db.run.bind(db)];
    const asked: string[] = [];
    db.query = ((sql: string) => {
      if (!sql.includes("wal_checkpoint")) return query(sql);
      asked.push(sql);
      const rows = query(sql).values();
      other.run(`INSERT INTO "probe" VALUES ('meanwhile')`);
      return { values: () => rows };
    }) as unknown as typeof db.query;
    db.run = ((sql: string) => {
      asked.push(sql);
      return run(sql);
    }) as typeof db.run;
    closeFile(db, logger);
    expect(asked).toEqual(["PRAGMA wal_checkpoint(PASSIVE)"]);
    expect(() => query("SELECT 1").get()).toThrow(/closed/);
    other.run(`INSERT INTO "probe" VALUES ('later')`);
    other.close();
    expect(titlesIn(path.join(dir, "app.db"))).toEqual(["saved", "meanwhile", "later"]);
    expect(warned).toEqual([]);
  });
});
