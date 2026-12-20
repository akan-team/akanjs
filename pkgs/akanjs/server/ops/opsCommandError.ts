import { AkanError } from "akanjs/base";

export type OpsCommandErrorCode =
  | "manifestRequired"
  | "appRunning"
  | "notInMainJs"
  | "serverNotExported"
  | "noMigrations"
  | "plaintextRefused"
  | "noIdentity"
  | "noMigrateResult";

export class OpsCommandError extends AkanError<OpsCommandErrorCode> {}
