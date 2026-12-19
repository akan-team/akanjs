import { AkanError } from "akanjs/base";

export type AgeEncryptionErrorCode =
  | "notAgeFile"
  | "malformedHeader"
  | "headerMacMismatch"
  | "noMatchingIdentity"
  | "malformedPayload"
  | "invalidKey";

export class AgeEncryptionError extends AkanError<AgeEncryptionErrorCode> {}
