import { rename, rm } from "node:fs/promises";
import { Logger } from "akanjs/common";
import { outsideCall } from "akanjs/server";
import { S3Client } from "bun";
import { Err } from "../../lib/dict";
import { AwsSigner } from "./awsSigner";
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
import { writeReadableStreamToFile } from "./writeReadableStreamToFile";

export class ObjectStorageApi implements StorageBackend {
  static readonly #quietMs = 20_000;
  //? The server copies up to 5 GB before it answers, and some of them say nothing until then.
  static readonly #copyMs = 300_000;
  //? CloudFront belongs to no region: one address and one signing region serve all of a part of AWS.
  static readonly #edges = {
    world: { origin: "https://cloudfront.amazonaws.com", region: "us-east-1" },
    china: { origin: "https://cloudfront.cn-northwest-1.amazonaws.com.cn", region: "cn-northwest-1" },
    sovereignEurope: { origin: "https://cloudfront.amazonaws.eu", region: "eusc-de-east-1" },
  };
  static readonly #edgeRetryDelaysMs = [100, 500];
  //? CloudFront throttles with a 400, told by its code alone. These are the codes AWS's own client tries again.
  static readonly #passingReasons = [
    "BandwidthLimitExceeded",
    "EC2ThrottledException",
    "LimitExceededException",
    "PriorRequestNotComplete",
    "ProvisionedThroughputExceededException",
    "RequestLimitExceeded",
    "RequestThrottled",
    "RequestThrottledException",
    "RequestTimeout",
    "RequestTimeoutException",
    "SlowDown",
    "ThrottledException",
    "Throttling",
    "ThrottlingException",
    "TimeoutError",
    "TooManyRequestsException",
    "TransactionInProgressException",
  ];
  readonly logger = new Logger("ObjectStorageApi");
  readonly root: string;
  readonly bucket: string;
  readonly urlPrefix: string;
  readonly service: "s3" | "minio" | "r2" | "naver" | (string & {});
  readonly #s3: S3Client;
  readonly #signer: AwsSigner;
  readonly #edge: { origin: string; signer: AwsSigner } | null = null;
  readonly distributionId: string | null = null;
  readonly host: string | null;
  readonly region: string;
  readonly endpoint: string | undefined;
  constructor(appName: string, options: ObjectStorageOptions) {
    this.root = ObjectStorageApi.rootOf(appName);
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
    const region = this.service === "r2" ? "auto" : options.region;
    this.#signer = new AwsSigner({ ...options, region });
    if (options.distributionId) {
      const edge = ObjectStorageApi.#edgeOf(options.region);
      this.#edge = {
        origin: process.env.AWS_ENDPOINT_URL_CLOUDFRONT ?? process.env.AWS_ENDPOINT_URL ?? edge.origin,
        signer: new AwsSigner({ ...options, region: edge.region }, "cloudfront"),
      };
    }
    this.#s3 = new S3Client({
      accessKeyId: options.accessKey,
      secretAccessKey: options.secretAccessKey,
      bucket: options.bucket,
      region,
      ...(endpoint ? { endpoint } : {}),
    });
    this.distributionId = options.distributionId;
    this.urlPrefix = ObjectStorageApi.urlPrefixOf(options);
  }
  static rootOf(appName: string) {
    return `${appName}/backend`;
  }
  static urlPrefixOf({ service, host, bucket, region, protocol }: ObjectStorageOptions) {
    const scheme = protocol ?? (host === "localhost" ? "http" : "https");
    if (!host) return `${scheme}://${bucket}.s3.${region}.amazonaws.com`;
    return service === "minio" ? `${scheme}://${host}/${bucket}` : `${scheme}://${host}`;
  }
  #urlOf(Key: string) {
    return `${this.urlPrefix}/${Key.split("/").map(encodeURIComponent).join("/")}`;
  }
  //? A file that is not there is an answer like any other, not a failure of the storage.
  static async #counted<T>(call: () => Promise<T>): Promise<T> {
    return await outsideCall("storage", call, {
      outcomeOfError: (error) => (ObjectStorageApi.#isMissing(error) ? "ok" : undefined),
    });
  }
  static #isMissing(error: unknown) {
    return error instanceof Err
      ? error.data?.status === 404
      : (error as { code?: unknown } | null)?.code === "NoSuchKey";
  }
  async #answered<T>(call: Promise<T>): Promise<T> {
    return await ObjectStorageApi.#counted(async () => await this.#inTime(call));
  }
  //? Bun's S3 client takes no signal and waits five minutes for a server that says nothing, so what ends is the wait: a
  //? write or a delete may still have been done.
  async #inTime<T>(call: Promise<T>, ms = ObjectStorageApi.#quietMs): Promise<T> {
    const { promise: silence, reject } = Promise.withResolvers<never>();
    const timer = setTimeout(() => reject(ObjectStorageApi.#unanswered(ms)), ms);
    try {
      return await Promise.race([call, silence]);
    } finally {
      clearTimeout(timer);
    }
  }
  static #unanswered(ms: number) {
    return Object.assign(new Err("util.error.storageUnanswered", { seconds: Math.round(ms / 1000) }), {
      cause: new DOMException("The storage said nothing in time.", "TimeoutError"),
    });
  }
  async readData(path: string) {
    const reader = this.#s3.file(`${this.root}/${path}`).stream().getReader();
    let isOpen = false;
    return new ReadableStream<Uint8Array>(
      {
        pull: async (controller) => {
          const read = isOpen ? this.#inTime(reader.read()) : this.#answered(reader.read());
          const next = await read.catch((error: unknown) => {
            void reader.cancel(error).catch(() => undefined);
            throw error;
          });
          isOpen = true;
          if (next.done) controller.close();
          else controller.enqueue(next.value);
        },
        cancel: (reason) => reader.cancel(reason),
      },
      { highWaterMark: 0 },
    );
  }
  async readReadyData(path: string) {
    return await ensureReadableStreamReady(await this.readData(path));
  }
  async readDataAsJson<T>(path: string) {
    return (await new Response(await this.readData(path)).json()) as T;
  }
  async getDataList(prefix = "") {
    const folder = `${this.root}/${prefix}`.replace(/\/*$/, "/");
    const urls: string[] = [];
    let continuationToken: string | undefined;
    do {
      const page = await this.#answered(this.#s3.list({ prefix: folder, delimiter: "/", continuationToken }));
      //? A bucket's console keeps an empty folder as an object named like the folder.
      for (const { key } of page.contents ?? []) if (key !== folder) urls.push(this.#urlOf(key));
      continuationToken = page.isTruncated ? page.nextContinuationToken : undefined;
    } while (continuationToken);
    return urls;
  }
  async listObjects(prefix?: string) {
    const fullPrefix = `${this.root}/${prefix ?? ""}`;
    const objects: StoredObject[] = [];
    let continuationToken: string | undefined;
    do {
      const result = await this.#answered(this.#s3.list({ prefix: fullPrefix, continuationToken }));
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
    await this.#writeStream(Key, Bun.file(localPath).stream(), {
      type: mimetype ?? this.#getContentType(path),
      access,
    });
    return this.#urlOf(Key);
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
    const Key = `${this.root}/${path}`;
    try {
      await this.#writeStream(Key, body, {
        type: mimetype,
        access,
        onChunk: (loaded) => void updateProgress({ loaded }),
      });
      await uploadSuccess(this.#urlOf(Key));
    } catch (error) {
      this.logger.error(error instanceof Error ? error.message : String(error));
      await uploadFail?.(error);
    }
  }

  async uploadDataFromReadableStream({
    path,
    body,
    mimetype,
    access = "public",
  }: UploadReadableStreamRequest): Promise<UploadResult> {
    const Key = `${this.root}/${path}`;
    const size = await this.#writeStream(Key, body, { type: mimetype ?? this.#getContentType(path), access });
    return { url: this.#urlOf(Key), size };
  }

  //? Given the whole stream, Bun reads it no faster than its parts leave and aborts the multipart upload when either
  //? side fails. Its `writer()` takes every byte into memory at once and has no way to abort.
  async #writeStream(
    Key: string,
    body: ReadableStream<Uint8Array>,
    { type, access, onChunk }: { type?: string; access: "public" | "private"; onChunk?: (loaded: number) => void },
  ) {
    const reader = body.getReader();
    const { promise: silence, reject } = Promise.withResolvers<never>();
    let loaded = 0;
    let isCut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    //? Bun asks for more only as a part has left and holds up to 25 MB till then, so a slow line is quiet too: one that
    //? takes 64 KB a second never meets this limit.
    const awaitStorage = (controller: ReadableStreamDefaultController<Uint8Array>) => {
      const ms = ObjectStorageApi.#quietMs + Math.min(loaded, 25 * 1024 * 1024) / 64;
      timer = setTimeout(() => {
        const error = ObjectStorageApi.#unanswered(ms);
        reject(error);
        controller.error(error);
        void reader.cancel(error).catch(() => undefined);
      }, ms);
    };
    const counted = new ReadableStream<Uint8Array>(
      {
        async pull(controller) {
          clearTimeout(timer);
          const next = await reader.read().catch((error: unknown) => {
            isCut = true;
            throw error;
          });
          if (next.done) controller.close();
          else {
            loaded += next.value.length;
            controller.enqueue(next.value);
            onChunk?.(loaded);
          }
          awaitStorage(controller);
        },
        cancel: (reason) => reader.cancel(reason),
      },
      { highWaterMark: 0 },
    );
    const write = this.#s3.file(Key).write(new Response(counted), {
      type,
      ...this.#getAclOption(access),
      partSize: 5 * 1024 * 1024,
    });
    try {
      //? A sender that went away in the middle is not the storage's failure.
      await outsideCall("storage", async () => await Promise.race([write, silence]), {
        outcomeOfError: () => (isCut ? "cancelled" : undefined),
      });
    } finally {
      clearTimeout(timer);
    }
    return loaded;
  }

  async saveData({ path, localPath, renamePath }: DownloadRequest): Promise<LocalFilePath> {
    const destPath = renamePath ?? localPath;
    const partPath = `${destPath}.${crypto.randomUUID()}.part`;
    try {
      await writeReadableStreamToFile(partPath, await this.readData(path));
      await rename(partPath, destPath);
    } catch (error) {
      await rm(partPath, { force: true }).catch(() => undefined);
      throw error;
    }
    return { localPath: destPath };
  }
  async getDataType(path: string) {
    return (await this.#answered(this.#s3.file(`${this.root}/${path}`).stat())).type;
  }
  //? The type goes along by itself and the access does not: the store makes a copy private unless it is told otherwise.
  async copyData({ copyPath, pastePath }: CopyRequest) {
    const sourceKey = `${this.root}/${copyPath}`;
    const destKey = `${this.root}/${pastePath}`;
    const isPublic = await this.#isPublic(sourceKey);
    const headers = {
      "x-amz-copy-source": [this.bucket, ...sourceKey.split("/")].map(encodeURIComponent).join("/"),
      ...(isPublic ? { "x-amz-acl": "public-read" } : {}),
    };
    await this.#request("PUT", destKey, { headers, ms: ObjectStorageApi.#copyMs });
    return this.#urlOf(destKey);
  }
  //? R2 and MinIO open files by bucket, not one by one.
  get #hasObjectAcl() {
    return this.service !== "r2" && this.service !== "minio";
  }
  async #isPublic(Key: string) {
    if (!this.#hasObjectAcl) return false;
    try {
      const acl = await this.#request("GET", Key, { query: "acl" });
      return (acl.match(/<Grant>[\s\S]*?<\/Grant>/g) ?? []).some(
        (grant) => grant.includes("/groups/global/AllUsers") && /<Permission>(READ|FULL_CONTROL)</.test(grant),
      );
    } catch (error) {
      if (error instanceof Err && error.data?.status === 404) throw error;
      //? Security: whoever cannot read the access of a file must not open a copy of it.
      this.logger.warn(`The access of ${Key} cannot be read, so its copy is private: ${error}`);
      return false;
    }
  }
  async #request(
    method: "GET" | "PUT",
    Key: string,
    {
      query,
      headers,
      ms = ObjectStorageApi.#quietMs,
    }: { query?: string; headers?: Record<string, string>; ms?: number } = {},
  ) {
    const [address = ""] = this.#s3.file(Key).presign({ method }).split("?");
    const url = new URL(query ? `${address}?${query}` : address);
    //? A URL folds `..` away, so it would ask about another object than the key names.
    if (!address.endsWith(url.pathname)) throw new Err("util.error.storageRequestFailed", { reason: "InvalidKey" });
    const init = { method, headers: this.#signer.headersOf(method, url, { headers }) };
    return await ObjectStorageApi.#counted(async () => await ObjectStorageApi.#ask(url, init, ms));
  }
  static async #ask(url: URL, init: RequestInit, ms = ObjectStorageApi.#quietMs) {
    const signal = AbortSignal.timeout(ms);
    const failed = (error: unknown): never => {
      if (signal.aborted) throw ObjectStorageApi.#unanswered(ms);
      throw error;
    };
    const response = await fetch(url, { ...init, signal }).catch(failed);
    const text = await response.text().catch(failed);
    //? A copy that fails on its way is answered 200 with the error in the body.
    if (response.ok && !/<Error>/.test(text)) return text;
    const reason = /<Code>([^<]*)</.exec(text)?.[1] ?? String(response.status);
    throw new Err("util.error.storageRequestFailed", { status: response.status, reason });
  }
  async deleteData(url: string, host?: string) {
    try {
      if (!url.startsWith(this.urlPrefix)) throw new Err("util.error.invalidBaseUrlForDelete");
      const Key = await this.#keyOf(url.slice(this.urlPrefix.length + 1));
      await this.#answered(this.#s3.file(Key).delete());
      return true;
    } catch (error) {
      this.logger.warn(`deleteData failed: ${error}`);
      return false;
    }
  }
  //? Addresses were not escaped before, and rows keep them: one that names a stored object as it stands is one of those.
  async #keyOf(written: string) {
    try {
      const Key = decodeURIComponent(written);
      return Key === written || (await this.#sizeOf(written)) === null ? Key : written;
    } catch (error) {
      if (error instanceof URIError) return written;
      throw error;
    }
  }
  async deleteDataByPath(path: string) {
    try {
      const Key = `${this.root}/${path}`;
      await this.#answered(this.#s3.file(Key).delete());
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
    return await this.#sizeOf(`${this.root}/${path}`);
  }
  async #sizeOf(Key: string) {
    //? R2 lists "a.json.sig" before "a.json", so a listing capped at one key can miss the exact key.
    let continuationToken: string | undefined;
    do {
      const result = await this.#answered(this.#s3.list({ prefix: Key, maxKeys: 1000, continuationToken }));
      const found = result.contents?.find((object) => object.key === Key);
      if (found) return found.size ?? null;
      continuationToken = result.isTruncated ? result.nextContinuationToken : undefined;
    } while (continuationToken);
    return null;
  }
  //? CloudFront holds a file under the path it was asked by: as the address here spells it, or with `+`, `@` and their
  //? like left plain, as addresses were handed out before.
  #edgePathsOf(Key: string) {
    const { pathname } = new URL(this.#urlOf(Key));
    return [pathname, pathname.replace(/%(2[46BC]|3[ABD]|40)/g, decodeURIComponent)];
  }
  async invalidateObjects(keys: string[]) {
    if (!this.#edge) throw new Err("util.error.cloudFrontNotInitialized");
    if (!keys.length) return;
    const { origin, signer } = this.#edge;
    const url = new URL(`/2020-05-31/distribution/${this.distributionId}/invalidation`, origin);
    const paths = [...new Set(keys.flatMap((key) => this.#edgePathsOf(`${this.root}/${key}`)))];
    const items = paths.map((path) => `<Path>${path.replaceAll("&", "&amp;")}</Path>`).join("");
    const body = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<InvalidationBatch xmlns="http://cloudfront.amazonaws.com/doc/2020-05-31/">',
      `<Paths><Quantity>${paths.length}</Quantity><Items>${items}</Items></Paths>`,
      `<CallerReference>${crypto.randomUUID()}</CallerReference></InvalidationBatch>`,
    ].join("");
    await outsideCall("cloudfront", async () => await ObjectStorageApi.#askEdge(url, signer, body));
  }
  static #edgeOf(region: string) {
    if (region.startsWith("cn-")) return ObjectStorageApi.#edges.china;
    return region.startsWith("eusc-") ? ObjectStorageApi.#edges.sovereignEurope : ObjectStorageApi.#edges.world;
  }
  //? CloudFront answers a CallerReference it knows with the invalidation it already made, so a second try adds none.
  static async #askEdge(url: URL, signer: AwsSigner, body: string) {
    for (const delayMs of [...ObjectStorageApi.#edgeRetryDelaysMs, null]) {
      const headers = signer.headersOf("POST", url, { headers: { "content-type": "application/xml" }, body });
      try {
        await ObjectStorageApi.#ask(url, { method: "POST", headers, body });
        return;
      } catch (error) {
        if (delayMs === null || !ObjectStorageApi.#isPassing(error)) throw error;
        await Bun.sleep(delayMs);
      }
    }
  }
  static #isPassing(error: unknown) {
    if (!(error instanceof Err)) return true;
    const { status = 0, reason = "" } = (error.data ?? {}) as { status?: number; reason?: string };
    return status === 429 || status >= 500 || ObjectStorageApi.#passingReasons.includes(reason);
  }
  async makePublic(path: string) {
    return await this.#setAcl(path, "public-read");
  }
  async makePrivate(path: string) {
    return await this.#setAcl(path, "private");
  }
  async #setAcl(path: string, acl: "private" | "public-read") {
    if (!this.#hasObjectAcl) {
      this.logger.warn(`${this.service} opens files by bucket, so ${path} stays as open as its bucket is`);
      return false;
    }
    await this.#request("PUT", `${this.root}/${path}`, { query: "acl", headers: { "x-amz-acl": acl } });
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
