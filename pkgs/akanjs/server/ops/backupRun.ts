import { mkdir, stat } from "node:fs/promises";
import { errorCodeOf } from "../../common/errorCodeOf";
import { errorMessageOf } from "../../common/errorMessageOf";
import { BackupError } from "./backupError";
import { BackupId } from "./backupId";
import { BackupLedger } from "./backupLedger";
import type { BackupPlan } from "./backupPlan";
import { BackupPrune } from "./backupPrune";
import type { BackupTarget } from "./backupTarget";
import { FolderTarget } from "./folderTarget";
import type { SnapshotManifest, SnapshotSources } from "./snapshotTypes";
import { type SnapshotEncryptor, SqliteSnapshot } from "./sqliteSnapshot";

export interface BackupRunOptions {
  plan: BackupPlan;
  sources: SnapshotSources;
  encryptor: SnapshotEncryptor | null;
  now?: Date;
  freeBytes?: (dir: string) => Promise<number | null>;
}

export interface BackupReport {
  id: string;
  place: string;
  /** Where the copy beside the database is. */
  dir: string;
  bytes: number;
  removed: string[];
  cleared: string[];
  /** What went wrong after the backup was safe. */
  warnings: string[];
}

//* The database alone: the uploads are listed by `BackupUploads` once this is done, whatever becomes of their list.
export class BackupRun {
  static async run({
    plan,
    sources,
    encryptor,
    now = new Date(),
    freeBytes = FolderTarget.freeBytes,
  }: BackupRunOptions): Promise<BackupReport> {
    const id = BackupId.at(now);
    const { local, target, ledger } = plan;
    const warnings = ledger.left.map(BackupLedger.tellLeft);
    await mkdir(local.place, { recursive: true });
    await SqliteSnapshot.sweep(local.place);
    await BackupRun.#assertRoom(local.place, sources, freeBytes);
    const { dir, manifest } = await BackupRun.#noted(
      plan,
      local,
      id,
      async () => await BackupRun.#copy(id, sources, local, encryptor),
    );
    const pruned = [await new BackupPrune(local, ledger).after(id, target ? 1 : plan.keep)];
    if (target) {
      await BackupRun.#noted(plan, target, id, async () => await target.store({ id, dir, manifest }));
      pruned.push(await new BackupPrune(target, ledger).after(id, plan.keep));
    }
    const { removed, cleared } = pruned.at(-1) ?? { removed: [], cleared: [] };
    return {
      id,
      place: plan.place,
      dir,
      bytes: manifest.files.reduce((sum, file) => sum + file.uploadBytes, 0),
      removed,
      cleared,
      warnings: [...warnings, ...pruned.flatMap((report) => report.warnings)],
    };
  }

  static described({ id, place, bytes, removed, cleared }: BackupReport) {
    const parts = [
      `${id} is at ${place}, read back whole: ${FolderTarget.megabytes(bytes)}`,
      ...(removed.length ? [`older ones removed: ${removed.join(", ")}`] : []),
      ...(cleared.length ? [`leftovers removed: ${cleared.join(", ")}`] : []),
    ];
    return parts.join("; ");
  }

  static async #noted<T>({ ledger }: BackupPlan, { place }: BackupTarget, id: string, make: () => Promise<T>) {
    await ledger.note(place, id, "begun");
    const made = await make();
    await ledger.note(place, id, "whole");
    return made;
  }

  static async #copy(id: string, sources: SnapshotSources, local: FolderTarget, encryptor: SnapshotEncryptor | null) {
    const { dir, manifest } = await SqliteSnapshot.capture({ id, dir: local.place, sources, encryptor }).catch(
      (error: unknown) => {
        if (!/^SQLITE_(CORRUPT|NOTADB)/.test(errorCodeOf(error) ?? "")) throw error;
        throw BackupRun.#damaged(errorMessageOf(error));
      },
    );
    try {
      await BackupRun.#prove(dir, manifest);
    } catch (error) {
      await local.remove(id);
      throw error;
    }
    return { dir, manifest };
  }

  static async #prove(dir: string, manifest: SnapshotManifest) {
    if (manifest.integrity !== "ok") throw BackupRun.#damaged(manifest.integrity.slice(0, 3).join("; "));
    await FolderTarget.prove(dir, manifest);
  }

  static #damaged(problem: string) {
    return new BackupError(
      "databaseDamaged",
      `the database itself is damaged, so no backup was made and no older one removed: ${problem}`,
    );
  }

  //? The copy and the packed file lie side by side for a while. Rows pack to a third or less, and a disk that fills up
  //? meanwhile would fail the app's own writes.
  static async #assertRoom(dir: string, { main }: SnapshotSources, free: BackupRunOptions["freeBytes"]) {
    const sizes = await Promise.all([main, `${main}-wal`].map((file) => stat(file).catch(() => null)));
    const live = sizes.reduce((sum, file) => sum + (file?.size ?? 0), 0);
    await FolderTarget.assertRoom(dir, Math.ceil(live * 1.5), "Copying the database takes up to", free);
  }
}
