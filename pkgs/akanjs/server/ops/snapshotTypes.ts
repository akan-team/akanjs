import type { DatabaseMode } from "../../base/baseEnv";

export type SnapshotFileRole = "main" | "solid";

export interface PackedFile {
  name: string;
  sizeBytes: number;
  sha256: string;
  encoding: "gzip";
  uploadBytes: number;
  uploadSha256: string;
}

export interface SnapshotFile extends PackedFile {
  role: SnapshotFileRole;
}

/** The list of the uploaded files, a JSON line each, sealed like the database beside it. The files are not in it. */
export interface SnapshotUploads extends PackedFile {
  count: number;
  totalBytes: number;
  /** Files and folders the server was not allowed to read, so the list has no hash of them. */
  unreadable?: number;
}

export interface SnapshotEncryption {
  format: "age";
  recipients: string[];
}

export interface SnapshotManifest {
  format: "akan-snapshot/v1";
  id: string;
  appName: string;
  environment: string;
  akanVersion: string | null;
  buildId: string | null;
  databaseMode: DatabaseMode;
  createdAt: string;
  files: SnapshotFile[];
  //? Not a role in `files`: a server before 4.0.1 refuses a snapshot with a role it does not know.
  uploads?: SnapshotUploads;
  integrity: "ok" | string[];
  encryption: SnapshotEncryption | null;
}

export interface SnapshotSources {
  main: string;
  solid: string | null;
}

export interface SnapshotUploadUrls {
  main: string;
  solid?: string;
  manifest: string;
}

export interface SnapshotJobState {
  id: string;
  status: "running" | "uploading" | "done" | "failed";
  startedAt: string;
  finishedAt?: string;
  manifest?: SnapshotManifest;
  error?: string;
}
