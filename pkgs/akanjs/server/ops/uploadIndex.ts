import { readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { errorCodeOf } from "../../common/errorCodeOf";
import type { AddedFile } from "./backupTarget";
import { SnapshotPack } from "./snapshotPack";
import { SnapshotRestoreError } from "./snapshotRestoreError";
import type { SnapshotUploads } from "./snapshotTypes";
import { type SnapshotEncryptor, SqliteSnapshot } from "./sqliteSnapshot";
import { UploadHashes } from "./uploadHashes";
import { type UploadFolders, UploadList } from "./uploadList";

export interface UploadIndexOptions {
  /** The snapshot's id and folder; its database is whole by now. */
  id: string;
  dir: string;
  main: string;
  folders: UploadFolders;
  encryptor: SnapshotEncryptor | null;
  /** When to stop reading files; those that are left are listed by their size alone. */
  until?: number;
  fileMode?: number;
}

export interface WrittenIndex {
  uploads: SnapshotUploads;
  files: AddedFile[];
}

//* `uploads.json` beside a snapshot's `manifest.json`, and the list it describes.
export class UploadIndex {
  static readonly name = "uploads.json";
  static readonly #listName = "uploads.jsonl";

  /** `null` for an app without an upload folder. */
  static async write({
    id,
    dir,
    main,
    folders,
    encryptor,
    until = Number.POSITIVE_INFINITY,
    fileMode = SqliteSnapshot.fileMode(),
  }: UploadIndexOptions): Promise<WrittenIndex | null> {
    if (!(await UploadList.exists(folders))) return null;
    const totals = { count: 0, hashed: 0, totalBytes: 0, unreadable: 0 };
    using hashes = await UploadHashes.open(main, until);
    const lines = async function* () {
      for await (const upload of UploadList.read(folders, hashes)) {
        if (upload.size === null) totals.unreadable += 1;
        else totals.count += 1;
        if (upload.sha256 !== null) totals.hashed += 1;
        totals.totalBytes += upload.size ?? 0;
        yield Buffer.from(`${JSON.stringify(upload)}\n`);
      }
    };
    const packed = await SnapshotPack.write(Readable.from(lines()), dir, UploadIndex.#listName, {
      encryptor,
      fileMode,
    });
    hashes.finish();
    const encryption = encryptor?.encryption ?? null;
    const uploads: SnapshotUploads = { format: "akan-uploads/v1", id, ...packed, ...totals, encryption };
    const text = `${JSON.stringify(uploads, null, 2)}\n`;
    const part = path.join(dir, `.part-${UploadIndex.name}`);
    await writeFile(part, text, { mode: fileMode });
    await SnapshotPack.sync(part);
    await rename(part, path.join(dir, UploadIndex.name));
    const sha256 = new Bun.CryptoHasher("sha256").update(text).digest("hex");
    return {
      uploads,
      files: [
        { name: packed.name, sha256: packed.uploadSha256 },
        { name: UploadIndex.name, sha256 },
      ],
    };
  }

  /** `null` for a snapshot nobody listed the uploads of. */
  static async beside(manifestPath: string, id: string): Promise<SnapshotUploads | null> {
    const text = await readFile(path.join(path.dirname(manifestPath), UploadIndex.name), "utf8").catch(
      (error: unknown) => {
        if (errorCodeOf(error) === "ENOENT") return null;
        throw error;
      },
    );
    if (text === null) return null;
    const uploads = JSON.parse(text) as SnapshotUploads;
    if (uploads.format !== "akan-uploads/v1" || uploads.id !== id)
      throw new SnapshotRestoreError("invalidManifest", `${UploadIndex.name} is not the list of ${id}`);
    return uploads;
  }
}
