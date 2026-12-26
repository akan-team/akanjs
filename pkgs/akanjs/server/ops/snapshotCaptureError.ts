import { AkanError } from "../../base/akanError";

export type SnapshotCaptureErrorCode =
  | "invalidId"
  | "unsupportedDatabaseMode"
  | "alreadyExists"
  | "databaseMissing"
  | "captureFailed"
  | "noRoom"
  | "noUploadUrl"
  | "uploadFailed";

export class SnapshotCaptureError extends AkanError<SnapshotCaptureErrorCode> {}
