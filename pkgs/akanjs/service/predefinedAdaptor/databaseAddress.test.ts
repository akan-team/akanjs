import { describe, expect, test } from "bun:test";
import { AkanError } from "akanjs/base";
import { Redis } from "ioredis";
import postgres from "postgres";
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
    ["redis://[::1]:6379", false],
    ["postgres://shop:a,b@db1.internal:5432,db2.internal:5432/shop?max=20", false],
    ["/run/redis/redis.sock", false],
    ["postgres://shop:a@db1.internal,db2.internal/shop", true],
    ["postgres://shop:a@b@db.internal/shop", true],
    ["/run/redis/redis.sock?password=quagga@okapi", true],
    ["127.0.0.1:6379", true],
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

  test("hides no other refusal, and tells no error of a driver", async () => {
    const other = new AkanError("invalidConfig", "POSTGRES_HANG_TIMEOUT is no number");
    const drivers = new RangeError("Port should be >= 0 and < 65536. Received 471190.");

    expect(await refusedBy(async () => await cut.reach(() => Promise.reject(other)))).toBe(other);
    expect(Bun.inspect(await refusedBy(async () => await cut.reach(() => Promise.reject(drivers))))).not.toContain(
      "4711",
    );
  });

  const signs = ["@", ",", "/", "?", "#", "%", ":", "[", "]", "\\", " ", "&", ""];
  const passwords = signs.flatMap((sign) => signs.map((next) => `quagga${sign}47119${next}zorilla`));
  const redisOf = (url: string) => {
    const { path, host, port } = new Redis(url, { lazyConnect: true }).options;
    return path ?? `${host}:${port}`;
  };
  const postgresOf = (url: string) => {
    const { host, port } = postgres(url).options;
    return `${host}:${port}`;
  };
  test.each<[string, (url: string) => string, (password: string) => string]>([
    ["Redis", redisOf, (password) => `redis://:${password}@127.0.0.1:6379`],
    ["Redis with a user", redisOf, (password) => `rediss://shop:${password}@127.0.0.1:6379/0`],
    ["Redis with no scheme", redisOf, (password) => `shop:${password}@127.0.0.1:6379`],
    ["a socket", redisOf, (password) => `/run/redis.sock?password=${password}`],
    ["Postgres", postgresOf, (password) => `postgres://shop:${password}@127.0.0.1:5432/shop`],
    ["Postgres on two hosts", postgresOf, (password) => `postgres://shop:${password}@127.0.0.1:1,127.0.0.1:2/shop`],
    ["Postgres on two hosts with no ports", postgresOf, (password) => `postgres://shop:${password}@db1,db2/shop`],
    ["Postgres with no scheme", postgresOf, (password) => `shop:${password}@127.0.0.1:5432/shop`],
    ["Postgres on a socket", postgresOf, (password) => `postgres://shop:${password}@/shop?host=/run/postgresql`],
  ])("of %s is told with no four letters of any password", async (_, read, addressOf) => {
    const told: string[] = [];
    for (const password of passwords)
      for (const written of [password, encodeURIComponent(password)]) {
        const address = new DatabaseAddress("REDIS_URI", addressOf(written));
        const refusal = await refusedBy(async () => {
          const text = address.read(() => read(addressOf(written)));
          await address.reach(() => Promise.reject(new DatabaseUnavailableError("databaseUnreachable", text)));
        });
        const letters = Array.from({ length: password.length - 3 }, (_, at) => password.slice(at, at + 4));
        const text = (refusal as Error).message;
        if (letters.some((four) => text.includes(four))) told.push(`${written}: ${text}`);
      }
    expect(told).toEqual([]);
  });

  test("is told where every sign of the password is written percent-encoded", () => {
    const addresses = passwords.map(
      (password) => `postgres://shop:${encodeURIComponent(password)}@db.internal:5432/shop`,
    );

    expect(addresses.filter((address) => new DatabaseAddress("POSTGRES_URL", address).mayBeCut)).toEqual([]);
  });

  test("of an insight role is refused the same way", async () => {
    const url = "postgres://insight:quagga/zorilla@127.0.0.1:1/shop";
    const refusal = await refusedBy(() => PostgresInsightSession.open({ url, schema: "public", options: {} }));

    expect(AkanError.is(refusal, "invalidConfig")).toBe(true);
    expect((refusal as Error).message).toStartWith("POSTGRES_INSIGHT_URL cannot be read as an address.");
    expect(Bun.inspect(refusal)).not.toMatch(/quagga|zorilla/);
  });

  test("of an insight role is not told by what the driver made of it", async () => {
    const url = "postgres://localhost:47474/zorilla@127.0.0.1:1/shop";
    const options = { connect_timeout: 2 };
    const refusal = await refusedBy(() => PostgresInsightSession.open({ url, schema: "public", options }));

    expect(DatabaseUnavailableError.is(refusal, "databaseUnreachable")).toBe(true);
    expect((refusal as Error).message).toContain("POSTGRES_INSIGHT_URL");
    expect(Bun.inspect(refusal)).not.toMatch(/47474|zorilla/);
  });
});
