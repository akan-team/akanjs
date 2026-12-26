import { errorMessageOf } from "../../common/errorMessageOf";
import type { BackupPlan } from "./backupPlan";
import type { BackupReport } from "./backupRun";
import { FolderTarget } from "./folderTarget";
import type { SnapshotEncryptor } from "./sqliteSnapshot";
import { UploadIndex } from "./uploadIndex";
import type { UploadFolders } from "./uploadList";

export interface BackupUploadsOptions {
  plan: BackupPlan;
  main: string;
  folders: UploadFolders;
  encryptor: SnapshotEncryptor | null;
  /** The backup they belong to, whose database is safe. */
  backup: Pick<BackupReport, "id" | "dir">;
}

export interface BackupUploadsReport {
  listed: { count: number; hashed: number; totalBytes: number; unreadable: number } | null;
  /** The backup stands without its list, so what went wrong here fails nothing. */
  warning: string | null;
}

//* The second half of a backup: which uploads belong to it, beside the copy that is safe already.
export class BackupUploads {
  static async run({ plan, main, folders, encryptor, backup }: BackupUploadsOptions): Promise<BackupUploadsReport> {
    const { id, dir } = backup;
    try {
      const written = await UploadIndex.write({ id, dir, main, folders, encryptor, until: plan.hashUntil() });
      if (!written) return { listed: null, warning: null };
      await plan.target?.add(id, dir, written.files);
      const { count, hashed, totalBytes, unreadable } = written.uploads;
      return { listed: { count, hashed, totalBytes, unreadable }, warning: null };
    } catch (error) {
      return { listed: null, warning: `${id} has no list of the uploads: ${errorMessageOf(error)}` };
    }
  }

  static described({ listed, warning }: BackupUploadsReport) {
    if (!listed) return warning ? "the uploads are not listed" : "no upload folder here, so no list of uploads";
    const { count, hashed, totalBytes, unreadable } = listed;
    const parts = [
      `${count} uploads of ${FolderTarget.megabytes(totalBytes)} listed, not copied`,
      ...(hashed < count ? [`${count - hashed} by their size alone, and hashed by a later backup`] : []),
      ...(unreadable ? [`${unreadable} could not be read`] : []),
    ];
    return parts.join("; ");
  }
}
