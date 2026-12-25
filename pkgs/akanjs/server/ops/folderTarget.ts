import { createReadStream } from "node:fs";
import { copyFile, mkdir, readdir, rename, rm, stat, statfs } from "node:fs/promises";
import path from "node:path";
import { BackupError } from "./backupError";
import { BackupId } from "./backupId";
import { type BackupCopy, BackupProof, type BackupTarget } from "./backupTarget";
import { SnapshotPack } from "./snapshotPack";
import type { SnapshotManifest } from "./snapshotTypes";
import { SqliteSnapshot } from "./sqliteSnapshot";

export class FolderTarget implements BackupTarget {
  static readonly #part = ".part-";
  readonly place: string;

  constructor(dir: string) {
    this.place = dir;
  }

  async ids() {
    const names = await this.#names();
    const whole = await Promise.all(
      BackupId.sorted(names).map(async (id) =>
        (await stat(path.join(this.place, id, SqliteSnapshot.manifestName)).catch(() => null)) ? [id] : [],
      ),
    );
    return whole.flat();
  }

  async unfinished() {
    const names = await this.#names();
    const whole = await this.ids();
    const parts = names.flatMap((name) =>
      name.startsWith(FolderTarget.#part) ? [name.slice(FolderTarget.#part.length)] : [],
    );
    return BackupId.sorted(new Set([...parts, ...names.filter((name) => !whole.includes(name))]));
  }

  async store({ id, dir, manifest }: BackupCopy) {
    await mkdir(this.place, { recursive: true });
    const files = SnapshotPack.filesOf(manifest);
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

  static async prove(dir: string, manifest: SnapshotManifest) {
    await BackupProof.files(manifest, dir, (name) => createReadStream(path.join(dir, name)));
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

  async #names() {
    const entries = await readdir(this.place, { withFileTypes: true }).catch(() => []);
    return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  }
}
