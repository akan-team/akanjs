import { AkanError } from "akanjs/base";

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
