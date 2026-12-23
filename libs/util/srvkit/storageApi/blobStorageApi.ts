import { existsSync } from "node:fs";
import { rename, rm } from "node:fs/promises";
import { isAbsolute, resolve, sep } from "node:path";
import { getEnv } from "akanjs/base";
import { adapt } from "akanjs/service";
import { Err } from "../../lib/dict";
import type { ModulesOptions } from "../../lib/option";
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
    urlPrefix: env((options: ModulesOptions) =>
      getEnv().operationMode === "local"
        ? `http://localhost:${process.env.PORT ?? options.port ?? 8282}/api/localFile/getBlob`
        : "/api/localFile/getBlob",
    ),
  }))
  implements StorageBackend
{
  #localPathToUrl(path: string) {
    return `${this.urlPrefix}/${path}`;
  }
  #resolveFilePath(path: string, access?: "public" | "private") {
    const isPrivate = access ? access === "private" : path.startsWith("private/");
    return BlobStorageApi.#within(isPrivate ? this.privateRoot : this.root, path);
  }
  //? A key is joined under a root on the server's own disk, so `../` or an absolute key would reach any file it can write.
  static #within(root: string, path: string, { allowRoot = false } = {}) {
    const base = resolve(root);
    const target = resolve(base, path);
    const isInside = target.startsWith(`${base}${sep}`) || (allowRoot && target === base);
    if (path.includes("\0") || isAbsolute(path) || !isInside) throw new Err("security.error.storagePathOutsideRoot");
    return target;
  }
  static async #write(filePath: string, body: ReadableStream, onChunk?: (loaded: number) => void) {
    try {
      await writeReadableStreamToFile(filePath, body, { onChunk });
    } catch (error) {
      await rm(filePath, { force: true });
      throw error;
    }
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
    const dir = BlobStorageApi.#within(prefix?.startsWith("private/") ? this.privateRoot : this.root, prefix ?? "", {
      allowRoot: true,
    });
    if (!existsSync(dir)) return [];
    const paths = Array.from(new Bun.Glob("*").scanSync({ cwd: dir, onlyFiles: false }));
    return paths.map((path) => this.#localPathToUrl(path));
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
    await Bun.write(filePath, Bun.file(localPath));
    if (meta) await Bun.write(`${filePath}.meta`, JSON.stringify(meta));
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
      await BlobStorageApi.#write(
        this.#resolveFilePath(path, access),
        body,
        (loaded) => void updateProgress({ loaded }),
      );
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
    const filePath = this.#resolveFilePath(path, access);
    let size = 0;
    const countedBody = body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          size += chunk.length;
          controller.enqueue(chunk);
        },
      }),
    );
    await BlobStorageApi.#write(filePath, countedBody);
    return { url: this.#localPathToUrl(path), size };
  }
  async saveData({ path, localPath, renamePath }: DownloadRequest): Promise<LocalFilePath> {
    const data = await this.readData(path);
    await writeReadableStreamToFile(localPath, data);
    if (renamePath) await rename(localPath, renamePath);
    return { localPath: renamePath ?? localPath };
  }
  async copyData({ copyPath, pastePath, host }: CopyRequest) {
    await Bun.write(
      BlobStorageApi.#within(this.root, pastePath),
      Bun.file(BlobStorageApi.#within(this.root, copyPath)),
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
      if (!url.startsWith(basePath)) throw new Err("util.error.invalidBaseUrlForDelete");
      const path = url.replace(basePath, "");
      return await this.deleteDataByPath(path);
    } catch (error) {
      this.logger.warn(`deleteData failed: ${error}`);
      return false;
    }
  }
}
