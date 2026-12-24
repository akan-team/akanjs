import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import postgres, { type Sql } from "postgres";
import { ConformanceEnv, type SqlDriver } from "../../../test/conformance";
import { DatabaseUnavailableError } from "../../databaseUnavailableError";
import type { PostgresDatabase } from "../database.adaptor";

const poolerTimeoutMs = 3000;

const failureOf = async (work: Promise<unknown>) =>
  await work.then(
    () => null,
    (error: unknown) => error,
  );

describe.if(ConformanceEnv.has("postgres pooler", "postgres") && ConformanceEnv.has("postgres pooler", "pooler"))(
  "a Postgres behind a pooler in transaction mode",
  () => {
    const table = ConformanceEnv.uniqueName("probe");
    let direct: SqlDriver;
    let driver: SqlDriver;
    let database: PostgresDatabase;
    let admin: Sql;

    const read = async (n = 0) =>
      await database.getConnection().prepare(`SELECT ${n} AS "n", "title" FROM "${table}" WHERE "id" = ?`).all(n);
    const locks = async () =>
      (
        await admin.unsafe(`SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND objid = $1::oid`, [
          await admin
            .unsafe(`SELECT hashtext(current_schema() || $1)::bigint & 4294967295 AS "key"`, [
              `akan:index:${table}_idx`,
            ])
            .then(([row]) => String(row?.key)),
        ])
      ).length;

    beforeAll(async () => {
      admin = postgres(ConformanceEnv.url("postgres") as string, { max: 1, onnotice: () => undefined });
      direct = await ConformanceEnv.openSqlDriver("postgres");
      driver = await direct.through(ConformanceEnv.url("pooler") as string, { poolerTimeoutMs });
      database = driver.database as PostgresDatabase;
      await database
        .getConnection()
        .execute(`CREATE TABLE "${table}" ("id" SERIAL PRIMARY KEY, "title" TEXT NOT NULL)`);
    }, 30_000);

    afterAll(async () => {
      await driver.close();
      await admin.unsafe(`DROP TABLE IF EXISTS "${table}"`);
      await admin.end();
      await direct.close();
    }, 30_000);

    test("answers many statements at once, in and out of transactions, though none stays on one connection", async () => {
      for (let round = 0; round < 5; round++)
        await Promise.all(
          Array.from({ length: 24 }, async (_, n) => (n % 2 ? read(n) : database.transaction(async () => read(n)))),
        );
    }, 20_000);

    test("leaves no lock behind when an index is built while other statements take the connections", async () => {
      let building = true;
      const busy = Array.from({ length: 4 }, async () => {
        while (building) await database.getConnection().prepare(`SELECT pg_sleep(0.01)`).all();
      });
      const name = `${table}_idx`;
      for (let round = 0; round < 3; round++) {
        await database.buildIndexConcurrently({
          name,
          next: `${name}_next`,
          create: (index) => `CREATE INDEX CONCURRENTLY IF NOT EXISTS "${index}" ON "${table}" ("title")`,
          replace: true,
        });
        expect(await locks()).toBe(0);
      }
      building = false;
      await Promise.all(busy);
      expect(await database.hasValidIndex(name)).toBe(true);
    }, 30_000);

    test("refuses what waits when the pooler has no connection to give, the next at once, and then serves again", async () => {
      const hogs = postgres(ConformanceEnv.url("pooler") as string, { max: 3, prepare: false });
      const held = Promise.all(Array.from({ length: 3 }, async () => await hogs.unsafe(`SELECT pg_sleep(9)`)));
      await Bun.sleep(300);
      const from = performance.now();
      const failures = await Promise.all(Array.from({ length: 12 }, async (_, n) => failureOf(read(n))));
      expect(performance.now() - from).toBeWithin(poolerTimeoutMs * 0.8, poolerTimeoutMs * 2);
      expect(failures.every((error) => DatabaseUnavailableError.is(error, "databaseUnreachable"))).toBe(true);
      const trial = failureOf(Bun.sleep(300).then(async () => read()));
      await Bun.sleep(350);
      const askedAt = performance.now();
      expect(DatabaseUnavailableError.is(await failureOf(read()), "databaseUnreachable")).toBe(true);
      expect(performance.now() - askedAt).toBeLessThan(poolerTimeoutMs / 2);
      await held;
      await trial;
      while (await failureOf(read())) await Bun.sleep(20);
      expect(performance.now() - from).toBeLessThan(12_000);
      await hogs.end();
    }, 30_000);
  },
);
