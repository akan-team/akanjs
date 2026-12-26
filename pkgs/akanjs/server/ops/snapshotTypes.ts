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

/** `uploads.json`: the list of the uploaded files, a JSON line each, sealed like the database. The files are not in it. */
export interface SnapshotUploads extends PackedFile {
  format: "akan-uploads/v1";
  /** The snapshot it was added to. */
  id: string;
  count: number;
  /** How many of them have a hash; the others are listed by their size alone. */
  hashed: number;
  totalBytes: number;
  /** Folders and files the server was not allowed to read. */
  unreadable: number;
  encryption: SnapshotEncryption | null;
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
