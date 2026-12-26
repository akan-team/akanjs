import { getEnv } from "akanjs/base";
import { adapt, AgentRelayFiles, BlobStorage } from "akanjs/service";
import { Err } from "../../lib/dict";
import type { ModulesOptions } from "../../lib/option";
import { SignalTestHarness } from "../signalTestHarness";
import { BlobStorageApi } from "./blobStorageApi";
import { ObjectStorageApi } from "./objectStorageApi";
import type {
  CopyRequest,
  DownloadRequest,
  StorageBackend,
  UploadFromStreamRequest,
  UploadReadableStreamRequest,
  UploadRequest,
} from "./type";

export class StorageApi
  extends adapt("storageApi", ({ env, plug }) => ({
    // A closed-network kit has no route to the object store, and CI replaces an app's env file with its own, so the
    // deployment's STORAGE_MODE=local is what keeps its files on the local blob storage whatever the env configures.
    // The signal-test harness boots env files that name the production bucket, so it never reaches object storage.
    objectStorageOptions: env((options: ModulesOptions) =>
      process.env.STORAGE_MODE === "local" || SignalTestHarness.isRunning() ? undefined : options.objectStorage,
    ),
    privateStorageOptions: env((options: ModulesOptions) =>
      process.env.STORAGE_MODE === "local" || SignalTestHarness.isRunning() ? undefined : options.privateStorage,
    ),
    blobStorageApi: plug(BlobStorageApi),
  }))
  implements StorageBackend
{
  #storage: StorageBackend | null = null;
  #privateStorage: StorageBackend | null = null;

  override onInit() {
    if (!this.objectStorageOptions) {
      BlobStorage.assertShared("Without `objectStorage`, libs/util storage");
      return;
    }
    const urlPrefix = ObjectStorageApi.urlPrefixOf(this.objectStorageOptions);
    AgentRelayFiles.declareStorage(urlPrefix);
    //? A delivery host that is the app's own too names files by their folder alone, never as a whole host.
    AgentRelayFiles.declareStorage(`${urlPrefix}/${ObjectStorageApi.rootOf(getEnv().appName)}`);
  }

  get #backend(): StorageBackend {
    this.#storage ??= this.objectStorageOptions
      ? new ObjectStorageApi(getEnv().appName, this.objectStorageOptions)
      : this.blobStorageApi;
    return this.#storage;
  }

  // On R2/S3 access control is bucket-level (R2 ignores per-object ACL), so private files must live in a
  // separate bucket that has NO public access configured.
  get #privateBackend(): StorageBackend {
    if (this.privateStorageOptions) {
      this.#privateStorage ??= new ObjectStorageApi(getEnv().appName, this.privateStorageOptions);
      return this.#privateStorage;
    }
    if (this.objectStorageOptions)
      throw new Err("util.error.adaptorNotConfigured", { adaptor: "StorageApi", option: "privateStorage" });
    return this.blobStorageApi;
  }

  /** Whether a private file has somewhere to go: a bucket of its own, or this server's disk when no bucket is set. */
  get hasPrivateStorage() {
    return !!this.privateStorageOptions || !this.objectStorageOptions;
  }

  #route(path: string, access?: "public" | "private") {
    return access === "private" || path.startsWith("private/") ? this.#privateBackend : this.#backend;
  }

  get root() {
    return this.#backend.root;
  }
  get urlPrefix() {
    return this.#backend.urlPrefix;
  }
  readData(path: string) {
    return this.#route(path).readData(path);
  }
  readReadyData(path: string) {
    return this.#route(path).readReadyData(path);
  }
  readDataAsJson<T>(path: string) {
    return this.#route(path).readDataAsJson<T>(path);
  }
  getDataList(prefix?: string) {
    return this.#route(prefix ?? "").getDataList(prefix);
  }
  listObjects(prefix?: string) {
    return this.#route(prefix ?? "").listObjects(prefix);
  }
  uploadDataFromLocal(request: UploadRequest) {
    return this.#route(request.path, request.access).uploadDataFromLocal(request);
  }
  uploadDataFromStream(request: UploadFromStreamRequest) {
    return this.#route(request.path, request.access).uploadDataFromStream(request);
  }
  uploadDataFromReadableStream(request: UploadReadableStreamRequest) {
    return this.#route(request.path, request.access).uploadDataFromReadableStream(request);
  }
  saveData(request: DownloadRequest) {
    return this.#route(request.path).saveData(request);
  }
  async copyData(request: CopyRequest) {
    const { copyPath, pastePath } = request;
    BlobStorageApi.assertStaysPrivate(request);
    const source = this.#route(copyPath);
    const target = this.#route(pastePath);
    if (source === target) return await target.copyData(request);
    const mimetype = source instanceof ObjectStorageApi ? await source.getDataType(copyPath) : undefined;
    const body = await source.readReadyData(copyPath);
    return (await target.uploadDataFromReadableStream({ path: pastePath, body, mimetype, access: "private" })).url;
  }
  deleteData(url: string) {
    return this.#backend.deleteData(url);
  }
  deleteDataByPath(path: string) {
    return this.#route(path).deleteDataByPath(path);
  }
  presignUpload(path: string, expiresInSec: number) {
    return this.#route(path).presignUpload(path, expiresInSec);
  }
  presignDownload(path: string, expiresInSec: number, opts?: { filename?: string }) {
    return this.#route(path).presignDownload(path, expiresInSec, opts);
  }
  getDataSize(path: string) {
    return this.#route(path).getDataSize(path);
  }
}
