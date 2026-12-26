import { AkanError } from "../../base/akanError";

export type OpsCommandErrorCode =
  | "manifestRequired"
  | "appRunning"
  | "unsupportedDatabaseMode"
  | "notInMainJs"
  | "serverNotExported"
  | "noMigrations"
  | "plaintextRefused"
  | "noIdentity"
  | "noMigrateResult";

export class OpsCommandError extends AkanError<OpsCommandErrorCode> {}
