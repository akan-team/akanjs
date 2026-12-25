import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import path from "node:path";
import { Readable, type Transform } from "node:stream";
import { getEnv } from "../../base/baseEnv";
import { errorCodeOf } from "../../common/errorCodeOf";
import { envOctalMode } from "../serverEnv";
import { AppInfo } from "./appInfo";
import { OpsJobs } from "./opsJobs";
import { SnapshotCaptureError } from "./snapshotCaptureError";
import { SnapshotPack } from "./snapshotPack";
import type {
  SnapshotEncryption,
  SnapshotFile,
  SnapshotFileRole,
  SnapshotManifest,
  SnapshotSources,
  SnapshotUploads,
} from "./snapshotTypes";
import { type UploadFolders, UploadList } from "./uploadList";

export interface SnapshotEncryptor {
  readonly encryption: SnapshotEncryption;
  readonly extension: string;
  transform(): Transform;
}

export interface SnapshotCaptureOptions {
  id: string;
  dir: string;
  sources: SnapshotSources;
  includeSolid?: boolean;
  /** Lists the files of these folders beside the database. */
  uploads?: UploadFolders | null;
  encryptor?: SnapshotEncryptor | null;
  fileMode?: number;
}

export interface SnapshotCapture {
  dir: string;
  manifest: SnapshotManifest;
  manifestPath: string;
  paths: { [role in SnapshotFileRole]?: string };
}

export class SqliteSnapshot {
  static readonly manifestName = "manifest.json";
  static readonly stagingPrefix = ".capture-";
  static readonly uploadsName = "uploads.jsonl";
  static staleAfterMs = 60 * 60 * 1000;
  static readonly #stagingName = /^\.capture-([0-9a-f]{8})\.(\d+)\.([0-9a-z]+)-/;

  static fileMode(value = process.env.AKAN_OPS_SNAPSHOT_FILE_MODE) {
    return envOctalMode("AKAN_OPS_SNAPSHOT_FILE_MODE", {
      value,
      warn: (message) => process.stderr.write(`${message}\n`),
    });
  }

  //? A restarted container's server is PID 1 again, and another host's PIDs mean nothing here: the name says whose it is.
  static stagingOwner(host = hostname(), pid = process.pid, startedAt = performance.timeOrigin) {
    const hostKey = createHash("sha256").update(host).digest("hex").slice(0, 8);
    return `${SqliteSnapshot.stagingPrefix}${hostKey}.${pid}.${Math.floor(startedAt).toString(36)}`;
  }

