import { existsSync } from "node:fs";
import { rename } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { getEnv } from "akanjs/base";
import { StoredFileUrl } from "akanjs/common";
import { adapt, BlobStorage } from "akanjs/service";
import { Err } from "../../lib/dict";
import { SignalTestHarness } from "../signalTestHarness";
import { ensureReadableStreamReady } from "./ensureReadableStreamReady";
import type {
  CopyRequest,
  DownloadRequest,
  LocalFilePath,
  StorageBackend,
  StoredObject,
  UploadFromStreamRequest,
  UploadReadableStreamRequest,
  UploadRequest,
  UploadResult,
} from "./type";
import { writeReadableStreamToFile } from "./writeReadableStreamToFile";

const localDir = () =>
  SignalTestHarness.isRunning() ? SignalTestHarness.scratchDir() : `${process.env.AKAN_WORKSPACE_ROOT ?? "."}/local`;

export class BlobStorageApi
  extends adapt("blobStorageApi", ({ env }) => ({
    root: env(() => `${localDir()}/${getEnv().appName}/backend`),
    privateRoot: env(() => `${localDir()}/${getEnv().appName}/server-private`),
    urlPrefix: env(() => StoredFileUrl.prefix),
  }))
  implements StorageBackend
{
  #localPathToUrl(path: string) {
    return `${this.urlPrefix}/${path}`;
  }
  #rootOf(path: string, access?: "public" | "private") {
    const isPrivate = access ? access === "private" : path.startsWith("private/");
    return resolve(isPrivate ? this.privateRoot : this.root);
  }
  #resolveFilePath(path: string, access?: "public" | "private") {
    return BlobStorageApi.#within(this.#rootOf(path, access), path);
  }
  //? A key is joined under a root on the server's own disk, so `../` or an absolute key would reach any file it can write.
  static #within(root: string, path: string, { allowRoot = false } = {}) {
    const base = resolve(root);
    const target = resolve(base, path);
    const isInside = target.startsWith(`${base}${sep}`) || (allowRoot && target === base);
    if (path.includes("\0") || isAbsolute(path) || !isInside) throw new Err("security.error.storagePathOutsideRoot");
    return target;
  }
  async #write(
    { path, body, access }: Pick<UploadReadableStreamRequest, "path" | "body" | "access">,
    onChunk?: (loaded: number) => void,
  ) {
    const filePath = this.#resolveFilePath(path, access);
    return await BlobStorage.writeWhole(
      this.#rootOf(path, access),
      filePath,
      async (partPath) => await writeReadableStreamToFile(partPath, body, { onChunk }),
    );
  }
  async readData(path: string): Promise<ReadableStream> {
    const filePath = this.#resolveFilePath(path);
    return Bun.file(filePath).stream();
  }
  async readReadyData(path: string) {
    const stream = (await this.readData(path)) as ReadableStream<Uint8Array>;
    return await ensureReadableStreamReady(stream);
  }
  async readDataAsJson<T>(path: string) {
    const filePath = this.#resolveFilePath(path);
    return Bun.file(filePath).json() as T;
  }
  async getDataList(prefix?: string) {
    const base = this.#rootOf(prefix ?? "");
    const dir = BlobStorageApi.#within(base, prefix ?? "", { allowRoot: true });
    if (!existsSync(dir)) return [];
    const names = Array.from(new Bun.Glob("*").scanSync({ cwd: dir, followSymlinks: true }));
    return names.map((name) => this.#localPathToUrl(relative(base, resolve(dir, name)).replaceAll(sep, "/")));
  }
  async listObjects(prefix = "") {
    const base = resolve(prefix.startsWith("private/") ? this.privateRoot : this.root);
    BlobStorageApi.#within(base, prefix, { allowRoot: true });
    const dirPrefix = prefix.slice(0, Math.max(prefix.lastIndexOf("/"), 0));
    const dir = BlobStorageApi.#within(base, dirPrefix, { allowRoot: true });
    if (!existsSync(dir)) return [];
    const objects: StoredObject[] = [];
    for (const relative of new Bun.Glob("**/*").scanSync({ cwd: dir, onlyFiles: true })) {
      const path = (dirPrefix ? `${dirPrefix}/${relative}` : relative).replaceAll(sep, "/");
      if (!path.startsWith(prefix)) continue;
      const file = Bun.file(resolve(base, path));
      objects.push({ path, size: file.size, lastModified: new Date(file.lastModified) });
    }
    return objects;
  }
  async uploadDataFromLocal({ path, localPath, meta, access = "public" }: UploadRequest) {
    const filePath = this.#resolveFilePath(path, access);
    const root = this.#rootOf(path, access);
    await BlobStorage.copyWhole(root, filePath, localPath);
    if (meta)
      await BlobStorage.writeWhole(root, `${filePath}.meta`, (partPath) => Bun.write(partPath, JSON.stringify(meta)));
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
    try {
      await this.#write({ path, body, access }, (loaded) => void updateProgress({ loaded }));
      await uploadSuccess(this.#localPathToUrl(path));
    } catch (error) {
      this.logger.error(error instanceof Error ? error.message : String(error));
      await uploadFail?.(error);
    }
  }
  async uploadDataFromReadableStream({
    path,
    body,
    access = "public",
  }: UploadReadableStreamRequest): Promise<UploadResult> {
    const size = await this.#write({ path, body, access });
    return { url: this.#localPathToUrl(path), size };
  }
  async saveData({ path, localPath, renamePath }: DownloadRequest): Promise<LocalFilePath> {
    const data = await this.readData(path);
    await writeReadableStreamToFile(localPath, data);
    if (renamePath) await rename(localPath, renamePath);
    return { localPath: renamePath ?? localPath };
  }
  //? Security: a public store opens whatever it holds, so a private file never goes there by a copy.
  static assertStaysPrivate({ copyPath, pastePath }: Pick<CopyRequest, "copyPath" | "pastePath">) {
    if (copyPath.startsWith("private/") && !pastePath.startsWith("private/"))
      throw new Err("util.error.privateCopyToPublic");
  }
  async copyData({ copyPath, pastePath }: CopyRequest) {
    BlobStorageApi.assertStaysPrivate({ copyPath, pastePath });
    await BlobStorage.copyWhole(
      this.#rootOf(pastePath),
      this.#resolveFilePath(pastePath),
      this.#resolveFilePath(copyPath),
    );
    return pastePath;
  }
  async deleteDataByPath(path: string) {
    try {
      await Bun.file(this.#resolveFilePath(path)).delete();
      return true;
    } catch (error) {
      this.logger.warn(`deleteDataByPath failed: ${error}`);
      return false;
    }
  }
  presignDownload(_path: string, _expiresInSec: number, _opts?: { filename?: string }) {
    return null;
  }
  presignUpload(_path: string, _expiresInSec: number) {
    return null;
  }
  async getDataSize(path: string) {
    const file = Bun.file(this.#resolveFilePath(path));
    return (await file.exists()) ? file.size : null;
  }
  async deleteData(url: string) {
    try {
      const basePath = this.#localPathToUrl("");
      const storedUrl = StoredFileUrl.pathOf(url) ?? url;
      if (!storedUrl.startsWith(basePath)) throw new Err("util.error.invalidBaseUrlForDelete");
      const path = storedUrl.replace(basePath, "");
      return await this.deleteDataByPath(path);
    } catch (error) {
      this.logger.warn(`deleteData failed: ${error}`);
      return false;
    }
  }
}
