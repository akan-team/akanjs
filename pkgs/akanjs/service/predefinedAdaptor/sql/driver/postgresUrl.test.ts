import { describe, expect, test } from "bun:test";
import postgres from "postgres";
import { PostgresUrl } from "./postgresUrl";

const url = (query: string) => `postgres://app:secret@127.0.0.1:1/app${query}`;

describe("PostgresUrl.poolSizeOf", () => {
  test("reads the pool size a URL names, wherever it sits in the query", () => {
    expect(PostgresUrl.poolSizeOf(url("?max=20"))).toEqual({ max: 20 });
    expect(PostgresUrl.poolSizeOf(url("?ssl=require&max=5&prepare=false"))).toEqual({ max: 5 });
  });

  test("leaves the driver default when the URL names none, or one it cannot use", () => {
    expect(PostgresUrl.poolSizeOf(url(""))).toEqual({});
    expect(PostgresUrl.poolSizeOf(url("?max=0"))).toEqual({});
    expect(PostgresUrl.poolSizeOf(url("?max=many"))).toEqual({});
    expect(PostgresUrl.poolSizeOf(url("?max_lifetime=60"))).toEqual({});
  });

  test("gives the driver a pool of that many connections, where the URL alone gives it one", async () => {
    const named = url("?max=20");
    const alone = postgres(named);
    const sized = postgres(named, PostgresUrl.poolSizeOf(named));
    expect([...Array(alone.options.max)]).toHaveLength(1);
    expect(sized.options.max).toBe(20);
    await Promise.all([alone.end(), sized.end()]);
  });
});
