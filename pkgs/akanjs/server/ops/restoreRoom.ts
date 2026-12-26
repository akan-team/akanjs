import { link, rm, stat } from "node:fs/promises";
import path from "node:path";
import { errorCodeOf } from "../../common/errorCodeOf";
import { FolderTarget } from "./folderTarget";
import { RestoreLeftovers } from "./restoreLeftovers";
import { SnapshotRestoreError } from "./snapshotRestoreError";
import type { SnapshotFile } from "./snapshotTypes";

interface PlacedFile {
  file: SnapshotFile;
  target: string;
  staged: string;
}

interface Need {
  device: number | null;
  dir: string;
  bytes: number;
}

/** How much room a restore needs beside the databases it replaces, told once a disk was too full for it. */
export class RestoreRoom {
  /** Folder entries, the backup ledger, and what a file system rounds up. */
  static readonly spareBytes = 1_000_000;

  static isShort(error: unknown) {
    return ["ENOSPC", "EDQUOT", "SQLITE_FULL"].includes(errorCodeOf(error) ?? "");
  }

  /** Asked once the restore's own files are gone, as they would count as taken. */
  static async errorOf(files: PlacedFile[]) {
    const needs = await Promise.all(files.map(RestoreRoom.#needOf));
    const volumes = await Promise.all(
      [...Map.groupBy(needs, ({ device }) => device).values()].map(async (own) => {
        const dir = own[0]?.dir ?? "";
        const bytes = own.reduce((sum, need) => sum + need.bytes, RestoreRoom.spareBytes);
        return { dir, bytes, free: await FolderTarget.freeBytes(dir) };
      }),
    );
    const short = volumes.filter(({ bytes, free }) => free !== null && free < bytes);
    const said = (short.length ? short : volumes).map(
      ({ dir, bytes, free }) =>
        `${RestoreRoom.#megabytes(bytes, Math.ceil)} in ${dir}${free === null ? "" : `, where ${RestoreRoom.#megabytes(free, Math.floor)} are free`}`,
    );
    const earlier = await Promise.all(files.map(({ target }) => RestoreLeftovers.earlier(target)));
    const kept = earlier.flatMap(({ count, text }) => (count ? [`. ${text}`] : []));
    return new SnapshotRestoreError(
      "noRoom",
      `there is no room for it, and nothing was replaced. It needs ${said.join(", and ")}${kept.join("")}`,
    );
  }

  static async #needOf({ file, target, staged }: PlacedFile): Promise<Need> {
    const dir = path.dirname(target);
    const [old, log] = await Promise.all([target, `${target}-wal`].map(RestoreRoom.#sizeOf));
    const taken = (old ?? 0) + (log ?? 0);
    const isLinked = await RestoreRoom.#canLink(target, `${staged}.old`);
    const device = await stat(dir).then(
      ({ dev }) => dev,
      () => null,
    );
    return { device, dir, bytes: file.sizeBytes + (isLinked ? (log ?? 0) : taken) };
  }

  static async #sizeOf(file: string) {
    return await stat(file).then(
      ({ size }) => size,
      () => 0,
    );
  }

  static async #canLink(target: string, name: string) {
    try {
      await link(target, name);
    } catch (error) {
      //? A disk without a byte left refuses the link too, but only where the volume knows links.
      return RestoreRoom.isShort(error);
    }
    await rm(name, { force: true });
    return true;
  }

  static #megabytes(bytes: number, round: (value: number) => number) {
    return `${(round(bytes / 100_000) / 10).toFixed(1)} MB`;
  }
}
