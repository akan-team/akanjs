import path from "node:path";
import type { SnapshotDecryptor } from "./snapshotRestore";
import type { SnapshotManifest } from "./snapshotTypes";
import { SnapshotUnpack } from "./snapshotUnpack";
import { type CheckedUpload, type UploadFolders, UploadList } from "./uploadList";

export interface UploadReportOptions {
  manifest: SnapshotManifest;
  manifestPath: string;
  folders: UploadFolders;
  decryptor: SnapshotDecryptor | null;
  /** Reads every file and names every one that is not right; without it their sizes are compared and a few are named. */
  full?: boolean;
  print: (line: string) => void;
}

export class UploadReport {
  static readonly #named = 20;

  /** Whether every listed file is here. */
  static async print({ manifest, manifestPath, folders, decryptor, full = false, print }: UploadReportOptions) {
    const { uploads } = manifest;
    if (!uploads) {
      print("uploads: this snapshot has no list of them, so nothing here tells whether their files are complete");
      return true;
    }
    const counts = { here: 0, missing: 0, changed: 0 };
    const kept: string[] = [];
    const list = SnapshotUnpack.uploads(uploads, path.dirname(manifestPath), manifest, decryptor);
    for await (const upload of UploadList.check(list, folders, { content: full })) {
      counts[upload.state] += 1;
      if (upload.state === "here") continue;
      const line = `${upload.state} ${UploadReport.#nameOf(upload, folders)}`;
      if (full) print(line);
      else if (kept.length < UploadReport.#named) kept.push(line);
    }
    const listed = counts.here + counts.missing + counts.changed;
    const wrong = counts.missing + counts.changed;
    const parts = [
      `${counts.here} of ${listed} are here`,
      ...(counts.missing ? [`${counts.missing} missing`] : []),
      ...(counts.changed ? [`${counts.changed} of other ${full ? "content" : "size"}`] : []),
      ...(uploads.unreadable ? [`${uploads.unreadable} could not be read when the snapshot was taken`] : []),
    ];
    print(`uploads: ${parts.join(", ")}`);
    if (full || !wrong) return !wrong;
    if (counts.here) for (const line of kept) print(line);
    const command = `bun main.js ops uploads ${manifestPath}`;
    if (!counts.here) print(`copy them to ${folders.public} and ${folders.private}, then run: ${command}`);
    else if (wrong > kept.length) print(`… and ${wrong - kept.length} more, which this names: ${command}`);
    return false;
  }

  //? A name comes from whoever uploaded the file, and an escape sequence in it would run in the operator's terminal.
  static #nameOf({ access, path: key }: CheckedUpload, folders: UploadFolders) {
    const whole = path.resolve(folders[access], key);
    const below = path.relative(process.cwd(), whole);
    const file = below.startsWith("..") ? whole : below;
    return /[\p{Cc}\p{Cf}]/u.test(file) ? JSON.stringify(file).replace(/[\p{Cc}\p{Cf}]/gu, "?") : file;
  }
}
