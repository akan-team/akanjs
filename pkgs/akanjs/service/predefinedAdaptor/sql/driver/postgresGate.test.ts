import { describe, expect, test } from "bun:test";
import { DatabaseUnavailableError } from "../../../databaseUnavailableError";
import { PostgresFailure } from "./postgresFailure";
import { PostgresGate } from "./postgresGate";

const failing = (code: string) => Object.assign(new Error(`connect ${code} 10.0.0.1:5432`), { code });

describe("PostgresGate", () => {
  test("stands open until a connection ends, then lets one statement find out for the others", async () => {
    const gate = new PostgresGate();
    expect(gate.enter()).toBeNull();
    gate.doubt();
    expect(gate.enter()).toBeNull();
    const waiting = [gate.enter(), gate.enter()];
    expect(waiting.every((entering) => entering instanceof Promise)).toBe(true);
    gate.reached();
    await Promise.all(waiting);
    expect(gate.enter()).toBeNull();
  });

  test("refuses at once while Postgres is away, and lets one statement try it every quarter of a second", async () => {
    const gate = new PostgresGate();
    gate.doubt();
    gate.enter();
    const waiting = Promise.resolve(gate.enter()).catch((error: unknown) => error);
    gate.missed(failing("ECONNREFUSED"));
    expect(DatabaseUnavailableError.is(await waiting, "databaseUnreachable")).toBe(true);
    expect(() => gate.enter()).toThrow(DatabaseUnavailableError);
    await Bun.sleep(260);
    expect(gate.enter()).toBeNull();
    expect(() => gate.enter()).toThrow(DatabaseUnavailableError);
    gate.reached();
    expect(gate.enter()).toBeNull();
  });

  test("stays open for a failure that is not about reaching it", () => {
    const gate = new PostgresGate();
    gate.doubt();
    gate.enter();
    gate.missed(failing("53300"));
    expect(gate.enter()).toBeNull();
  });
});

describe("PostgresFailure", () => {
  test("names what the caller may do, and leaves every other error as it is", () => {
    const codeOf = (code: string, mayHaveWritten = false) =>
      (PostgresFailure.of(failing(code), mayHaveWritten) as DatabaseUnavailableError).code;
    for (const code of ["ECONNREFUSED", "CONNECT_TIMEOUT", "57P03", "53300"])
      expect(codeOf(code, true)).toBe("databaseUnreachable");
    for (const code of ["CONNECTION_CLOSED", "ECONNRESET", "57P01"]) {
      expect(codeOf(code)).toBe("databaseUnreachable");
      expect(codeOf(code, true)).toBe("databaseUnanswered");
    }
    expect(codeOf("55P03")).toBe("databaseLocked");
    const unique = failing("23505");
    expect(PostgresFailure.of(unique, true)).toBe(unique);
  });

  test("tells what a unique index refused, and not the value its detail quotes", () => {
    const refused = (constraint: string) =>
      Object.assign(failing("23505"), {
        table_name: "user",
        constraint_name: constraint,
        detail: "Key (email)=(someone@example.com) already exists.",
      });
    expect(PostgresFailure.duplicateOf(refused("user_email_unique"))).toEqual({
      table: "user",
      index: "user_email_unique",
    });
    expect(PostgresFailure.duplicateOf(refused("user_pkey"))).toEqual({ table: "user", columns: ["id"] });
    expect(PostgresFailure.duplicateOf(failing("23502"))).toBeNull();
    expect(PostgresFailure.duplicateOf(null)).toBeNull();
  });
});
