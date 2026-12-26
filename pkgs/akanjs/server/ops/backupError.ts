import { AkanError } from "../../base/akanError";

export type BackupErrorCode =
  | "invalidConfig"
  | "unsupportedDatabaseMode"
  | "noSpace"
  | "databaseDamaged"
  | "notProven"
  | "targetFailed"
  | "targetRefused"
  | "runFailed";

export class BackupError extends AkanError<BackupErrorCode> {}
