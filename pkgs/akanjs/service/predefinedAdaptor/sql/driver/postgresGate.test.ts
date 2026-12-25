import { describe, expect, test } from "bun:test";
import { until } from "../../../../test/until";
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

  /** A gate that knows Postgres is away, a quarter of a second after that was found out. */
  const awayGate = async () => {
    const gate = new PostgresGate();
    gate.doubt();
    gate.enter();
    gate.missed(failing("ECONNREFUSED"));
    await Bun.sleep(260);
    return gate;
  };
  const refusalOf = async (entering: () => Promise<void> | null) => {
    const since = performance.now();
    const error = await (async () => await entering())().then(
      () => null,
      (thrown: unknown) => thrown,
    );
    return { refused: DatabaseUnavailableError.is(error, "databaseUnreachable"), ms: performance.now() - since };
  };

  test("refuses at once while Postgres is away, and lets one statement try it every quarter of a second", async () => {
    const gate = new PostgresGate();
    gate.doubt();
    gate.enter();
    const waiting = refusalOf(() => gate.enter());
    gate.missed(failing("ECONNREFUSED"));
    expect((await waiting).refused).toBe(true);
    expect(() => gate.enter()).toThrow(DatabaseUnavailableError);
    await Bun.sleep(260);
    expect(gate.enter()).toBeNull();
  });

  test("lets those who come during a try hear how it ends", async () => {
    const back = await awayGate();
    expect(back.enter()).toBeNull();
    const beside = [back.enter(), back.enter()];
    back.reached();
    await Promise.all(beside);
    expect(back.enter()).toBeNull();

    const away = await awayGate();
    expect(away.enter()).toBeNull();
    const hearing = refusalOf(() => away.enter());
    await Bun.sleep(20);
    away.missed(failing("ECONNREFUSED"));
    const heard = await hearing;
    expect(heard.refused).toBe(true);
    expect(heard.ms).toBeLessThan(150);
    expect(() => away.enter()).toThrow(DatabaseUnavailableError);
  });

  test("keeps nobody for a try that hangs past its first quarter of a second", async () => {
    const gate = await awayGate();
    const triedAt = performance.now();
    expect(gate.enter()).toBeNull();
    const first = refusalOf(() => gate.enter());
    await Bun.sleep(150);
    const second = refusalOf(() => gate.enter());
    const [early, late] = await Promise.all([first, second]);
    expect(early).toMatchObject({ refused: true });
    expect(early.ms).toBeWithin(200, 1000);
    expect(late.refused).toBe(true);
    expect(late.ms).toBeLessThan(early.ms - 100);
    await until(() => performance.now() - triedAt > 260);
    expect(() => gate.enter()).toThrow(DatabaseUnavailableError);
    gate.reached();
    expect(gate.enter()).toBeNull();
  });

  test("counts one wait over all the tries it goes through", async () => {
    const gate = await awayGate();
    gate.enter();
    const hearing = [refusalOf(() => gate.enter()), refusalOf(() => gate.enter())];
    await Bun.sleep(200);
    //? A try thrown away tells nothing, so one of those who wait makes the next.
    gate.release();
    expect((await hearing[0])?.refused).toBe(false);
    const newcomer = refusalOf(() => gate.enter());
    expect((await hearing[1])?.refused).toBe(true);
    expect(Bun.peek.status(newcomer)).toBe("pending");
    expect((await newcomer).refused).toBe(true);
  });

  test("ends the wait of a caller nobody waits for", async () => {
    const gate = await awayGate();
    gate.enter();
    const left = new AbortController();
    const [leaving, staying] = [refusalOf(() => gate.enter(() => left.signal)), refusalOf(() => gate.enter())];
    await Bun.sleep(20);
    left.abort();
    expect((await leaving).refused).toBe(true);
    expect(Bun.peek.status(staying)).toBe("pending");
    expect(() => gate.enter(() => left.signal)).toThrow(DatabaseUnavailableError);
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
