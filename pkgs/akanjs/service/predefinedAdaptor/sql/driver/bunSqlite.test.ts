import { Database } from "bun:sqlite";
import { describe, expect, spyOn, test } from "bun:test";
import { BunSqliteClient } from "./bunSqlite";
import { SchemaStatements } from "./schemaStatements";
import { SqliteWriteLine } from "./sqliteWriteLine";

class HeldLine {
  readonly line = new SqliteWriteLine({ patienceMs: 0 });
  readonly #held = Promise.withResolvers<void>();
  constructor() {
    void this.line.hold({}, async () => await this.#held.promise);
  }
  release() {
    this.#held.resolve();
  }
}

const settles = async (pending: Promise<unknown>) =>
  await Promise.race([pending.then(() => true), Bun.sleep(10).then(() => false)]);

const openClient = (line: () => SqliteWriteLine) => {
  const db = new Database(":memory:", { strict: true });
  db.run(`CREATE TABLE "person" ("id" INTEGER PRIMARY KEY, "name" TEXT NOT NULL)`);
  db.run(`INSERT INTO "person" ("name") VALUES ('Kenny')`);
  return () => new BunSqliteClient(db, line());
};

describe("BunSqliteClient write turn", () => {
  test("lets a statement that only reads rows skip a held turn, however it is spelled", async () => {
    const held = new HeldLine();
    const client = openClient(() => held.line)();
    for (const sql of [
      `SELECT "name" FROM "person"`,
      `/* list */ SELECT "name" FROM "person"`,
      `WITH "named" AS (SELECT "name" FROM "person") SELECT * FROM "named"`,
      "VALUES (1)",
      `PRAGMA table_info("person")`,
    ])
      expect(await settles(client.prepare(sql).all())).toBe(true);
    held.release();
  });

  test("holds every statement that writes, or changes the transaction or the connection, until the turn is free", async () => {
    let held = new HeldLine();
    const clientOf = openClient(() => held.line);
    for (const [sql, read] of [
      [`INSERT INTO "person" ("name") VALUES ('Lee') RETURNING "id"`, "get"],
      [`WITH "old" AS (SELECT "id" FROM "person") UPDATE "person" SET "name" = 'Park' WHERE "id" IN "old"`, "run"],
      ["BEGIN", "run"],
      ["SAVEPOINT inner_write", "run"],
      ["RELEASE inner_write", "run"],
      ["/* done */ COMMIT", "run"],
      ["ATTACH ':memory:' AS other", "run"],
      ["DETACH other", "run"],
      ["PRAGMA foreign_keys = ON", "run"],
    ] as const) {
      held = new HeldLine();
      const statement = clientOf().prepare(sql);
      const pending = read === "get" ? statement.get() : statement.run();
      expect(await settles(pending)).toBe(false);
      held.release();
      expect(await settles(pending)).toBe(true);
    }
  });
});

describe("BunSqliteClient beside a process that changes the schema", () => {
  const refused = () => {
    throw Object.assign(new Error("vtable constructor failed: search_fts"), { code: "SQLITE_SCHEMA" });
  };
  const open = () => {
    const db = new Database(":memory:", { strict: true });
    db.run(`CREATE TABLE "person" ("id" INTEGER PRIMARY KEY, "name" TEXT NOT NULL)`);
    return { db, client: new BunSqliteClient(db) };
  };
  const sentOf = (db: Database, sql: string) =>
    (sql.includes("?") && SchemaStatements.on(db)?.of(sql)) || db.query(sql);
  const insert = `INSERT INTO "person" ("name") VALUES (?)`;
  const list = `SELECT "name" FROM "person"`;

  test("sends a write and a read once more when SQLite refused it for that", async () => {
    const { db, client } = open();
    spyOn(sentOf(db, insert), "run").mockImplementationOnce(refused);
    await client.prepare(insert).run("Kenny");
    spyOn(sentOf(db, list), "all").mockImplementationOnce(refused);
    expect(await client.prepare(list).all()).toEqual([{ name: "Kenny" }]);
  });

  test("tells a refusal that lasts, and repeats no other", async () => {
    const { db, client } = open();
    const run = spyOn(sentOf(db, insert), "run").mockImplementation(refused);
    await expect(client.prepare(insert).run("Kenny")).rejects.toThrow("vtable constructor failed");
    expect(run).toHaveBeenCalledTimes(2);
    run.mockClear();
    run.mockImplementation(() => {
      throw Object.assign(new Error("no such table"), { code: "SQLITE_ERROR" });
    });
    await expect(client.prepare(insert).run("Kenny")).rejects.toThrow("no such table");
    expect(run).toHaveBeenCalledTimes(1);
  });
});
