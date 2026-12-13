import { AkanError } from "./akanError";

export type ConfigValueErrorCode =
  | "invalidUrl"
  | "missingPublicEnv"
  | "invalidDatabaseMode"
  | "noDatabaseMode"
  | "databaseModeNotBuilt"
  | "databaseModeUnset";

export class ConfigValueError extends AkanError<ConfigValueErrorCode> {}
