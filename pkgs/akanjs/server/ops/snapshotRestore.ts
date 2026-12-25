import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { copyFile, link, mkdir, open, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import type { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import { SnapshotRestoreError } from "./snapshotRestoreError";
import type { SnapshotFile, SnapshotManifest, SnapshotSources } from "./snapshotTypes";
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
}

/** Offline only: it swaps files under a closed database, and nothing here can tell an open connection to let go. */
export class SnapshotRestore {
  static async run({
    manifestPath,
    sources,
    decryptor = null,
    allowPlaintext = false,
    now = new Date(),
    approve,
  }: SnapshotRestoreOptions) {
    const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as SnapshotManifest;
    if (manifest.format !== "akan-snapshot/v1")
      throw new SnapshotRestoreError("invalidManifest", `Unknown snapshot format "${String(manifest.format)}"`);
    //? A manifest is as easy to forge as the files beside it: an identity is the operator expecting ciphertext.
    if (decryptor && !manifest.encryption && !allowPlaintext)
      throw new SnapshotRestoreError(
        "plaintextManifest",
        "The manifest records no encryption although an identity was given; pass --allow-plaintext to restore it",
      );
    for (const file of manifest.files) SnapshotRestore.#assertFile(file);
    const dir = path.dirname(manifestPath);
    const stamp = now.toISOString().replace(/[:.]/g, "-");
    const staged: StagedFile[] = [];
    try {
      for (const file of manifest.files) {
        const target = file.role === "main" ? sources.main : sources.solid;
        if (!target)
          throw new SnapshotRestoreError(
            "noRestoreTarget",
            `This deployment has no ${file.role} database to restore into`,
          );
        staged.push({
          file,
          target,
          staged: await SnapshotRestore.#stage(file, dir, target, stamp, manifest, decryptor),
        });
      }
      await approve?.(manifest, staged.find(({ file }) => file.role === "main")?.staged ?? null);
    } catch (error) {
      await Promise.all(staged.map(({ staged: file }) => rm(file, { force: true })));
      throw error;
    }
    const restored: RestoredFile[] = [];
    for (const file of staged) restored.push(await SnapshotRestore.#swap(file, stamp));
    return { manifest, restored };
  }

  static async #stage(
    file: SnapshotFile,
    dir: string,
    target: string,
    stamp: string,
    manifest: SnapshotManifest,
    decryptor: SnapshotDecryptor | null,
  ) {
    const packed = path.join(dir, file.name);
    const decryptedName = manifest.encryption ? file.name.replace(/\.age$/, "") : null;
    //* An operator who already ran `age -d -o <name without .age>` restores without handing the identity to the app.
    const predecrypted = decryptedName && !decryptor ? path.join(dir, decryptedName) : null;
    if (predecrypted && !existsSync(predecrypted))
      throw new SnapshotRestoreError(
        "encryptedFile",
        `${file.name} is encrypted; pass --identity or run age -d -o ${decryptedName} first`,
      );
    const input = predecrypted ?? packed;
    if (!existsSync(input)) throw new SnapshotRestoreError("fileMissing", `Snapshot file missing: ${input}`);
    if (!predecrypted) {
      const uploadSha = await SnapshotRestore.#sha256(input);
      if (uploadSha !== file.uploadSha256)
        throw new SnapshotRestoreError("checksumMismatch", `${file.name} does not match its manifest checksum`);
    }
    const stagedPath = `${target}.restore-${stamp}.tmp`;
    await mkdir(path.dirname(target), { recursive: true });
    const hash = createHash("sha256");
    const stages: NodeJS.ReadWriteStream[] = [];
    if (manifest.encryption && decryptor && !predecrypted) stages.push(decryptor.transform());
    stages.push(createGunzip(), SqliteSnapshot.tap(hash));
    await pipeline([createReadStream(input), ...stages, createWriteStream(stagedPath)]);
    await SnapshotRestore.#sync(stagedPath);
    if (hash.digest("hex") !== file.sha256) {
      await rm(stagedPath, { force: true });
      throw new SnapshotRestoreError(
        "checksumMismatch",
        `${file.name} decompressed to different bytes than the snapshot recorded`,
      );
    }
    const problems = SqliteSnapshot.integrityProblems(stagedPath);
    if (problems.length) {
      await rm(stagedPath, { force: true });
      throw new SnapshotRestoreError(
        "integrityFailed",
        `${file.name} fails integrity_check: ${problems.slice(0, 3).join("; ")}`,
      );
    }
    return stagedPath;
  }

  static #assertFile(file: SnapshotFile) {
    if (file.role !== "main" && file.role !== "solid")
      throw new SnapshotRestoreError("invalidManifest", `Unknown snapshot file role "${String(file.role)}"`);
    const name = String(file.name);
    if (!name || name === "." || name === ".." || path.basename(name) !== name)
      throw new SnapshotRestoreError("invalidManifest", `Snapshot file "${name}" must name a file beside the manifest`);
  }

  //? SQLite replays any log it finds beside a database, one written for another file too, so none may be left there.
  //? The old file takes its log in first and stays until the last rename, which alone turns the old data into the new.
  static async #swap({ file, target, staged }: StagedFile, stamp: string): Promise<RestoredFile> {
    const kept = `${target}.pre-restore-${stamp}`;
    const preservedAs = existsSync(target) ? kept : null;
    if (preservedAs) {
      SnapshotRestore.#takeInLog(target);
      await SnapshotRestore.#keep(target, preservedAs);
    }
    const moved: RestoredFile["moved"] = [];
    for (const suffix of ["-wal", "-journal", "-shm"]) {
      const log = { from: `${target}${suffix}`, to: `${kept}${suffix}` };
      if (!existsSync(log.from)) continue;
      await rename(log.from, log.to);
      moved.push(log);
    }
    await rename(staged, target);
    return { role: file.role, target, preservedAs, moved };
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
  static async #keep(target: string, kept: string) {
    try {
      await link(target, kept);
    } catch {
      await copyFile(target, `${kept}.tmp`);
      await rename(`${kept}.tmp`, kept);
    }
  }

  static async #sync(file: string) {
    const handle = await open(file, "r+");
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  }

  static async #sha256(file: string) {
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
    return hash.digest("hex");
  }
}
