import { describe, expect, test } from "bun:test";
import { DatabaseUnavailableError } from "../../../databaseUnavailableError";
import { PostgresDatabase } from "../PostgresDatabase";
import { PostgresFailure } from "./postgresFailure";

const sentinel = "sentinel-7b1e44-value";
const logger = { info: () => undefined, warn: () => undefined, debug: () => undefined };
const check = "Check POSTGRES_URL, and that Postgres runs there and lets this server in";

describe("a start whose Postgres cannot be reached", () => {
  test("says where it looked and what to check, and no password", async () => {
    const url = `postgres://shop:${sentinel}@127.0.0.1:1/shop`;
    const database = Object.assign(new PostgresDatabase(), { config: { url, hangTimeoutMs: 0 }, logger });
    const refusal = (await database.onInit().catch((error: unknown) => error)) as Error;

    expect(DatabaseUnavailableError.is(refusal, "databaseUnreachable")).toBe(true);
    expect(refusal.message).toBe(
      `Postgres cannot be reached at 127.0.0.1:1. ${check}: connect ECONNREFUSED 127.0.0.1:1`,
    );
    expect(refusal.message).not.toContain(sentinel);
  });

  test("says why, also where the name has an address of each family", async () => {
    const url = "postgres://shop:shop@localhost:1/shop";
    const database = Object.assign(new PostgresDatabase(), { config: { url, hangTimeoutMs: 0 }, logger });
    const refusal = (await database.onInit().catch((error: unknown) => error)) as Error;

    expect(refusal.message).toMatch(/lets this server in: \S/);
    const refused = ["::1", "127.0.0.1"].map((host) => new Error(`connect ECONNREFUSED ${host}:1`));
    const both = Object.assign(new AggregateError(refused), { code: "ECONNREFUSED" });
    expect((PostgresFailure.atStart(both, "localhost:1") as Error).message).toEndWith(
      `${check}: connect ECONNREFUSED ::1:1, connect ECONNREFUSED 127.0.0.1:1`,
    );
    expect((PostgresFailure.of(both) as Error).message).toEndWith(
      "reached: connect ECONNREFUSED ::1:1, connect ECONNREFUSED 127.0.0.1:1",
    );
  });

  test("says the same of a login or a database Postgres does not know, and leaves other answers as they are", () => {
    const answers = {
      "28P01": "password authentication failed",
      "3D000": 'database "shop" does not exist',
      "08P01": "no such database: shop",
    };
    for (const [code, message] of Object.entries(answers))
      expect(PostgresFailure.atStart(Object.assign(new Error(message), { code }), "db:5432")).toMatchObject({
        code: "databaseUnreachable",
        message: `Postgres cannot be reached at db:5432. ${check}: ${message}`,
      });
    const syntax = Object.assign(new Error("syntax error"), { code: "42601" });
    expect(PostgresFailure.atStart(syntax, "db:5432")).toBe(syntax);
  });
});
