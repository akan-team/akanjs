import { AkanError } from "akanjs/base";
import { errorMessageOf } from "../../../../common/errorMessageOf";
import { DatabaseUnavailableError } from "../../../databaseUnavailableError";
import { DocumentStoreError } from "../../../documentStoreError";
import type { DuplicateKey, LongValue } from "../types";

//* Ours, for a Postgres that answers nothing: no connection can be made, and those open are as good as cut.
const silent = "postgresSilent";
//* Ours, for one connection whose other end is gone without a word.
const lost = "postgresLost";
//* Ours, for a Postgres that answers and saves nothing.
const stalled = "postgresStalled";

/** What an error of the driver says about Postgres being away, told as what the caller may do about it. */
export class PostgresFailure {
  static readonly #noConnection = new Set([
    "ECONNREFUSED",
    "ENOTFOUND",
    "EAI_AGAIN",
    "EHOSTUNREACH",
    "ENETUNREACH",
    "CONNECT_TIMEOUT",
    "CONNECTION_ENDED",
    //* cannot_connect_now: the server is starting, stopping or recovering.
    "57P03",
    silent,
  ]);
  //* too_many_connections, for the server, the database or the role.
  static readonly #full = "53300";
  static readonly #cut = new Set([
    "CONNECTION_CLOSED",
    "CONNECTION_DESTROYED",
    "ECONNRESET",
    "EPIPE",
    "ETIMEDOUT",
    //* admin_shutdown, crash_shutdown, idle_in_transaction_session_timeout, idle_session_timeout.
    "57P01",
    "57P02",
    "25P03",
    "57P05",
    silent,
    lost,
    stalled,
  ]);
  //* disk_full, io_error, and read_only_sql_transaction, which a server answers that was demoted to a replica.
  static readonly #unwritable = new Set(["53100", "58030", "25006"]);
  //* lock_not_available: a `lock_timeout` the connection URL sets.
  static readonly #lockTimeout = "55P03";
  //* deadlock_detected.
  static readonly #deadlock = "40P01";
  //* With it serialization_failure: a transaction that reads one snapshot, and a row it would write changed since.
  static readonly #conflicts = new Set([PostgresFailure.#deadlock, "40001"]);
  //* query_canceled.
  static readonly #canceled = "57014";

  //* The class of invalid_password and invalid_authorization_specification, invalid_catalog_name, and
  //* protocol_violation, by which PgBouncer refuses a login.
  static readonly #keptOut = /^(28...|3D000|08P01)$/;

  //* unique_violation. Security: its `detail` quotes the value.
  static readonly #duplicate = "23505";

  //* program_limit_exceeded, which is told of other limits too: a row over a third of a page names its index as the
  //* constraint, and one over a whole page is refused as it is formed, before the index is known.
  static readonly #limit = "54000";
  static readonly #formed = "index_form_tuple";

  //* character_not_in_repertoire and untranslatable_character: a NUL bound as text, or written `\u0000` in jsonb.
  static readonly #unstorableText = new Set(["22021", "22P05"]);

  /** No connection could be made, so the next one asked for now would fail as well. */
  static isAway(error: unknown) {
    return PostgresFailure.#noConnection.has(PostgresFailure.#codeOf(error));
  }

  /** The connection that carried the statement is over, and with it any transaction open on it. */
  static isCut(error: unknown) {
    return PostgresFailure.#cut.has(PostgresFailure.#codeOf(error));
  }

  /** Two waited for each other and Postgres ended this one, so that the other goes on. */
  static isDeadlock(error: unknown) {
    const told = DatabaseUnavailableError.is(error, "databaseConflict") ? error.cause : error;
    return PostgresFailure.#codeOf(told) === PostgresFailure.#deadlock;
  }

  /** The pool threw the connection away. */
  static isDiscarded(error: unknown) {
    return PostgresFailure.#codeOf(error) === "CONNECTION_DESTROYED";
  }

  static silence(ms: number) {
    const text = `Postgres has answered nothing for ${ms / 1000} s, not even a login`;
    return new AkanError(silent, text, { statusCode: 503 });
  }

  static starvation(ms: number) {
    const text = `The pooler has had no connection to Postgres for anything asked in ${ms / 1000} s`;
    return new AkanError(silent, text, { statusCode: 503 });
  }

  static lost() {
    const text = "Postgres works on nothing for this connection, whose answer is still owed: the connection is lost";
    return new AkanError(lost, text, { statusCode: 503 });
  }

  static stall(seconds: number) {
    const text = `Postgres has saved nothing for ${Math.round(seconds)} s: its disk or its synchronous replica does not answer`;
    return new AkanError(stalled, text, { statusCode: 503 });
  }

  /** What a write is told while Postgres saves nothing: it was not sent. */
  static unwritable(cause: unknown) {
    const text = "The database saves nothing at the moment, so nothing was written";
    return new DatabaseUnavailableError("databaseUnwritable", text, { cause, seconds: 5 });
  }

  static isCanceled(error: unknown) {
    return PostgresFailure.#codeOf(error) === PostgresFailure.#canceled;
  }

  /** It came from Postgres, not from the way there. */
  static isAnswer(error: unknown) {
    return (error as { name?: unknown } | null)?.name === "PostgresError";
  }

  /** Postgres gives out no more connections. Those already open are served on. */
  static isFull(error: unknown) {
    return PostgresFailure.#codeOf(error) === PostgresFailure.#full;
  }

  /** `error` as the refusal it stands for, or itself. `mayHaveWritten`: it was sent, outside an open transaction. */
  static of(error: unknown, mayHaveWritten = false): unknown {
    const code = PostgresFailure.#codeOf(error);
    const text = errorMessageOf(error);
    if (code === PostgresFailure.#lockTimeout)
      return new DatabaseUnavailableError("databaseLocked", `The database is locked: ${text}`, { cause: error });
    if (PostgresFailure.#conflicts.has(code))
      return new DatabaseUnavailableError(
        "databaseConflict",
        `Another write crossed this one, and Postgres undid it with the whole transaction it ran in: ${text}. Nothing of that is stored: run the transaction again if its function did nothing but ask the database`,
        { cause: error },
      );
    if (PostgresFailure.#unstorableText.has(code))
      return new DocumentStoreError("unstorableValue", `Postgres takes no such text: ${text}`, { cause: error });
    if (PostgresFailure.#unwritable.has(code))
      return new DatabaseUnavailableError("databaseUnwritable", `The database cannot save: ${text}`, {
        cause: error,
        seconds: 5,
      });
    if (PostgresFailure.isCut(error) && mayHaveWritten)
      return new DatabaseUnavailableError(
        "databaseUnanswered",
        `The database's connection ended before it answered, so the write may or may not be stored: ${text}`,
        { cause: error },
      );
    if (PostgresFailure.isCut(error) || PostgresFailure.isAway(error) || PostgresFailure.isFull(error))
      return new DatabaseUnavailableError("databaseUnreachable", `The database cannot be reached: ${text}`, {
        cause: error,
      });
    return error;
  }

  /** `error` of the first connection, which a start waits for. */
  static atStart(error: unknown, address: string): unknown {
    const refusal = PostgresFailure.of(error);
    const isKeptOut = PostgresFailure.#keptOut.test(String(PostgresFailure.#codeOf(error)));
    if (!isKeptOut && !DatabaseUnavailableError.is(refusal, "databaseUnreachable")) return refusal;
    const text = `Postgres cannot be reached at ${address}. Check POSTGRES_URL, and that Postgres runs there and lets this server in: ${errorMessageOf(error)}`;
    return new DatabaseUnavailableError("databaseUnreachable", text, { cause: error });
  }

  /** What a unique index or the primary key refused, or `null` for any other error. */
  static duplicateOf(error: unknown): DuplicateKey | null {
    if (PostgresFailure.#codeOf(error) !== PostgresFailure.#duplicate) return null;
    const { table_name: table, constraint_name: index } = error as { table_name?: string; constraint_name?: string };
    //* The constraint a `PRIMARY KEY` column makes, however much of the table's name was cut.
    return index?.endsWith("_pkey") ? { table, columns: ["id"] } : { table, index };
  }

  /** What an index could not take for its length, or `null` for any other error. */
  static longValueOf(error: unknown): LongValue | null {
    if (PostgresFailure.#codeOf(error) !== PostgresFailure.#limit) return null;
    const { table_name, constraint_name, routine } = error as Partial<Record<string, string>>;
    if (constraint_name) return { table: table_name, index: constraint_name };
    return routine?.startsWith(PostgresFailure.#formed) ? {} : null;
  }

  static #codeOf(error: unknown) {
    return String((error as { code?: unknown } | null)?.code ?? "");
  }
}
