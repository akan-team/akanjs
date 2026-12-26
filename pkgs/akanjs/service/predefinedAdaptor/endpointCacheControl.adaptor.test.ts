import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../test/conformance";
import type { CacheAdaptor } from "./cache.adaptor";
import { EndpointCacheControl } from "./endpointCacheControl.adaptor";

const kinds: SqlDriverKind[] = [
  "sqlite",
  ...(ConformanceEnv.has("endpoint-drop", "postgres") ? ["postgres" as const] : []),
];

describe.each(kinds)("EndpointCacheControl beside a write to %s", (kind) => {
  let driver: SqlDriver;
  let dropped: string[] = [];
  let isCacheDown = false;

  const answers = () =>
    Object.assign(new EndpointCacheControl(), {
      database: driver.database,
      cache: {
        set: async (_topic, endpoint) => {
          if (isCacheDown) throw new Error("cache down");
          dropped.push(endpoint);
        },
      } satisfies Partial<CacheAdaptor>,
    });

  beforeAll(async () => {
    driver = await ConformanceEnv.openSqlDriver(kind);
  });
  afterAll(async () => {
    await driver.close();
  });
  beforeEach(() => {
    dropped = [];
    isCacheDown = false;
  });

  test("drops at once outside a transaction, and answers whether the cache did", async () => {
    expect(await answers().invalidate("latestArticles")).toBe(true);
    expect(dropped).toEqual(["latestArticles"]);
    isCacheDown = true;
    expect(await answers().invalidate("latestArticles")).toBe(false);
  });

  test("waits for the commit inside a transaction", async () => {
    await driver.database.transaction(async () => {
      expect(await answers().invalidate("latestArticles")).toBe(true);
      expect(dropped).toEqual([]);
    });
    expect(dropped).toEqual(["latestArticles"]);
  });

  test("drops nothing for a write that is rolled back", async () => {
    const rolledBack = driver.database.transaction(async () => {
      await answers().invalidate("latestArticles");
      throw new Error("no write after all");
    });
    await expect(rolledBack).rejects.toThrow("no write after all");
    expect(dropped).toEqual([]);
  });

  test("never fails the write it follows", async () => {
    isCacheDown = true;
    await driver.database.transaction(async () => {
      await answers().invalidate("latestArticles");
    });
    expect(dropped).toEqual([]);
  });
});
