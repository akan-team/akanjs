import { DatabaseUnavailableError } from "../../../databaseUnavailableError";

/** What an error of SQLite says about the disk its file is on, told as what the caller may do about it. */
export class SqliteFailure {
  static readonly #unwritable = /^SQLITE_(?:FULL|IOERR|READONLY)/;

  /** `error` as the refusal it stands for, or itself. */
  static of(error: unknown): unknown {
    const code = String((error as { code?: unknown } | null)?.code ?? "");
    if (!SqliteFailure.#unwritable.test(code)) return error;
    const text = error instanceof Error ? error.message : String(error);
    return new DatabaseUnavailableError("databaseUnwritable", `The database cannot save (${code}): ${text}`, {
      cause: error,
      seconds: 5,
    });
  }
}
