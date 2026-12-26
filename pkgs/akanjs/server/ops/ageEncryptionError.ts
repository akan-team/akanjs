import { AkanError } from "../../base/akanError";

export type AgeEncryptionErrorCode =
  | "notAgeFile"
  | "malformedHeader"
  | "headerMacMismatch"
  | "noMatchingIdentity"
  | "malformedPayload"
  | "invalidKey";

export class AgeEncryptionError extends AkanError<AgeEncryptionErrorCode> {}