  //* Staged privately and renamed whole, so an `<id>/` is always complete; a killed capture's copy is left for `sweep`.
  static async capture({
    id,
    dir,
    sources,
    includeSolid = false,
    uploads = null,
    encryptor = null,
    fileMode = SqliteSnapshot.fileMode(),
  }: SnapshotCaptureOptions): Promise<SnapshotCapture> {
    if (!OpsJobs.idPattern.test(id)) throw new SnapshotCaptureError("invalidId", `Invalid snapshot id "${id}"`);
    const { appName, environment, databaseMode } = getEnv();
    if (databaseMode === "cluster" || !databaseMode)
      throw new SnapshotCaptureError(
        "unsupportedDatabaseMode",
        `Snapshots support SQLite database modes only, not "${databaseMode ?? "unknown"}"`,
      );
    const targetDir = path.join(dir, id);
    if (existsSync(targetDir))
      throw new SnapshotCaptureError("alreadyExists", `Snapshot ${id} already exists at ${targetDir}`);
    await mkdir(dir, { recursive: true });
    await SqliteSnapshot.sweep(dir);
    const staging = await mkdtemp(path.join(dir, `${SqliteSnapshot.stagingOwner()}-`));
    try {
      const roles: [SnapshotFileRole, string][] = [["main", sources.main]];
      if (includeSolid && sources.solid) roles.push(["solid", sources.solid]);
      const files: SnapshotFile[] = [];
      const integrity: string[] = [];
      const paths: SnapshotCapture["paths"] = {};
      for (const [role, source] of roles) {
        const { file, problems } = await SqliteSnapshot.#captureOne(role, source, staging, encryptor, fileMode);
        files.push(file);
        paths[role] = path.join(targetDir, file.name);
        integrity.push(...problems.map((problem) => `${role}: ${problem}`));
      }
      //? After the database: a file that arrived in between is one too many, where a row without its file is a loss.
      const listed =
        uploads && (await UploadList.exists(uploads))
          ? await SqliteSnapshot.#listUploads(uploads, staging, encryptor, fileMode)
          : null;
      const { akanVersion, buildId } = AppInfo.build();
      const manifest: SnapshotManifest = {
        format: "akan-snapshot/v1",
        id,
        appName,
        environment,
        akanVersion,
        buildId,
        databaseMode,
        createdAt: new Date().toISOString(),
        files,
        ...(listed ? { uploads: listed } : {}),
        integrity: integrity.length ? integrity : "ok",
        encryption: encryptor?.encryption ?? null,
      };
      const manifestFile = path.join(staging, SqliteSnapshot.manifestName);
      await writeFile(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`, { mode: fileMode });
      await SnapshotPack.sync(manifestFile);
      //? mkdtemp made it 0700; a wider file mode also opens the directory to whoever may read the files.
      await chmod(staging, fileMode | ((fileMode & 0o444) >> 2));
      await rename(staging, targetDir);
      return { dir: targetDir, manifest, manifestPath: path.join(targetDir, SqliteSnapshot.manifestName), paths };
    } catch (error) {
      await rm(staging, { recursive: true, force: true });
      throw error;
    }
  }

  static async sweep(dir: string) {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    const staged = entries.filter(
      (entry) => entry.isDirectory() && entry.name.startsWith(SqliteSnapshot.stagingPrefix),
    );
    await Promise.all(
      staged.map(async (entry) => {
        const staging = path.join(dir, entry.name);
        if (await SqliteSnapshot.#abandoned(entry.name, staging))
          await rm(staging, { recursive: true, force: true }).catch(() => undefined);
      }),
    );
  }

  //? Another host's capture is judged by its writes: a capture writes its copy as it goes, and none pauses that long.
  static async #abandoned(name: string, staging: string) {
    const [, hostKey, pid, startedAt] = SqliteSnapshot.#stagingName.exec(name) ?? [];
    const [, ownHost, ownPid, ownStart] = SqliteSnapshot.#stagingName.exec(`${SqliteSnapshot.stagingOwner()}-`) ?? [];
    if (hostKey && hostKey === ownHost) {
      if (pid === ownPid) return startedAt !== ownStart;
      if (!SqliteSnapshot.#alive(Number(pid))) return true;
    }
    return Date.now() - (await SqliteSnapshot.#lastWrite(staging)) > SqliteSnapshot.staleAfterMs;
  }

  static async #lastWrite(staging: string) {
    const names = await readdir(staging).catch(() => []);
    const files = [staging, ...names.map((name) => path.join(staging, name))];
    const stats = await Promise.all(files.map((file) => stat(file).catch(() => null)));
    return Math.max(0, ...stats.map((stats) => stats?.mtimeMs ?? 0));
  }

  static #alive(pid: number) {
    if (!Number.isInteger(pid) || pid <= 0) return false;
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return errorCodeOf(error) === "EPERM";
    }
  }

  static async #captureOne(
    role: SnapshotFileRole,
    source: string,
    dir: string,
    encryptor: SnapshotEncryptor | null,
    fileMode: number,
  ) {
    if (!existsSync(source)) throw new SnapshotCaptureError("databaseMissing", `No ${role} database at ${source}`);
    const baseName = path.basename(source);
    const rawPath = path.join(dir, baseName);
    try {
      SqliteSnapshot.vacuumInto(source, rawPath);
      await chmod(rawPath, 0o600);
      const problems = SqliteSnapshot.integrityProblems(rawPath);
      const packed = await SnapshotPack.write(createReadStream(rawPath), dir, baseName, { encryptor, fileMode });
      const file: SnapshotFile = { role, ...packed };
      return { file, problems };
    } finally {
      await rm(rawPath, { force: true });
    }
  }

  static async #listUploads(
    folders: UploadFolders,
    dir: string,
    encryptor: SnapshotEncryptor | null,
    fileMode: number,
  ): Promise<SnapshotUploads> {
    const totals = { count: 0, totalBytes: 0, unreadable: 0 };
    const lines = async function* () {
      for await (const upload of UploadList.read(folders)) {
        if (upload.sha256 === null) totals.unreadable += 1;
        else totals.count += 1;
        totals.totalBytes += upload.size ?? 0;
        yield Buffer.from(`${JSON.stringify(upload)}\n`);
      }
    };
    const packed = await SnapshotPack.write(Readable.from(lines()), dir, SqliteSnapshot.uploadsName, {
      encryptor,
      fileMode,
    });
    const { count, totalBytes, unreadable } = totals;
    return { ...packed, count, totalBytes, ...(unreadable ? { unreadable } : {}) };
  }

  //* Readonly on purpose: a read-write connection gets SQLITE_MISUSE for VACUUM INTO on a WAL db another process holds.
  static vacuumInto(source: string, target: string) {
    const db = new Database(source, { readonly: true });
    try {
      db.run(`VACUUM INTO '${target.replaceAll("'", "''")}'`);
    } finally {
      db.close();
    }
  }

  static integrityProblems(file: string): string[] {
    const db = new Database(file, { readonly: true });
    try {
      const rows = db.query("PRAGMA integrity_check").all() as { integrity_check: string }[];
      const messages = rows.map((row) => row.integrity_check);
      return messages.length === 1 && messages[0] === "ok" ? [] : messages;
    } finally {
      db.close();
    }
  }
}
