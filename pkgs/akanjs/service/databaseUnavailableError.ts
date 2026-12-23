import { AkanError } from "akanjs/base";

export type DatabaseUnavailableErrorCode = "databaseLocked";

export interface DatabaseUnavailableOptions {
  cause?: unknown;
  /** What `Retry-After` tells the caller. */
  seconds?: number;
}

/** The database cannot take the statement now and may in a moment: a 503, whatever was asked. */
export class DatabaseUnavailableError extends AkanError<DatabaseUnavailableErrorCode, { seconds: number }> {
  constructor(code: DatabaseUnavailableErrorCode, message: string, options: DatabaseUnavailableOptions = {}) {
    super(code, message, { statusCode: 503, cause: options.cause, data: { seconds: options.seconds ?? 1 } });
  }
}
