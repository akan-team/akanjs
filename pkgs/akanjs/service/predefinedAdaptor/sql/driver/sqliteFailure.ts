import { DatabaseUnavailableError } from "../../../databaseUnavailableError";
import type { DuplicateKey } from "../types";

/** What an error of SQLite says about the disk its file is on, told as what the caller may do about it. */
export class SqliteFailure {
  static readonly #unwritable = /^SQLITE_(?:FULL|IOERR|READONLY)/;
  static readonly #duplicate = /^SQLITE_CONSTRAINT_(?:UNIQUE|PRIMARYKEY)$/;
  //* An index over an expression is told by its name, one over columns by them: `index 'n'`, or `t.a, t.b`.
  static readonly #indexName = /index '(.+)'$/;
  static readonly #columns = /: (.+)$/;

  /** What a unique index or the primary key refused, or `null` for any other error. */
  static duplicateOf(error: unknown): DuplicateKey | null {
    const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
    if (!SqliteFailure.#duplicate.test(String(code))) return null;
    const index = SqliteFailure.#indexName.exec(String(message))?.[1];
    if (index) return { index };
    const columns = SqliteFailure.#columns.exec(String(message))?.[1]?.split(", ") ?? [];
    return {
      table: columns[0]?.split(".")[0],
      columns: columns.map((column) => column.slice(column.indexOf(".") + 1)),
    };
  }

  static isFull(error: unknown): boolean {
    const { code, cause } = (error ?? {}) as { code?: unknown; cause?: unknown };
    return code === "SQLITE_FULL" || (!!cause && SqliteFailure.isFull(cause));
  }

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
