import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { ConformanceEnv, type SqlDriver } from "../../../test/conformance";
import { TcpProxy } from "../../../test/tcpProxy";
import { DatabaseUnavailableError } from "../../databaseUnavailableError";
import { PostgresLine } from "./driver/postgresLine";
import { PostgresPool } from "./driver/postgresPool";

const hangTimeoutMs = 3000;

const failureOf = async (work: Promise<unknown>) =>
  await work.then(
    () => null,
    (error: unknown) => error,
  );

describe.if(ConformanceEnv.has("postgres stranded", "postgres"))("a Postgres connection dropped without a word", () => {
  const { restMs } = PostgresLine;
  const { checkMs } = PostgresPool;
  let direct: SqlDriver;
  let driver: SqlDriver;
  let proxy: TcpProxy;

  const insert = async (title: string) =>
    await driver.database.getConnection().prepare(`INSERT INTO "probe" ("title") VALUES (?)`).run(title);
  const read = async () => await driver.database.getConnection().prepare(`SELECT "title" FROM "probe"`).all();
  const fill = async () => await Promise.all(Array.from({ length: 10 }, read));

  beforeAll(async () => {
    direct = await ConformanceEnv.openSqlDriver("postgres");
    const { url } = direct.database.config as { url: string };
    const { hostname, port } = new URL(url);
    proxy = await TcpProxy.open({ host: hostname, port: Number(port || 5432) });
    driver = await direct.through(proxy.urlOf(url), { hangTimeoutMs });
    await direct.database
      .getConnection()
      .execute(`CREATE TABLE "probe" ("id" SERIAL PRIMARY KEY, "title" TEXT NOT NULL)`);
  }, 30_000);

  afterEach(() => {
    Object.assign(PostgresLine, { restMs });
    Object.assign(PostgresPool, { checkMs });
  });

  afterAll(async () => {
    await driver.close();
    await proxy.close();
    await direct.close();
  }, 30_000);

  test("is found before a write is sent on it when it had rested, and the write is stored once", async () => {
    await fill();
    PostgresLine.restMs = 100;
    PostgresPool.checkMs = 500;
    await Bun.sleep(150);
    proxy.strand();
    const from = performance.now();
    await Promise.all([insert("a"), insert("b"), ...Array.from({ length: 20 }, read)]);
    expect(performance.now() - from).toBeLessThan(2500);
    expect((await read()).map((row) => row.title).sort()).toEqual(["a", "b"]);
  }, 20_000);

  test("ends what it owes an answer for, while other connections and long statements go on", async () => {
    await fill();
    proxy.strand();
    const from = performance.now();
    const lost = [failureOf(read()), failureOf(insert("lost")), failureOf(driver.database.transaction(read))];
    const opened = Array.from({ length: 8 }, async () => failureOf(read()));
    const [reading, writing, transaction] = await Promise.all(lost);
    expect(performance.now() - from).toBeWithin(hangTimeoutMs / 3, hangTimeoutMs * 2);
    expect(DatabaseUnavailableError.is(reading, "databaseUnreachable")).toBe(true);
    expect(DatabaseUnavailableError.is(writing, "databaseUnanswered")).toBe(true);
    expect(DatabaseUnavailableError.is(transaction, "databaseUnreachable")).toBe(true);
    await Promise.all(opened);
    const long = driver.database.getConnection().prepare(`SELECT pg_sleep(5)`).all();
    const idling = driver.database.transaction(async () => {
      await Bun.sleep(5000);
      return await read();
    });
    const answered = await Promise.all([failureOf(long), failureOf(idling), failureOf(fill())]);
    expect(answered).toEqual([null, null, null]);
  }, 30_000);
});
