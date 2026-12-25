import { AkanError } from "../../base/akanError";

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
