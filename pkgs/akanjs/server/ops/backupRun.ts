import { mkdir, stat } from "node:fs/promises";
import { errorCodeOf } from "../../common/errorCodeOf";
import { errorMessageOf } from "../../common/errorMessageOf";
import { BackupError } from "./backupError";
import { BackupId } from "./backupId";
import type { BackupPlan } from "./backupPlan";
import type { BackupTarget } from "./backupTarget";
import { FolderTarget } from "./folderTarget";
import { SnapshotPack } from "./snapshotPack";
import type { SnapshotSources } from "./snapshotTypes";
import { type SnapshotEncryptor, SqliteSnapshot } from "./sqliteSnapshot";
import type { UploadFolders } from "./uploadList";

export interface BackupRunOptions {
  plan: BackupPlan;
  sources: SnapshotSources;
  uploads: UploadFolders;
  encryptor: SnapshotEncryptor | null;
  now?: Date;
  freeBytes?: (dir: string) => Promise<number | null>;
}

export interface BackupReport {
  id: string;
  place: string;
  bytes: number;
  uploads: number | null;
  removed: string[];
  /** What went wrong after the backup was safe. */
  warnings: string[];
}

export class BackupRun {
  static readonly #dayMs = 24 * 60 * 60_000;

  static async run({
    plan,
    sources,
    uploads,
    encryptor,
    now = new Date(),
    freeBytes = FolderTarget.freeBytes,
  }: BackupRunOptions): Promise<BackupReport> {
    const id = BackupId.at(now);
    const { local, target } = plan;
    await mkdir(local.place, { recursive: true });
    await SqliteSnapshot.sweep(local.place);
    await BackupRun.#assertRoom(local.place, sources, freeBytes);
    const { dir, manifest } = await SqliteSnapshot.capture({
      id,
      dir: local.place,
      sources,
      uploads,
      encryptor,
    }).catch((error: unknown) => {
      if (!/^SQLITE_(CORRUPT|NOTADB)/.test(errorCodeOf(error) ?? "")) throw error;
      throw BackupRun.#damaged(errorMessageOf(error));
    });
    try {
      if (manifest.integrity !== "ok") throw BackupRun.#damaged(manifest.integrity.slice(0, 3).join("; "));
      await FolderTarget.prove(dir, manifest);
    } catch (error) {
      await local.remove(id);
      throw error;
    }
    const warnings: string[] = [];
    const removed = await BackupRun.#prune(local, id, target ? 1 : plan.keep, warnings);
    if (target) {
      await target.store({ id, dir, manifest });
      removed.splice(0, removed.length, ...(await BackupRun.#prune(target, id, plan.keep, warnings)));
    }
    return {
      id,
      place: plan.place,
      bytes: SnapshotPack.filesOf(manifest).reduce((sum, file) => sum + file.uploadBytes, 0),
      uploads: manifest.uploads?.count ?? null,
      removed,
      warnings,
    };
  }

  static #damaged(problem: string) {
    return new BackupError(
      "databaseDamaged",
      `the database itself is damaged, so no backup was made and no older one removed: ${problem}`,
    );
  }

  static described({ id, place, bytes, uploads, removed }: BackupReport) {
    const listed = uploads === null ? "no upload folder here" : `${uploads} uploads listed, not copied`;
    return `${id} is at ${place}, read back whole: ${FolderTarget.megabytes(bytes)}, ${listed}, ${removed.length} older removed`;
  }

  //* Only after `id` was proven good at that very place. A newer one, of a run beside this, is not this run's to count.
  static async #prune(target: BackupTarget, id: string, keep: number, warnings: string[]) {
    const removed: string[] = [];
    if (!Number.isFinite(keep)) return removed;
    try {
      const older = (await target.ids()).filter((other) => other < id);
      const stale = older.slice(0, Math.max(0, older.length - keep + 1));
      const madeAt = BackupId.timeOf(id)?.getTime() ?? 0;
      const broken = (await target.unfinished()).filter(
        (other) => madeAt - (BackupId.timeOf(other)?.getTime() ?? madeAt) > BackupRun.#dayMs,
      );
      for (const other of [...stale, ...broken]) await target.remove(other);
      removed.push(...stale);
    } catch (error) {
      warnings.push(`the backup is safe, but older ones were not removed: ${errorMessageOf(error)}`);
    }
    return removed;
  }

  //? The copy and the packed file lie side by side for a while. Rows pack to a third or less, and a disk that fills up
  //? meanwhile would fail the app's own writes.
  static async #assertRoom(dir: string, { main }: SnapshotSources, free: BackupRunOptions["freeBytes"]) {
    const sizes = await Promise.all([main, `${main}-wal`].map((file) => stat(file).catch(() => null)));
    const live = sizes.reduce((sum, file) => sum + (file?.size ?? 0), 0);
    await FolderTarget.assertRoom(dir, Math.ceil(live * 1.5), "Copying the database takes up to", free);
  }
}
