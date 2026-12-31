import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { ConformanceEnv, type SqlDriver } from "../../../../test/conformance";
import { TcpProxy } from "../../../../test/tcpProxy";
import { PostgresWaves } from "./postgresWaves";

describe.if(ConformanceEnv.has("postgres waves", "postgres"))("a thousand statements asked at once", () => {
  const count = 1_000;
  let direct: SqlDriver;
  let driver: SqlDriver;
  let proxy: TcpProxy;

  beforeAll(async () => {
    direct = await ConformanceEnv.openSqlDriver("postgres");
    const { url } = direct.database.config as { url: string };
    const { hostname, port } = new URL(url);
    proxy = await TcpProxy.open({ host: hostname, port: Number(port || 5432) });
    driver = await direct.through(proxy.urlOf(url));
    await driver.database.getConnection().execute(`CREATE TABLE "probe" ("n" INTEGER NOT NULL)`);
  });

  afterAll(async () => {
    await driver?.close();
    await proxy?.close();
    await direct?.close();
  });

  test("of one transaction cost a round trip a wave, not one each", async () => {
    let turns = 0;
    await driver.database.transaction(async () => {
      const insert = async (n: number) =>
        await driver.database.getConnection().prepare(`INSERT INTO "probe" ("n") VALUES ($1)`).run(n);
      await insert(0);
      const before = proxy.turns;
      await Promise.all(Array.from({ length: count }, async (_, idx) => insert(idx + 1)));
      turns = proxy.turns - before;
    });
    //? An answer of a wave may come in several pieces, and its statements may leave in two.
    expect(turns).toBeLessThan((3 * count) / PostgresWaves.size);
    const rows = await driver.database.getConnection().prepare(`SELECT "n" FROM "probe" ORDER BY ctid`).all();
    expect(rows).toEqual(Array.from({ length: count + 1 }, (_, n) => ({ n })));
  });
});
