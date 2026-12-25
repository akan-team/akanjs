import { createHash } from "node:crypto";
import { BackupError } from "./backupError";
import { SnapshotPack } from "./snapshotPack";
import type { SnapshotManifest } from "./snapshotTypes";

export interface BackupCopy {
  id: string;
  dir: string;
  manifest: SnapshotManifest;
}

export interface BackupTarget {
  /** Where the copies are, without anything secret. */
  readonly place: string;
  /** The whole copies, oldest first. */
  ids(): Promise<string[]>;
  /** What a run that broke off has left. */
  unfinished(): Promise<string[]>;
  /** Puts a copy there, which counts as one only once it was read back and matched. */
  store(copy: BackupCopy): Promise<void>;
  remove(id: string): Promise<void>;
}

export class BackupProof {
  static async files(
    manifest: SnapshotManifest,
    place: string,
    read: (name: string) => AsyncIterable<Uint8Array>,
  ): Promise<void> {
    for (const { name, uploadSha256 } of SnapshotPack.filesOf(manifest))
      await BackupProof.file(name, uploadSha256, place, read);
  }

  static async file(name: string, sha256: string, place: string, read: (name: string) => AsyncIterable<Uint8Array>) {
    const hash = createHash("sha256");
    for await (const chunk of read(name)) hash.update(chunk);
    if (hash.digest("hex") !== sha256)
      throw new BackupError("notProven", `${name}, read back from ${place}, is not what was written there`);
  }
}
