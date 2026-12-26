import { createReadStream } from "node:fs";
import { copyFile, mkdir, readdir, rename, rm, stat, statfs } from "node:fs/promises";
import path from "node:path";
import { errorCodeOf } from "../../common/errorCodeOf";
import { BackupError } from "./backupError";
import { BackupId } from "./backupId";
import { type AddedFile, type BackupCopy, BackupProof, type BackupState, type BackupTarget } from "./backupTarget";
import { SnapshotPack } from "./snapshotPack";
import type { SnapshotManifest } from "./snapshotTypes";
import { SqliteSnapshot } from "./sqliteSnapshot";

export class FolderTarget implements BackupTarget {
  static readonly #part = ".part-";
  readonly place: string;

  constructor(dir: string) {
    this.place = dir;
  }

  async states() {
    const states = new Map<string, BackupState>();
    const names = await this.#names();
    for (const name of names) {
      const id = name.startsWith(FolderTarget.#part) ? name.slice(FolderTarget.#part.length) : null;
      if (id && BackupId.timeOf(id)) states.set(id, "unfinished");
    }
    for (const id of BackupId.sorted(names)) states.set(id, await this.#stateOf(id));
    return states;
  }

  async store({ id, dir, manifest }: BackupCopy) {
    await mkdir(this.place, { recursive: true });
    const { files } = manifest;
    const bytes = files.reduce((sum, file) => sum + file.uploadBytes, 0);
    await FolderTarget.assertRoom(this.place, bytes, "The backup takes");
    const part = this.#partOf(id);
    try {
      await mkdir(part, { recursive: true, mode: 0o700 });
      for (const name of [...files.map((file) => file.name), SqliteSnapshot.manifestName]) {
        await copyFile(path.join(dir, name), path.join(part, name));
        await SnapshotPack.sync(path.join(part, name));
      }
      await FolderTarget.prove(part, manifest);
      await rename(part, path.join(this.place, id));
    } catch (error) {
      await rm(part, { recursive: true, force: true }).catch(() => undefined);
      throw error;
    }
  }

  async add(id: string, dir: string, files: AddedFile[]) {
    for (const { name, sha256 } of files) {
      const part = path.join(this.place, id, `${FolderTarget.#part}${name}`);
      try {
        await copyFile(path.join(dir, name), part);
        await SnapshotPack.sync(part);
        await BackupProof.file(name, sha256, this.place, () => createReadStream(part));
        await rename(part, path.join(this.place, id, name));
      } catch (error) {
        await rm(part, { force: true }).catch(() => undefined);
        throw error;
      }
    }
  }

  static async prove(dir: string, { files }: SnapshotManifest) {
    await BackupProof.files(files, dir, (name) => createReadStream(path.join(dir, name)));
  }

  //* The manifest first: what is left of a removal that broke off is no whole copy then.
  async remove(id: string) {
    await rm(path.join(this.place, id, SqliteSnapshot.manifestName), { force: true });
    await rm(path.join(this.place, id), { recursive: true, force: true });
    await rm(this.#partOf(id), { recursive: true, force: true });
  }

  static async assertRoom(dir: string, bytes: number, what: string, free = FolderTarget.freeBytes) {
    const room = await free(dir);
    if (room === null || room >= bytes) return;
    throw new BackupError(
      "noSpace",
      `${what} ${FolderTarget.megabytes(bytes)} in ${dir}, where ${FolderTarget.megabytes(room)} are free. No older copy was removed: make room, or keep fewer with AKAN_BACKUP_KEEP`,
    );
  }

  /** `null` where the file system does not say. */
  static async freeBytes(dir: string): Promise<number | null> {
    const space = await statfs(dir).catch(() => null);
    return space && Number(space.blocks) > 0 ? Number(space.bavail) * Number(space.bsize) : null;
  }

  static megabytes(bytes: number) {
    return `${(bytes / 1_000_000).toFixed(1)} MB`;
  }

  #partOf(id: string) {
    return path.join(this.place, `${FolderTarget.#part}${id}`);
  }

  async #stateOf(id: string): Promise<BackupState> {
    try {
      await stat(path.join(this.place, id, SqliteSnapshot.manifestName));
      return "whole";
    } catch (error) {
      return errorCodeOf(error) === "ENOENT" ? "unfinished" : "unknown";
    }
  }

  async #names() {
    const entries = await readdir(this.place, { withFileTypes: true }).catch((error: unknown) => {
      if (errorCodeOf(error) === "ENOENT") return [];
      throw error;
    });
    return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  }
}
