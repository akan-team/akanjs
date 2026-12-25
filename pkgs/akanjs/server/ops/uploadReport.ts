import path from "node:path";
import type { SnapshotDecryptor } from "./snapshotRestore";
import { SnapshotUnpack } from "./snapshotUnpack";
import { UploadIndex } from "./uploadIndex";
import { type CheckedUpload, type UploadFolders, UploadList } from "./uploadList";

export interface UploadReportOptions {
  /** The snapshot's. */
  id: string;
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
  static async print({ id, manifestPath, folders, decryptor, full = false, print }: UploadReportOptions) {
    const uploads = await UploadIndex.beside(manifestPath, id);
    if (!uploads) {
      print("uploads: this snapshot has no list of them, so nothing here tells whether their files are complete");
      return true;
    }
    const counts = { here: 0, missing: 0, changed: 0 };
    const kept: string[] = [];
    const list = SnapshotUnpack.uploads(uploads, path.dirname(manifestPath), uploads.encryption, decryptor);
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
      ...(full && uploads.hashed < uploads.count
        ? [`${uploads.count - uploads.hashed} compared by size alone, as no backup had read them yet`]
        : []),
      ...(uploads.unreadable ? [`${uploads.unreadable} could not be read when the snapshot was taken`] : []),
    ];
    print(`uploads: ${parts.join(", ")}`);
    if (full || !listed) return !wrong;
    const command = `bun main.js ops uploads ${manifestPath}`;
    if (!counts.here) print(`copy them to ${folders.public} and ${folders.private}, then run: ${command}`);
    else {
      for (const line of kept) print(line);
      const more = wrong > kept.length ? `… and ${wrong - kept.length} more. ` : "";
      print(`${more}Only their sizes were compared; this reads them all and names every one that differs: ${command}`);
    }
    return !wrong;
  }

  //? A name comes from whoever uploaded the file, and an escape sequence in it would run in the operator's terminal.
  static #nameOf({ access, path: key }: CheckedUpload, folders: UploadFolders) {
    const whole = path.resolve(folders[access], key);
    const below = path.relative(process.cwd(), whole);
    const file = below.startsWith("..") ? whole : below;
    return /[\p{Cc}\p{Cf}]/u.test(file) ? JSON.stringify(file).replace(/[\p{Cc}\p{Cf}]/gu, "?") : file;
  }
}
