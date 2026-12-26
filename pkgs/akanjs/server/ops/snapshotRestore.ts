import { Database } from "bun:sqlite";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { copyFile, link, mkdir, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import type { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { errorMessageOf } from "../../common/errorMessageOf";
import { BackupLedger, type LeftBackups } from "./backupLedger";
import { RestoreLeftovers } from "./restoreLeftovers";
import { RestoreRoom } from "./restoreRoom";
import { SnapshotPack } from "./snapshotPack";
import { SnapshotRestoreError } from "./snapshotRestoreError";
import type { SnapshotFile, SnapshotManifest, SnapshotSources } from "./snapshotTypes";
import { SnapshotUnpack } from "./snapshotUnpack";
import { SqliteSnapshot } from "./sqliteSnapshot";

export interface SnapshotDecryptor {
  transform(): Transform;
}

export interface SnapshotRestoreOptions {
  manifestPath: string;
  sources: SnapshotSources;
  decryptor?: SnapshotDecryptor | null;
  /** Restores a manifest that records no encryption even though a decryptor was given. */
  allowPlaintext?: boolean;
  now?: Date;
  /** Hears of what earlier restores left, before anything is unpacked beside it. */
  print?: (line: string) => void;
  /** Asked before anything is replaced; `main` is the unpacked database. A throw leaves the app the data it has. */
  approve?: (manifest: SnapshotManifest, main: string | null) => Promise<void>;
}

export interface RestoredFile {
  role: SnapshotFile["role"];
  target: string;
  preservedAs: string | null;
  /** The logs of the previous database that were beside `target`, there even when the database itself was gone. */
  moved: { from: string; to: string }[];
}

interface StagedFile {
  file: SnapshotFile;
  target: string;
  staged: string;
  /** The database that was there, under the name it stays as. */
  preservedAs: string | null;
}

/** Offline only: it swaps files under a closed database, and nothing here can tell an open connection to let go. */
export class SnapshotRestore {
  static async run({
    manifestPath,
    sources,
    decryptor = null,
    allowPlaintext = false,
    now = new Date(),
    print = () => undefined,
    approve,
  }: SnapshotRestoreOptions) {
    const manifest = await SnapshotRestore.manifestAt(manifestPath);
    //? A manifest is as easy to forge as the files beside it: an identity is the operator expecting ciphertext.
    if (decryptor && !manifest.encryption && !allowPlaintext)
      throw new SnapshotRestoreError(
        "plaintextManifest",
        "The manifest records no encryption although an identity was given; pass --allow-plaintext to restore it",
      );
    for (const file of manifest.files) SnapshotRestore.#assertFile(file);
    const dir = path.dirname(manifestPath);
    const stamp = now.toISOString().replace(/[:.]/g, "-");
    const staged = manifest.files.map((file): StagedFile => {
      const target = file.role === "main" ? sources.main : sources.solid;
      if (!target)
        throw new SnapshotRestoreError(
          "noRestoreTarget",
          `This deployment has no ${file.role} database to restore into`,
        );
      return { file, target, staged: RestoreLeftovers.unfinishedPath(target, stamp), preservedAs: null };
    });
    //? Whatever needs room comes before the first change, so a full disk leaves the app the data it has.
    try {
      for (const { file, target, staged: stagedPath } of staged) {
        await RestoreLeftovers.clear(target, print);
        await SnapshotRestore.#stage(file, dir, stagedPath, manifest, decryptor);
      }
      await approve?.(manifest, staged.find(({ file }) => file.role === "main")?.staged ?? null);
      for (const each of staged) each.preservedAs = await SnapshotRestore.#keep(each, stamp);
    } catch (error) {
      const kept = staged.flatMap(({ preservedAs }) => preservedAs ?? []);
      await SnapshotRestore.#remove([...staged.flatMap((each) => [each.staged, `${each.staged}.old`]), ...kept]);
      throw await SnapshotRestore.#told(error, manifest, staged);
    }
    const left = staged.some(({ file }) => file.role === "main") ? await SnapshotRestore.#leaveLine(sources.main) : [];
    const restored: RestoredFile[] = [];
    try {
      for (const file of staged) restored.push(await SnapshotRestore.#swap(file, stamp));
    } catch (error) {
      await SnapshotRestore.#remove(staged.slice(restored.length).map((each) => each.staged));
      throw restored.length ? error : await SnapshotRestore.#told(error, manifest, staged);
    }
    return { manifest, restored, left };
  }

  static async #remove(files: string[]) {
    await Promise.all(files.map((file) => rm(file, { force: true })));
  }

  static async #told(error: unknown, manifest: SnapshotManifest, staged: StagedFile[]) {
    if (RestoreRoom.isShort(error)) return await RestoreRoom.errorOf(staged);
    return SnapshotUnpack.told(error, manifest.encryption);
  }

  //? Before the swap: a restore that breaks off in between must not leave old data that counts the newer backups as its own.
  static async #leaveLine(main: string): Promise<LeftBackups[] | string> {
    return await BackupLedger.leaveLine(main).catch(errorMessageOf);
  }

  static async manifestAt(manifestPath: string) {
    const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as SnapshotManifest;
    if (manifest.format !== "akan-snapshot/v1")
      throw new SnapshotRestoreError("invalidManifest", `Unknown snapshot format "${String(manifest.format)}"`);
    return manifest;
  }

  static async #stage(
    file: SnapshotFile,
    dir: string,
    stagedPath: string,
    manifest: SnapshotManifest,
    decryptor: SnapshotDecryptor | null,
  ) {
    const { input, stages } = await SnapshotUnpack.open(file, dir, manifest.encryption, decryptor);
    await mkdir(path.dirname(stagedPath), { recursive: true });
    const plain = SnapshotPack.meter();
    await pipeline([createReadStream(input), ...stages, plain.stream, createWriteStream(stagedPath)]);
    await SnapshotPack.sync(stagedPath);
    if (plain.sha256() !== file.sha256)
      throw new SnapshotRestoreError(
        "checksumMismatch",
        `${file.name} decompressed to different bytes than the snapshot recorded`,
      );
    const problems = SqliteSnapshot.integrityProblems(stagedPath);
    if (problems.length)
      throw new SnapshotRestoreError(
        "integrityFailed",
        `${file.name} fails integrity_check: ${problems.slice(0, 3).join("; ")}`,
      );
  }

  static #assertFile(file: SnapshotFile) {
    if (file.role !== "main" && file.role !== "solid")
      throw new SnapshotRestoreError("invalidManifest", `Unknown snapshot file role "${String(file.role)}"`);
    SnapshotUnpack.assertBeside(file);
  }

  //? SQLite replays any log it finds beside a database, one written for another file too, so none may be left there.
  //? The old file took its log in and stays until the last rename, which alone turns the old data into the new.
  static async #swap({ file, target, staged, preservedAs }: StagedFile, stamp: string): Promise<RestoredFile> {
    const moved: RestoredFile["moved"] = [];
    try {
      for (const suffix of ["-wal", "-journal", "-shm"]) {
        const log = { from: `${target}${suffix}`, to: `${SnapshotRestore.#keptName(target, stamp)}${suffix}` };
        if (!existsSync(log.from)) continue;
        await rename(log.from, log.to);
        moved.push(log);
      }
      await rename(staged, target);
    } catch (error) {
      //? A share can rename and still answer with a failure: the old log goes back only while the new database is not there.
      if (existsSync(staged)) for (const { from, to } of moved) await rename(to, from).catch(() => undefined);
      throw error;
    }
    return { role: file.role, target, preservedAs, moved };
  }

  static #keptName(target: string, stamp: string) {
    return `${target}.pre-restore-${stamp}`;
  }

  static #takeInLog(target: string) {
    try {
      const db = new Database(target);
      try {
        db.run("PRAGMA wal_checkpoint(TRUNCATE)");
      } finally {
        db.close();
      }
    } catch {
      //? A database too damaged to open is often why one restores: its log is kept beside it instead.
    }
  }

  //? A volume without hard links, exFAT or some network shares, gets a copy.
  static async #keep({ target, staged }: StagedFile, stamp: string) {
    if (!existsSync(target)) return null;
    SnapshotRestore.#takeInLog(target);
    const kept = SnapshotRestore.#keptName(target, stamp);
    try {
      await link(target, kept);
    } catch {
      await copyFile(target, `${staged}.old`);
      await rename(`${staged}.old`, kept);
    }
    return kept;
  }
}
