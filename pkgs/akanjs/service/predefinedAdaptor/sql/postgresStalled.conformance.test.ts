import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import postgres, { type Sql } from "postgres";
import { ConformanceEnv, type SqlDriver } from "../../../test/conformance";
import { DatabaseUnavailableError } from "../../databaseUnavailableError";

const hangTimeoutMs = 1500;

const codeOf = async (work: Promise<unknown>) =>
  await work.then(
    () => "ok",
    (error: unknown) => (DatabaseUnavailableError.is(error) ? error.code : String(error)),
  );

describe.if(ConformanceEnv.has("postgres stalled", "postgres"))("a Postgres that answers and saves nothing", () => {
  let driver: SqlDriver;
  let admin: Sql;

  //? A synchronous replica that is not there holds each COMMIT as a disk that hangs does, and can be taken away again.
  const save = async (saves: boolean) => {
    await admin.unsafe(`ALTER SYSTEM SET synchronous_standby_names = '${saves ? "" : "nobody"}'`);
    await admin.unsafe(`SELECT pg_reload_conf()`);
    await Bun.sleep(200);
  };
  const connection = () => driver.database.getConnection();
  const insert = async (title: string) =>
    await connection().prepare(`INSERT INTO "probe" ("title") VALUES (?)`).run(title);
  const read = async () => await connection().prepare(`SELECT "title" FROM "probe"`).all();

  beforeAll(async () => {
    admin = postgres(ConformanceEnv.url("postgres") as string, { max: 1, onnotice: () => undefined });
    const direct = await ConformanceEnv.openSqlDriver("postgres");
    const url = new URL((direct.database.config as { url: string }).url);
    //? The replica is the whole server's. `infra/test/postgres-init.sql` has every other session's commits wait for none.
    url.searchParams.set("synchronous_commit", "on");
    const through = await direct.through(url.toString(), { hangTimeoutMs });
    const { close } = through;
    driver = { ...through, close: async () => void (await Promise.all([close(), direct.close()])) };
    await connection().execute(`CREATE TABLE "probe" ("id" SERIAL PRIMARY KEY, "title" TEXT NOT NULL)`);
  }, 30_000);
  afterEach(async () => await save(true));
  afterAll(async () => {
    await driver.close();
    await admin.end();
  }, 30_000);

  test("refuses writes after a while, those that wait and the next at once, reads on, and writes again by itself", async () => {
    await save(false);
    const from = performance.now();
    const writes = Array.from({ length: 30 }, async (_, n) =>
      codeOf(n % 2 ? insert("stuck") : driver.database.transaction(async () => await insert("stuck"))),
    );
    const outcomes = new Set(await Promise.all(writes));
    expect(performance.now() - from).toBeWithin(hangTimeoutMs * 0.8, hangTimeoutMs * 3);
    expect([...outcomes].sort()).toEqual(expect.arrayContaining(["databaseUnanswered", "databaseUnwritable"]));
    expect(outcomes.has("ok")).toBe(false);
    const askedAt = performance.now();
    expect(await codeOf(insert("refused"))).toBe("databaseUnwritable");
    expect(await Promise.all(Array.from({ length: 20 }, async () => codeOf(read())))).not.toContain(
      "databaseUnwritable",
    );
    expect(await codeOf(read())).toBe("ok");
    expect(performance.now() - askedAt).toBeLessThan(1000);
    await save(true);
    const backAt = performance.now();
    while ((await codeOf(insert("saved"))) !== "ok") await Bun.sleep(20);
    expect(performance.now() - backAt).toBeLessThan(3000);
    const titles = (await read()).map(({ title }) => title);
    expect(titles).toContain("saved");
    expect(titles).not.toContain("refused");
  }, 30_000);
});
