import { createHash } from "node:crypto";
import { BackupError } from "./backupError";
import type { PackedFile, SnapshotManifest } from "./snapshotTypes";

export interface BackupCopy {
  id: string;
  dir: string;
  manifest: SnapshotManifest;
}

/** `unknown`: something is there, and whether it is whole could not be read. */
export type BackupState = "whole" | "unfinished" | "unknown";

export interface AddedFile {
  name: string;
  sha256: string;
}

export interface BackupTarget {
  /** Where the copies are, without anything secret. */
  readonly place: string;
  /** Every copy there. Fails when the place cannot be listed: an empty answer means that it is empty. */
  states(): Promise<Map<string, BackupState>>;
  /** Puts a copy there, which counts as one only once it was read back and matched. */
  store(copy: BackupCopy): Promise<void>;
  /** Puts files beside a whole copy, in this order, each read back; what is there already is not touched. */
  add(id: string, dir: string, files: AddedFile[]): Promise<void>;
  remove(id: string): Promise<void>;
}

export class BackupProof {
  static async files(files: PackedFile[], place: string, read: (name: string) => AsyncIterable<Uint8Array>) {
    for (const { name, uploadSha256 } of files) await BackupProof.file(name, uploadSha256, place, read);
  }

  static async file(name: string, sha256: string, place: string, read: (name: string) => AsyncIterable<Uint8Array>) {
    const hash = createHash("sha256");
    for await (const chunk of read(name)) hash.update(chunk);
    if (hash.digest("hex") !== sha256)
      throw new BackupError("notProven", `${name}, read back from ${place}, is not what was written there`);
  }
}
