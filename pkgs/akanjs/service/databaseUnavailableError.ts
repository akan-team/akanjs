import { AkanError } from "akanjs/base";

export type DatabaseUnavailableErrorCode =
  | "databaseLocked"
  | "databaseConflict"
  | "databaseUnreachable"
  | "databaseUnanswered"
  | "databaseUnwritable";

export interface DatabaseUnavailableOptions {
  cause?: unknown;
  /** What `Retry-After` tells the caller. */
  seconds?: number;
}

/**
 * The database cannot take the statement now and may in a moment: a 503, whatever was asked. Nothing was written, save
 * for `databaseUnanswered`: the connection ended after a write was sent, which may be stored, so it names no wait.
 * `databaseConflict`: another write crossed this one on Postgres, which undid the whole transaction. Its function may be
 * run again if it did nothing but ask the database.
 * `databaseUnwritable` is a disk that is full or saves nothing: reads go on, and writes do once it is seen to.
 */
export class DatabaseUnavailableError extends AkanError<DatabaseUnavailableErrorCode, { seconds?: number }> {
  constructor(code: DatabaseUnavailableErrorCode, message: string, options: DatabaseUnavailableOptions = {}) {
    const seconds = options.seconds ?? (code === "databaseUnanswered" ? undefined : 1);
    super(code, message, { statusCode: 503, cause: options.cause, data: seconds === undefined ? {} : { seconds } });
  }
}
