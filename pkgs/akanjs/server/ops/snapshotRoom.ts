import { stat } from "node:fs/promises";
import path from "node:path";
import { FolderTarget } from "./folderTarget";
import { RestoreRoom } from "./restoreRoom";
import { SnapshotCaptureError } from "./snapshotCaptureError";
import type { SnapshotSources } from "./snapshotTypes";

/** How much room a copy of the databases needs in the folder it is made in. */
export class SnapshotRoom {
  //? The copy and the packed file lie side by side for a while, and rows pack to a third or less.
  static async takes({ main, solid }: SnapshotSources) {
    const files = [main, solid].flatMap((file) => (file ? [file, `${file}-wal`] : []));
    const sizes = await Promise.all(files.map((file) => stat(file).catch(() => null)));
    return Math.ceil(sizes.reduce((sum, file) => sum + (file?.size ?? 0), 0) * 1.5);
  }

  static async told(error: unknown, dir: string, sources: SnapshotSources) {
    if (!RestoreRoom.isShort(error)) return error;
    const free = (await FolderTarget.freeBytes(dir)) ?? (await FolderTarget.freeBytes(path.dirname(dir)));
    const where = free === null ? "" : `, where ${FolderTarget.megabytes(free)} are free`;
    const takes = FolderTarget.megabytes(await SnapshotRoom.takes(sources));
    return new SnapshotCaptureError(
      "noRoom",
      `there is no room for it, and nothing of it was kept. Copying the database takes up to ${takes} in ${dir}${where}. --out names another folder`,
    );
  }
}
