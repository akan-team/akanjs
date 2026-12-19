import { describe, expect, test } from "bun:test";
import postgres from "postgres";
import { PostgresAkanClient } from "./postgres";

const url = (query: string) => `postgres://app:secret@127.0.0.1:1/app${query}`;

describe("PostgresAkanClient.poolSizeOf", () => {
  test("reads the pool size a URL names, wherever it sits in the query", () => {
    expect(PostgresAkanClient.poolSizeOf(url("?max=20"))).toEqual({ max: 20 });
    expect(PostgresAkanClient.poolSizeOf(url("?ssl=require&max=5&prepare=false"))).toEqual({ max: 5 });
  });

  test("leaves the driver default when the URL names none, or one it cannot use", () => {
    expect(PostgresAkanClient.poolSizeOf(url(""))).toEqual({});
    expect(PostgresAkanClient.poolSizeOf(url("?max=0"))).toEqual({});
    expect(PostgresAkanClient.poolSizeOf(url("?max=many"))).toEqual({});
    expect(PostgresAkanClient.poolSizeOf(url("?max_lifetime=60"))).toEqual({});
  });

  test("gives the driver a pool of that many connections, where the URL alone gives it one", async () => {
    const named = url("?max=20");
    const alone = postgres(named);
    const sized = postgres(named, PostgresAkanClient.poolSizeOf(named));
    expect([...Array(alone.options.max)]).toHaveLength(1);
    expect(sized.options.max).toBe(20);
    await Promise.all([alone.end(), sized.end()]);
  });
});
