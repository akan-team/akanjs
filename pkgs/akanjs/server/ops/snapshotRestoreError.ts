import { AkanError } from "akanjs/base";

export type SnapshotRestoreErrorCode =
  | "invalidManifest"
  | "plaintextManifest"
  | "noRestoreTarget"
  | "encryptedFile"
  | "fileMissing"
  | "checksumMismatch"
  | "integrityFailed"
  | "newerRelease";

export class SnapshotRestoreError extends AkanError<SnapshotRestoreErrorCode> {}
