import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { TestFolders } from "../../../test/testFolders";
import { SteadyCounts } from "./SteadyCounts";

const countSql = `SELECT count(*) AS "count" FROM "probe" WHERE "n" >= ?`;

describe("SteadyCounts", () => {
  let dir: string;
  let db: Database;
  let other: Database;
  let counts: SteadyCounts;
  let reads: number;

  const count = async (from: unknown = 0) =>
    await counts.read(countSql, [from], async () => {
      reads++;
      return (db.query(countSql).get(from as number) as { count: number }).count;
    });
  const readsOf = async (fn: () => Promise<unknown>) => {
    const before = reads;
    await fn();
    return reads - before;
  };

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "akan-steady-"));
    const file = path.join(dir, "probe.db");
    db = new Database(file);
    db.run("PRAGMA journal_mode = WAL");
    db.run(`CREATE TABLE "probe" ("n" INTEGER)`);
    db.run(`INSERT INTO "probe" VALUES (1), (2), (3)`);
    other = new Database(file);
    counts = new SteadyCounts(db, 0);
    reads = 0;
    await count();
  });
  afterEach(async () => {
    db.close();
    other.close();
    await TestFolders.remove(dir);
  });

  test("answers from the last count while nothing is written, and each set of params from its own", async () => {
    expect(await readsOf(() => count())).toBe(1);
    expect(await readsOf(async () => expect(await count()).toBe(3))).toBe(0);
    expect(await readsOf(async () => expect(await count(2)).toBe(2))).toBe(1);
    expect(await readsOf(async () => expect(await count(2)).toBe(2))).toBe(0);
    expect(await readsOf(async () => expect(await count()).toBe(3))).toBe(0);
  });

  test("counts again after a write of its own, of another connection, and a table made anew", async () => {
    await count();
    db.run(`INSERT INTO "probe" VALUES (4)`);
    expect(await count()).toBe(4);
    db.run(`UPDATE "probe" SET "n" = -1 WHERE "n" = 4`);
    expect(await count()).toBe(3);
    other.run(`DELETE FROM "probe" WHERE "n" = 3`);
    expect(await count()).toBe(2);
    db.run(`DELETE FROM "probe"`);
    expect(await count()).toBe(0);
    db.run(`INSERT INTO "probe" VALUES (1)`);
    expect(await count()).toBe(1);
    db.run(`DROP TABLE "probe"`);
    db.run(`CREATE TABLE "probe" ("n" INTEGER)`);
    expect(await count()).toBe(0);
  });

  test("keeps no count whose params would share a key with another's", async () => {
    await count(null);
    expect(await readsOf(async () => expect(await count(Number.NEGATIVE_INFINITY)).toBe(3))).toBe(1);
    expect(await readsOf(async () => expect(await count(Number.NEGATIVE_INFINITY)).toBe(3))).toBe(1);
    expect(await count(null)).toBe(0);
  });

  test("leaves a cheap count alone", async () => {
    counts = new SteadyCounts(db, Number.POSITIVE_INFINITY);
    await count();
    expect(await readsOf(async () => expect(await count()).toBe(3))).toBe(1);
  });
});
