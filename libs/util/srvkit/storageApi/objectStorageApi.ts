import type { CloudFrontClient } from "@aws-sdk/client-cloudfront";
import { Logger } from "akanjs/common";
import { S3Client } from "bun";
import { Err } from "../../lib/dict";
import { ensureReadableStreamReady } from "./ensureReadableStreamReady";
import type { ObjectStorageOptions } from "./objectStorageApi.helper";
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

type CloudFrontSdk = typeof import("@aws-sdk/client-cloudfront");

let cloudFrontLoad: Promise<CloudFrontSdk> | null = null;

function loadCloudFront(): Promise<CloudFrontSdk> {
  cloudFrontLoad ??= import("@aws-sdk/client-cloudfront");
  return cloudFrontLoad;
}

export class ObjectStorageApi implements StorageBackend {
  readonly logger = new Logger("ObjectStorageApi");
  readonly root: string;
  readonly bucket: string;
  readonly urlPrefix: string;
  readonly service: "s3" | "minio" | "r2" | "naver" | (string & {});
  readonly #s3: S3Client;
  #cloudFrontLoad: Promise<CloudFrontClient> | null = null;
  readonly distributionId: string | null = null;
  readonly host: string | null;
  readonly region: string;
  readonly endpoint: string | undefined;
  constructor(appName: string, options: ObjectStorageOptions) {
    this.root = `${appName}/backend`;
    this.host = options.host;
    this.bucket = options.bucket;
    this.service = options.service;
    this.region = options.region;
    this.endpoint = options.endpoint;
    const endpoint =
      this.service === "s3"
        ? undefined
        : this.service === "r2"
          ? options.region
          : this.service === "naver"
            ? "https://kr.object.ncloudstorage.com"
            : this.service === "minio"
              ? (this.endpoint ?? "http://localhost:9000")
              : options.endpoint;
    if (!endpoint && this.service !== "s3") throw new Err("util.error.invalidServiceType");
    this.#s3 = new S3Client({
      accessKeyId: options.accessKey,
      secretAccessKey: options.secretAccessKey,
      bucket: options.bucket,
      region: this.service === "r2" ? "auto" : options.region,
      ...(endpoint ? { endpoint } : {}),
    });
    this.distributionId = options.distributionId;
    const protocol = options.protocol ?? (this.host === "localhost" ? "http" : "https");
    this.urlPrefix = this.host
      ? this.service === "minio"
        ? `${protocol}://${this.host}/${this.bucket}`
        : `${protocol}://${this.host}`
      : `${protocol}://${this.bucket}.s3.${this.region}.amazonaws.com`;
  }
  async readData(path: string) {
    const Key = `${this.root}/${path}`;
    return this.#s3.file(Key).stream();
  }
  async readReadyData(path: string) {
    const stream = (await this.readData(path)) as ReadableStream<Uint8Array>;
    return await ensureReadableStreamReady(stream);
  }
  async readDataAsJson<T>(path: string) {
    const Key = `${this.root}/${path}`;
    return (await this.#s3.file(Key).json()) as T;
  }
  async getDataList(prefix?: string) {
    const fullPrefix = `${this.root}${prefix ? `/${prefix}` : ""}`;
    const allKeys: string[] = [];
    let startAfter: string | undefined;
    let hasNextPage = true;
    while (hasNextPage) {
      const result = await this.#s3.list({ prefix: fullPrefix, startAfter });
      if (result.contents) {
        for (const obj of result.contents) {
          allKeys.push(obj.key ?? "");
        }
      }
      hasNextPage = Boolean(result.isTruncated && result.contents?.length);
      if (hasNextPage) startAfter = result.contents?.at(-1)?.key;
    }
    return allKeys;
  }
  async listObjects(prefix?: string) {
    const fullPrefix = `${this.root}/${prefix ?? ""}`;
    const objects: StoredObject[] = [];
    let continuationToken: string | undefined;
    do {
      const result = await this.#s3.list({ prefix: fullPrefix, continuationToken });
      for (const object of result.contents ?? []) {
        if (!object.key.startsWith(`${this.root}/`) || object.key.endsWith("/")) continue;
        objects.push({
          path: object.key.slice(this.root.length + 1),
          size: object.size ?? 0,
          lastModified: new Date(object.lastModified ?? Date.now()),
        });
      }
      continuationToken = result.isTruncated ? result.nextContinuationToken : undefined;
    } while (continuationToken);
    return objects;
  }
  async uploadDataFromLocal({ path, localPath, mimetype, meta, access = "public" }: UploadRequest) {
    const Key = `${this.root}/${path}`;
    await this.#s3.file(Key).write(Bun.file(localPath), {
      type: mimetype ?? this.#getContentType(path),
      ...this.#getAclOption(access),
    });
    return `${this.urlPrefix}/${Key}`;
  }
  uploadDataFromStream({
    path,
    body,
    mimetype,
    updateProgress,
    uploadSuccess,
    access = "public",
  }: UploadFromStreamRequest) {
    const Key = this.service === "minio" ? `${path.split("/").at(-1)}` : `${this.root}/${path}`;
    const writer = this.#s3.file(Key).writer({
      type: mimetype,
      ...this.#getAclOption(access),
      partSize: 5 * 1024 * 1024,
    });
    let loaded = 0;
    const pipe = async () => {
      const reader = body.getReader();
      try {
        let isDone = false;
        while (!isDone) {
          const next = await reader.read();
          isDone = next.done;
          if (next.done) continue;

          writer.write(next.value);
          loaded += next.value.length;
          updateProgress({ loaded });
        }
        await writer.end();
        uploadSuccess(`${this.urlPrefix}/${Key}`);
      } catch (reason) {
        this.logger.error(reason as string);
      }
    };
    pipe();
  }

  async uploadDataFromReadableStream({
    path,
    body,
    mimetype,
    access = "public",
  }: UploadReadableStreamRequest): Promise<UploadResult> {
    const Key = this.service === "minio" ? `${path.split("/").at(-1)}` : `${this.root}/${path}`;
    const writer = this.#s3.file(Key).writer({
      type: mimetype ?? this.#getContentType(path),
      ...this.#getAclOption(access),
      partSize: 5 * 1024 * 1024,
    });
    const reader = body.getReader();
    let size = 0;
    try {
      let isDone = false;
      while (!isDone) {
        const next = await reader.read();
        isDone = next.done;
        if (next.done) continue;

        writer.write(next.value);
        size += next.value.length;
      }
      await writer.end();
    } finally {
      reader.releaseLock();
    }
    return { url: `${this.urlPrefix}/${Key}`, size };
  }

  async saveData({ path, localPath, renamePath }: DownloadRequest): Promise<LocalFilePath> {
    const Key = `${this.root}/${path}`;
    const destPath = renamePath ?? localPath;
    await Bun.write(destPath, await this.#s3.file(Key).arrayBuffer());
    return { localPath: destPath };
  }
  async copyData({ copyPath, pastePath, host }: CopyRequest) {
    const sourceKey = `${this.root}/${copyPath}`;
    const destKey = `${this.root}/${pastePath}`;
    const data = await this.#s3.file(sourceKey).arrayBuffer();
    await this.#s3.file(destKey).write(data, {
      ...(this.service === "s3" ? { acl: "public-read" } : {}),
    });
    return `${this.urlPrefix}/${destKey}`;
  }
  async deleteData(url: string, host?: string) {
    try {
      if (!url.startsWith(this.urlPrefix)) throw new Err("util.error.invalidBaseUrlForDelete");
      const Key = url.replace(`${this.urlPrefix}/`, "");
      await this.#s3.file(Key).delete();
      return true;
    } catch (error) {
      this.logger.warn(`deleteData failed: ${error}`);
      return false;
    }
  }
  async deleteDataByPath(path: string) {
    try {
      const Key = `${this.root}/${path}`;
      await this.#s3.file(Key).delete();
      return true;
    } catch (error) {
      this.logger.warn(`deleteDataByPath failed: ${error}`);
      return false;
    }
  }
  // Only `host` is signed, so the uploader may send any content-type; Bun's `type` option would sign a GET-only
  // response-content-type instead.
  presignUpload(path: string, expiresInSec: number) {
    return this.#s3.file(`${this.root}/${path}`).presign({ method: "PUT", expiresIn: expiresInSec });
  }
  presignDownload(path: string, expiresInSec: number, { filename }: { filename?: string } = {}) {
    return this.#s3.file(`${this.root}/${path}`).presign({
      method: "GET",
      expiresIn: expiresInSec,
      ...(filename ? { contentDisposition: ObjectStorageApi.#attachment(filename) } : {}),
    });
  }
  // The name lands in a signed response header, so quotes, backslashes and control characters (CR/LF) are dropped
  // to rule out header injection, and a non-ASCII name travels RFC 5987-encoded beside an ASCII fallback.
  static #attachment(filename: string) {
    const name = Array.from(filename)
      .filter((char) => char >= " " && char !== "\u007f" && char !== '"' && char !== "\\")
      .join("");
    const ascii = Array.from(name, (char) => (char <= "~" ? char : "_")).join("");
    if (ascii === name) return `attachment; filename="${ascii}"`;
    const encoded = encodeURIComponent(name).replace(
      /['()*]/g,
      (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
    );
    return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
  }
  // Listed, not stat()ed: R2 answers HEAD for a compressible type (application/json) gzip-encoded with no
  // Content-Length, so stat() reports 0 for an object that is there.
  async getDataSize(path: string) {
    const Key = `${this.root}/${path}`;
    const result = await this.#s3.list({ prefix: Key, maxKeys: 1 });
    return result.contents?.find((object) => object.key === Key)?.size ?? null;
  }
  #getCloudFront(): Promise<CloudFrontClient> {
    this.#cloudFrontLoad ??= loadCloudFront().then(({ CloudFrontClient }) => new CloudFrontClient());
    return this.#cloudFrontLoad;
  }
  async invalidateObjects(keys: string[]) {
    if (!this.distributionId) throw new Err("util.error.cloudFrontNotInitialized");
    const { CreateInvalidationCommand } = await loadCloudFront();
    const cloudFront = await this.#getCloudFront();
    await cloudFront.send(
      new CreateInvalidationCommand({
        DistributionId: this.distributionId,
        InvalidationBatch: {
          Paths: {
            Quantity: keys.length,
            Items: keys.map((key) => `${this.root}/${key}`),
          },
          CallerReference: Date.now().toString(),
        },
      }),
    );
  }
  async makePublic(path: string) {
    const Key = `${this.root}/${path}`;
    const file = this.#s3.file(Key);
    const data = await file.arrayBuffer();
    await file.write(data, { acl: "public-read" });
    return true;
  }
  async makePrivate(path: string) {
    const Key = `${this.root}/${path}`;
    const file = this.#s3.file(Key);
    const data = await file.arrayBuffer();
    await file.write(data, { acl: "private" });
    return true;
  }
  #getAclOption(access: "public" | "private"): { acl?: "private" | "public-read" } {
    if (this.service === "r2") return {};
    return { acl: access === "private" ? "private" : "public-read" };
  }
  #getContentType(path: string) {
    const dirs = path.split("/");
    const filename = dirs.at(-1) ?? "";
    return filename.includes(".png")
      ? "image/png"
      : filename.includes(".jpg")
        ? "image/jpeg"
        : filename.includes(".json")
          ? "application/json"
          : undefined;
  }
}
