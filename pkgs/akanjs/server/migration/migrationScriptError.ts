import { AkanError } from "akanjs/base";

export type MigrationScriptErrorCode =
  | "invalidParamName"
  | "duplicateParam"
  | "serverNotBooted"
  | "noSqlDialect"
  | "invalidBatchSize"
  | "baseColumn"
  | "notDocField"
  | "rowNotFound"
  | "finalDelete"
  | "readOnly";

export class MigrationScriptError extends AkanError<MigrationScriptErrorCode> {}
