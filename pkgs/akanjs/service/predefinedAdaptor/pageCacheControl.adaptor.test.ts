import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../test/conformance";
import { PageCacheControl } from "./pageCacheControl.adaptor";
import type { PageCacheDrop, WebsocketAdaptor } from "./websocket.adaptor";

const kinds: SqlDriverKind[] = [
  "sqlite",
  ...(ConformanceEnv.has("page-drop", "postgres") ? ["postgres" as const] : []),
];

describe.each(kinds)("PageCacheControl beside a write to %s", (kind) => {
  let driver: SqlDriver;
  let sent: PageCacheDrop[] = [];
  let answer: () => Promise<boolean> = async () => true;
  const errors: string[] = [];

  const controlOf = (websocket: Partial<WebsocketAdaptor>) =>
    Object.assign(new PageCacheControl(), {
      database: driver.database,
      websocket,
      logger: { debug: () => undefined, error: (message: string) => errors.push(message) },
    });
  const pages = () =>
    controlOf({
      publishPageDrop: async (drop) => {
        sent.push(drop);
        return await answer();
      },
    });

  beforeAll(async () => {
    driver = await ConformanceEnv.openSqlDriver(kind);
  });
  afterAll(async () => {
    await driver.close();
  });
  beforeEach(() => {
    sent = [];
    errors.length = 0;
    answer = async () => true;
  });

  test("drops at once outside a transaction, and answers whether every server heard", async () => {
    expect(await pages().invalidate({ tags: ["blog"] })).toBe(true);
    expect(sent).toEqual([{ tags: ["blog"], paths: [] }]);
    answer = async () => false;
    expect(await pages().invalidate({ paths: ["/about"] })).toBe(false);
  });

  test("waits for the commit inside a transaction", async () => {
    await driver.database.transaction(async () => {
      expect(await pages().invalidate({ tags: ["blog"] })).toBe(true);
      expect(sent).toEqual([]);
    });
    expect(sent).toEqual([{ tags: ["blog"], paths: [] }]);
  });

  test("drops nothing for a write that is rolled back", async () => {
    const rolledBack = driver.database.transaction(async () => {
      await pages().invalidate({ tags: ["blog"] });
      throw new Error("no write after all");
    });
    await expect(rolledBack).rejects.toThrow("no write after all");
    expect(sent).toEqual([]);
  });

  test("drops nothing when nothing is named, which must not mean every page", async () => {
    expect(await pages().invalidate({})).toBe(true);
    expect(await pages().invalidate({ tags: [], paths: [] })).toBe(true);
    expect(sent).toEqual([]);
  });

  test("never fails the write it follows", async () => {
    answer = async () => {
      throw new Error("channel closed");
    };
    await driver.database.transaction(async () => {
      await pages().invalidate({ tags: ["blog"] });
    });
    expect(errors).toEqual([expect.stringContaining("channel closed")]);
    expect(await controlOf({}).invalidate({ tags: ["blog"] })).toBe(false);
  });
});
