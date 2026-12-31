import { describe, expect, test } from "bun:test";
import { AkanError } from "akanjs/base";
import { DatabaseUnavailableError } from "../databaseUnavailableError";
import { DatabaseAddress } from "./databaseAddress";
import { PostgresInsightSession } from "./sql/PostgresInsightSession";

const refusedBy = async (work: () => unknown) => {
  try {
    await work();
  } catch (error) {
    return error;
  }
  return null;
};

describe("the address a database is set by", () => {
  test.each([
    ["redis://127.0.0.1:6379", false],
    ["rediss://shop:a%2Fb%40c@redis.internal:6379/0", false],
    ["postgres://shop:a@b@db.internal/shop?max=20", false],
    ["postgres://shop:a@db1.internal,db2.internal/shop", false],
    ["/run/redis/redis.sock", false],
    ["postgres://shop:12/zorilla@db.internal/shop", true],
    ["postgres://shop:12#zorilla@db.internal/shop", true],
    ["redis://:quagga@okapi/zorilla@redis.internal", true],
    ["postgres://shop:quagga@okapi,zorilla@db.internal/shop", true],
    ["postgres://shop:quagga@okapi@db1.internal,db2.internal/shop", true],
    ["shop:47119/zorilla@redis.internal:6379", true],
  ])("%s may be cut: %p", (address, mayBeCut) => {
    expect(new DatabaseAddress("REDIS_URI", address).mayBeCut).toBe(mayBeCut);
  });

  const away = new DatabaseUnavailableError("databaseUnreachable", "Redis cannot be reached at okapi:6379", {
    cause: "getaddrinfo ENOTFOUND okapi",
  });
  const cut = new DatabaseAddress("REDIS_URI", "redis://:quagga@okapi/zorilla@redis.internal");

  test("is told as it was read where it is whole", async () => {
    const whole = new DatabaseAddress("REDIS_URI", "redis://okapi:6379");

    expect(await refusedBy(async () => await whole.reach(() => Promise.reject(away)))).toBe(away);
  });

  test("is not told where it may be cut, and may be up by the next start", async () => {
    const refusal = await refusedBy(async () => await cut.reach(() => Promise.reject(away)));

    expect(DatabaseUnavailableError.is(refusal, "databaseUnreachable")).toBe(true);
    expect(Bun.inspect(refusal)).not.toContain("okapi");
    expect((refusal as Error).message).toStartWith("The host that REDIS_URI is read to name cannot be reached. Signs");
  });

  test("hides no other error", async () => {
    const other = new TypeError("undefined is not an object");

    expect(await refusedBy(async () => await cut.reach(() => Promise.reject(other)))).toBe(other);
  });

  test("of an insight role is refused the same way", async () => {
    const url = "postgres://insight:quagga/zorilla@127.0.0.1:1/shop";
    const refusal = await refusedBy(() => PostgresInsightSession.open({ url, schema: "public", options: {} }));

    expect(AkanError.is(refusal, "invalidConfig")).toBe(true);
    expect((refusal as Error).message).toStartWith("POSTGRES_INSIGHT_URL cannot be read as an address.");
    expect(Bun.inspect(refusal)).not.toMatch(/quagga|zorilla/);
  });
});
