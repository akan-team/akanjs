import { AkanError } from "akanjs/base";

export type SnapshotRestoreErrorCode =
  | "invalidManifest"
  | "plaintextManifest"
  | "noRestoreTarget"
  | "encryptedFile"
  | "fileMissing"
  | "checksumMismatch"
  | "integrityFailed"
  | "wrongKey"
  | "noRoom"
  | "newerRelease";

export class SnapshotRestoreError extends AkanError<SnapshotRestoreErrorCode> {}
