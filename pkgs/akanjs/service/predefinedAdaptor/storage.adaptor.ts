import { randomUUID } from "node:crypto";
import { renameSync } from "node:fs";
import { copyFile, mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { dirname, isAbsolute, parse, relative, resolve, sep } from "node:path";
import { AkanError, getApiPrefix, getEnv } from "akanjs/base";
import { adapt } from "../adapt";
import { AgentRelayFiles } from "../agentRelayFiles";
import { DirectoryNotWritableError } from "./directoryNotWritableError";

export interface DownloadRequest {
  path: string;
  localPath: string;
  renamePath?: string;
}
export interface LocalFilePath {
  localPath: string;
}
export interface UploadRequest {
  path: string;
  localPath: string;
  meta?: { [key: string]: string };
  rename?: string;
  host?: string;
  access?: "public" | "private";
}
export interface CopyRequest {
  bucket: string;
  copyPath: string;
  pastePath: string;
  filename: string;
  host?: string;
}
export interface UploadFromStreamRequest {
  path: string;
  body: ReadableStream;
  mimetype: string;
  root?: string;
  access?: "public" | "private";
  updateProgress: (progress: { loaded?: number; total?: number; part?: number }) => void;
  uploadSuccess: (url: string) => void;
  /** Called when the body or the storage broke off; the key then holds what it held before. */
  uploadFail?: (error: unknown) => void;
}
export interface UploadProgress {
  loaded?: number;
  total?: number;
  part?: number;
}

export interface StorageAdaptor {
  readData(path: string): Promise<ReadableStream>;
  readDataAsJson<T>(path: string): Promise<T>;
  /** The address of every file directly under `prefix`, as an upload answered it and `deleteData` takes it. */
  getDataList(prefix?: string): Promise<string[]>;
  uploadDataFromLocal(request: UploadRequest): Promise<string>;
  uploadDataFromStream(request: UploadFromStreamRequest): void;
  saveData(request: DownloadRequest): Promise<LocalFilePath>;
  copyData(request: CopyRequest): Promise<string>;
  /** `false` when nothing was deleted. */
  deleteData(url: string): Promise<boolean>;
  deleteDataByPath(path: string): Promise<boolean>;
  /**
   * Absolute path of a stored key on this machine's disk. `null` means the key is refused (rooted, NUL, or outside
   * its root): reject the request, never fall back to `readData` for it. The method is absent on an adaptor that
   * keeps no local files. Without `access`, a `private/` key resolves under the private root, so a caller serving
   * an untrusted key passes `access: "public"`.
   */
  resolveLocalPath?(path: string, access?: "public" | "private"): string | null;
}

export interface BlobStorageOptions {
  blobStorage?: { baseDir?: string; privateBaseDir?: string; urlPrefix?: string };
}

export class BlobStorage
  extends adapt("blobStorage", ({ env }) => ({
    root: env(
      ({ blobStorage = { baseDir: "local" } }: BlobStorageOptions) =>
        `${process.env.AKAN_WORKSPACE_ROOT ?? "."}/${blobStorage.baseDir ?? "local"}/${getEnv().appName}/backend`,
    ),
    privateRoot: env(
      ({ blobStorage = { privateBaseDir: "local" } }: BlobStorageOptions) =>
        `${process.env.AKAN_WORKSPACE_ROOT ?? "."}/${blobStorage.privateBaseDir ?? "local"}/${getEnv().appName}/server-private`,
    ),
    // A moved prefix applies to new writes only: a blob URL is stored on the row that references it.
    urlPrefix: env(
      ({ blobStorage }: BlobStorageOptions) => blobStorage?.urlPrefix ?? `${getApiPrefix()}/localFile/getBlob`,
    ),
  }))
  implements StorageAdaptor
{
  /** Throws for a deployed `multiple`/`cluster` app on local disk unless `AKAN_STORAGE_SHARED=true` marks it shared. */
  static assertShared(storage: string) {
    const { databaseMode, environment, operationMode } = getEnv();
    if (!databaseMode || databaseMode === "single" || environment === "local" || operationMode === "local") return;
    if (["1", "true"].includes(process.env.AKAN_STORAGE_SHARED ?? "")) return;
    throw new AkanError(
      "storageNotShared",
      `${storage} keeps files on this instance's own disk, which the other instances of a ${databaseMode} deployment cannot read. Configure object storage, or mount one volume on every instance and set AKAN_STORAGE_SHARED=true.`,
    );
  }
  static readonly #abandonedAfterMs = 60 * 60 * 1000;
  static readonly #sweptAt = new Map<string, number>();
  /**
   * Hands `write` a path of its own under `root` and moves the file to `filePath` once it is whole, so a write that
   * breaks off leaves `filePath` as it was.
   */
  static async writeWhole<T>(root: string, filePath: string, write: (partPath: string) => Promise<T>): Promise<T> {
    //? Listings skip a name that starts with a dot.
    const partDir = resolve(root, ".uploading");
    await BlobStorage.#removeAbandoned(partDir);
    const partPath = resolve(partDir, randomUUID());
    try {
      const written = await write(partPath);
      await BlobStorage.#move(partPath, resolve(filePath));
      return written;
    } catch (error) {
      await BlobStorage.#discard(partPath);
      throw error;
    }
  }
  /** `writeWhole` with the bytes of a file on this machine's disk. */
  static async copyWhole(root: string, filePath: string, sourcePath: string) {
    await BlobStorage.writeWhole(root, filePath, async (partPath) => {
      await mkdir(dirname(partPath), { recursive: true });
      //? Not Bun.write: on Windows a copy that failed there is not always reported.
      await copyFile(sourcePath, partPath);
    });
  }
  static async #discard(partPath: string) {
    await rm(partPath, { force: true }).catch(() => undefined);
  }
  static async #move(partPath: string, filePath: string) {
    await mkdir(dirname(filePath), { recursive: true });
    try {
      await rename(partPath, filePath);
    } catch (error) {
      //? A folder of the root may be a mount of its own, which no rename reaches: the file is copied over there first.
      const isBeside = dirname(dirname(partPath)) === dirname(filePath);
      if (isBeside || (error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
      await BlobStorage.copyWhole(dirname(filePath), filePath, partPath);
      await BlobStorage.#discard(partPath);
    }
  }
  //? A stopped server leaves its parts behind, and the servers of a shared volume see each other's: only age tells.
  static async #removeAbandoned(partDir: string) {
    const now = Date.now();
    if (now - (BlobStorage.#sweptAt.get(partDir) ?? 0) < BlobStorage.#abandonedAfterMs) return;
    BlobStorage.#sweptAt.set(partDir, now);
    for (const name of await readdir(partDir).catch(() => [])) {
      const partPath = resolve(partDir, name);
      const part = await stat(partPath).catch(() => null);
      if (part && now - part.mtimeMs > BlobStorage.#abandonedAfterMs) await BlobStorage.#discard(partPath);
    }
  }
  override onInit() {
    DirectoryNotWritableError.assert(this.root);
    DirectoryNotWritableError.assert(this.privateRoot);
    AgentRelayFiles.declareStorage(this.urlPrefix);
  }
  #localPathToUrl(path: string) {
    return `${this.urlPrefix}/${path}`;
  }
  #filePathOf(path: string, access?: "public" | "private") {
    const filePath = this.resolveLocalPath(path, access);
    if (!filePath)
      throw new AkanError("invalidStorageKey", `Storage key is outside the storage root: ${JSON.stringify(path)}`, {
        statusCode: 400,
      });
    return filePath;
  }
  #baseOf(path: string, access?: "public" | "private") {
    const isPrivate = access ? access === "private" : path.startsWith("private/");
    return resolve(isPrivate ? this.privateRoot : this.root);
  }
  resolveLocalPath(path: string, access?: "public" | "private") {
    // A key is always joined under the root (`${root}/${path}`), so a rooted one (`/x`, `C:x`) names another file.
    if (path.includes("\0") || parse(path).root) return null;
    const base = this.#baseOf(path, access);
    const target = resolve(base, path);
    //? `relative` rather than a prefix check: it holds for either separator, so a Windows desktop server is covered.
    const within = relative(base, target);
    if (!within || within === ".." || within.startsWith(`..${sep}`) || isAbsolute(within)) return null;
    return target;
  }
  async readData(path: string): Promise<ReadableStream> {
    const filePath = this.#filePathOf(path);
    return Bun.file(filePath).stream();
  }
  async readDataAsJson<T>(path: string) {
    const filePath = this.#filePathOf(path);
    return Bun.file(filePath).json() as T;
  }
  async getDataList(prefix?: string) {
    const root = resolve(this.root);
    const dir = prefix ? this.#filePathOf(prefix, "public") : root;
    const names = Array.from(new Bun.Glob("*").scanSync({ cwd: dir, followSymlinks: true }));
    return names.map((name) => this.#localPathToUrl(relative(root, resolve(dir, name)).replaceAll(sep, "/")));
  }
  async uploadDataFromLocal({ path, localPath, meta, access = "public" }: UploadRequest) {
    BlobStorage.assertShared("BlobStorage");
    const filePath = this.#filePathOf(path, access);
    const base = this.#baseOf(path, access);
    await BlobStorage.copyWhole(base, filePath, localPath);
    if (meta)
      await BlobStorage.writeWhole(base, `${filePath}.meta`, (partPath) => Bun.write(partPath, JSON.stringify(meta)));
    return this.#localPathToUrl(path);
  }
  async uploadDataFromStream({
    path,
    body,
    mimetype,
    updateProgress,
    uploadSuccess,
    uploadFail,
    access = "public",
  }: UploadFromStreamRequest) {
    BlobStorage.assertShared("BlobStorage");
    try {
      const filePath = this.#filePathOf(path, access);
      await BlobStorage.writeWhole(this.#baseOf(path, access), filePath, async (partPath) => {
        await Bun.write(partPath, new Response(body));
      });
      uploadSuccess(this.#localPathToUrl(path));
    } catch (error) {
      this.logger.error(error instanceof Error ? error.message : String(error));
      uploadFail?.(error);
    }
  }
  async saveData({ path, localPath, renamePath }: DownloadRequest): Promise<LocalFilePath> {
    const data = await this.readData(path);
    await Bun.write(localPath, new Response(data));
    if (renamePath) renameSync(localPath, renamePath);
    return { localPath: renamePath ?? localPath };
  }
  async copyData({ copyPath, pastePath, host }: CopyRequest) {
    BlobStorage.assertShared("BlobStorage");
    const sourcePath = this.#filePathOf(copyPath, "public");
    await BlobStorage.copyWhole(this.#baseOf(pastePath, "public"), this.#filePathOf(pastePath, "public"), sourcePath);
    return pastePath;
  }
  async deleteDataByPath(path: string) {
    try {
      await Bun.file(this.#filePathOf(path)).delete();
      return true;
    } catch (error) {
      this.logger.error(error instanceof Error ? error.message : "Unknown error");
      return false;
    }
  }
  async deleteData(url: string) {
    try {
      const basePath = this.#localPathToUrl("");
      if (!url.startsWith(basePath))
        throw new AkanError("invalidStorageKey", "Invalid Base URL, Unable to delete data", { statusCode: 400 });
      const path = url.replace(basePath, "");
      return await this.deleteDataByPath(path);
    } catch (error) {
      this.logger.error(error instanceof Error ? error.message : "Unknown error");
      return false;
    }
  }
}
