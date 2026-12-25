import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtemp, rm, rmdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BlobStorageApi, ObjectStorageApi } from "@libs/util/srvkit";
import { dayjs } from "akanjs/base";
import { StoredFileUrl } from "akanjs/common";
import type { LocalFile } from "akanjs/server";

import "../cnst";
import type * as db from "../db";
import { FileService } from "./file.service";

const bucket = "https://bucket.test";
const oldUrl = `${bucket}/test/default/f1.txt`;

const docOf = (fields: Record<string, unknown>) =>
  ({
    ...fields,
    set(data: Record<string, unknown>) {
      Object.assign(this, data);
      return this;
    },
    save: async function () {
      return this;
    },
  }) as unknown as db.File;

const serviceOn = ({ deleteFails = false } = {}) => {
  const stored = new Map<string, db.File>([["f1", docOf({ id: "f1", filename: "a.txt", url: oldUrl })]]);
  const deleted: string[] = [];
  const warned: string[] = [];
  const uploadedTypes: (string | undefined)[] = [];
  const service = new FileService();
  Object.defineProperty(service, "fileModel", {
    value: {
      loadFile: async (fileId: string) => stored.get(fileId) ?? null,
      createFile: async (data: Record<string, unknown>) => {
        const file = docOf({ ...data, id: data.id ?? "created" });
        stored.set(file.id, file);
        return file;
      },
      finishUpload: async () => true,
    },
  });
  Object.defineProperty(service, "storageApi", {
    value: {
      uploadDataFromLocal: async ({ path, mimetype }: { path: string; mimetype?: string }) => {
        uploadedTypes.push(mimetype);
        return `${bucket}/${path}`;
      },
      deleteData: async (url: string) => {
        if (deleteFails) throw new Error("bucket unreachable");
        deleted.push(url);
        return true;
      },
    },
  });
  Object.defineProperty(service, "logger", { value: { warn: (message: string) => warned.push(message) } });
  return { service, deleted, warned, uploadedTypes, stored };
};

describe("FileService._postRemove", () => {
  test("deletes the stored object once the removal is committed, and not of one taken back", async () => {
    const { service, deleted, stored } = serviceOn();
    const queued: (() => unknown)[] = [];
    Object.defineProperty(service, "afterCommit", { value: async (fn: () => unknown) => queued.push(fn) });
    await service._postRemove(stored.get("f1") as db.File);
    expect([deleted.length, queued.length]).toEqual([0, 1]);
    for (const fn of queued) await fn();
    expect(deleted).toEqual([oldUrl]);
  });
});

describe("FileService.addFileFromLocal under a given id", () => {
  let dir: string;
  let localFile: LocalFile;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "file-service-"));
    localFile = { filename: "a.txt", mimetype: "text/plain", encoding: "7bit", localPath: join(dir, "a.txt") };
    await writeFile(localFile.localPath, "hello");
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  test("re-copying a file over its own id removes the object its old url named", async () => {
    const { service, deleted } = serviceOn();
    const file = await service.addFileFromLocal(localFile, "test", "default", { fileId: "f1" });
    expect(file.url.startsWith(`${bucket}/test/default/f1-`)).toBe(true);
    expect(deleted).toEqual([oldUrl]);
  });

  test("a first copy under a new id removes nothing", async () => {
    const { service, deleted } = serviceOn();
    await service.addFileFromLocal(localFile, "test", "default", { fileId: "f2" });
    expect(deleted).toEqual([]);
  });

  test("an old object the bucket refuses to remove does not fail the copy", async () => {
    const { service, warned } = serviceOn({ deleteFails: true });
    const file = await service.addFileFromLocal(localFile, "test", "default", { fileId: "f1" });
    expect(file.url.startsWith(`${bucket}/test/default/f1-`)).toBe(true);
    expect(warned.length).toBe(1);
  });
});

describe("FileService.readFileBuffer", () => {
  test("reads a file 4.0.0 stored under /api in an app with an API prefix of its own", async () => {
    process.env.AKAN_API_PREFIX = "/backend";
    try {
      const service = new FileService();
      Object.defineProperty(service, "storageApi", {
        value: { urlPrefix: "/backend/localFile/getBlob", readReadyData: async (path: string) => new Blob([path]) },
      });
      const file = docOf({ filename: "a.txt", url: "/api/localFile/getBlob/test/default/f1.txt" });
      expect((await service.readFileBuffer(file)).toString()).toBe("test/default/f1.txt");
    } finally {
      delete process.env.AKAN_API_PREFIX;
    }
  });
});

describe("FileService.readFileStream", () => {
  const whole = new Uint8Array(12 * 1024 * 1024).map((_, idx) => idx * 31);
  const objects = new Map<string, Uint8Array<ArrayBuffer>>();
  const downloads: { sent: number; hasEnded: boolean }[] = [];
  let bucketServer: ReturnType<typeof Bun.serve>;
  let localDir: string;

  const answerSlowly = (body: Uint8Array<ArrayBuffer>) => {
    const download = { sent: 0, hasEnded: false };
    downloads.push(download);
    return new Response(
      new ReadableStream<Uint8Array>(
        {
          async pull(controller) {
            const part = body.subarray(download.sent, download.sent + 64 * 1024);
            if (!part.length) {
              download.hasEnded = true;
              controller.close();
              return;
            }
            download.sent += part.length;
            controller.enqueue(part);
            await Bun.sleep(1);
          },
          cancel() {
            download.hasEnded = true;
          },
        },
        { highWaterMark: 0 },
      ),
    );
  };
  const listing = (prefix: string) =>
    [...objects]
      .filter(([key]) => key.startsWith(prefix))
      .map(([key, { length }]) => `<Contents><Key>${key}</Key><Size>${length}</Size></Contents>`)
      .join("");
  const serviceWith = (storageApi: unknown) => {
    const service = new FileService();
    Object.defineProperty(service, "storageApi", { value: storageApi });
    return service;
  };
  const bucketService = () =>
    serviceWith(
      new ObjectStorageApi("shop", {
        service: "minio",
        region: "us-east-1",
        accessKey: "standin",
        secretAccessKey: "standin",
        distributionId: null,
        bucket: "files",
        host: `127.0.0.1:${bucketServer.port}`,
        protocol: "http",
        endpoint: `http://127.0.0.1:${bucketServer.port}`,
      }),
    );
  const localService = () => {
    const storage = new BlobStorageApi();
    Object.assign(storage, { root: localDir, privateRoot: `${localDir}-private`, urlPrefix: StoredFileUrl.prefix });
    return serviceWith(storage);
  };
  const upload = async (service: FileService, path: string, body: Uint8Array<ArrayBuffer>) =>
    await service.storageApi.uploadDataFromReadableStream({ path, body: new Blob([body]).stream() });
  const fileAt = (url: string) => docOf({ id: "f1", filename: "a.bin", url });

  beforeAll(async () => {
    localDir = await mkdtemp(join(tmpdir(), "file-stream-"));
    bucketServer = Bun.serve({
      port: 0,
      fetch: async (req) => {
        const url = new URL(req.url);
        const key = decodeURIComponent(url.pathname).slice("/files/".length);
        if (url.searchParams.has("list-type"))
          return new Response(
            `<?xml version="1.0"?><ListBucketResult><IsTruncated>false</IsTruncated>${listing(url.searchParams.get("prefix") ?? "")}</ListBucketResult>`,
          );
        if (req.method === "PUT") {
          objects.set(key, new Uint8Array(await req.arrayBuffer()));
          return new Response(null, { headers: { etag: '"standin"' } });
        }
        const body = objects.get(key);
        if (!body) return new Response("<Error><Code>NoSuchKey</Code></Error>", { status: 404 });
        return answerSlowly(body);
      },
    });
  });
  afterAll(async () => {
    await bucketServer.stop(true);
    await rm(localDir, { recursive: true, force: true });
  });

  test("reads from a bucket and from the local disk by the address each gave out, one with letters to escape too", async () => {
    for (const service of [bucketService(), localService()])
      for (const path of ["note/default/f1.txt", "note/계약 1팀/100% #1.txt"]) {
        const body = new TextEncoder().encode(path);
        const { url } = await upload(service, path, body);
        expect(await new Response(await service.readFileStream(fileAt(url))).text()).toBe(path);
      }
  });

  test("reads an object by an address from before they were escaped", async () => {
    const service = bucketService();
    const body = new TextEncoder().encode("old");
    objects.set("shop/backend/note/100% 계약.txt", body);
    objects.set("shop/backend/note/50%25.txt", body);
    for (const name of ["100% 계약.txt", "50%25.txt"]) {
      const file = fileAt(`${service.storageApi.urlPrefix}/shop/backend/note/${name}`);
      expect(await new Response(await service.readFileStream(file)).text()).toBe("old");
    }
  });

  test("hands over a long file whole", async () => {
    const service = localService();
    const { url } = await upload(service, "note/default/long.bin", whole);
    objects.set("shop/backend/note/default/long.bin", whole);
    const bucket = bucketService();
    const bucketUrl = `${bucket.storageApi.urlPrefix}/shop/backend/note/default/long.bin`;
    for (const stream of [await service.readFileStream(fileAt(url)), await bucket.readFileStream(fileAt(bucketUrl))])
      expect(Bun.hash(await new Response(stream).arrayBuffer())).toBe(Bun.hash(whole));
  });

  test("ends the download of a caller who leaves", async () => {
    objects.set("shop/backend/note/default/long.bin", whole);
    objects.set("other/backend/long.bin", whole);
    const service = bucketService();
    for (const key of ["shop/backend/note/default/long.bin", "other/backend/long.bin"]) {
      const stream = await service.readFileStream(fileAt(`${service.storageApi.urlPrefix}/${key}`));
      const reader = stream.getReader();
      await reader.read();
      await reader.cancel();
      const download = downloads.at(-1);
      for (let waited = 0; !download?.hasEnded && waited < 100; waited++) await Bun.sleep(20);
      expect(download?.hasEnded).toBe(true);
      expect(download?.sent).toBeLessThan(whole.length);
    }
  });

  test("counts a file the bucket did not delete as still stored, whatever its address escapes", async () => {
    const service = bucketService();
    const { url } = await upload(service, "note/계약 1팀.txt", new TextEncoder().encode("kept"));
    const purged: string[][] = [];
    Object.defineProperty(service, "fileModel", { value: { listUploadsOf: async () => [fileAt(url)] } });
    Object.defineProperty(service, "purgeByIds", { value: async (ids: string[]) => void purged.push(ids) });
    const deletion = spyOn(service.storageApi, "deleteData").mockResolvedValue(false);
    expect(await service.eraseUploadsOf("u1")).toBe(1);
    expect(purged).toEqual([]);
    objects.delete("shop/backend/note/계약 1팀.txt");
    expect(await service.eraseUploadsOf("u1")).toBe(0);
    expect(purged).toEqual([["f1"]]);
    deletion.mockRestore();
  });

  test("refuses an address that is neither stored nor on the web", async () => {
    await expect(bucketService().readFileStream(fileAt("file:///etc/hosts"))).rejects.toThrow(
      "file.error.fileReadFailed",
    );
  });
});

describe("FileService.addFileFromUri", () => {
  //? A data URI passes through ./data/uriDownload, and the workspace scan refuses a lib root folder named data.
  afterAll(async () => {
    for (const dir of ["data/uriDownload", "data"]) await rmdir(dir).catch(() => undefined);
  });

  test("keeps the bytes of a data URI out of the file's row", async () => {
    const { service, stored } = serviceOn();
    const uri = `data:text/plain;base64,${Buffer.from("a".repeat(100_000)).toString("base64")}`;
    const file = await service.addFileFromUri(uri, "test", "default", { throwOnError: true, cleanupLocalFile: true });
    expect(file?.url).toStartWith(`${bucket}/test/default/`);
    expect(JSON.stringify(stored.get("created")).length).toBeLessThan(1_000);
  });
});

const uploadServiceOn = ({ refuseInsert = false } = {}) => {
  const created: string[] = [];
  const streamed: string[] = [];
  let insertNum = 0;
  let committed = false;
  const service = new FileService();
  Object.defineProperty(service, "uploadPolicy", { value: { keepPhotoPlace: false } });
  Object.defineProperty(service, "createFileMany", {
    value: async (rows: Record<string, unknown>[]) => {
      insertNum++;
      if (refuseInsert) throw new Error("insert refused");
      const files = rows.map((row, idx) => docOf({ ...row, id: `u${idx}` }));
      created.push(...files.map(({ id }) => id));
      return files;
    },
  });
  Object.defineProperty(service, "storageApi", {
    value: {
      uploadDataFromStream: ({ path }: { path: string }) => {
        if (!committed) throw new Error("stream started before commit");
        streamed.push(path);
      },
    },
  });
  const afterCommit: (() => unknown)[] = [];
  Object.defineProperty(service, "transaction", {
    value: async <T>(fn: () => Promise<T>) => {
      const result = await fn();
      committed = true;
      for (const hook of afterCommit) await hook();
      return result;
    },
  });
  Object.defineProperty(service, "afterCommit", {
    value: async (fn: () => unknown) => {
      afterCommit.push(fn);
    },
  });
  return { service, created, streamed, insertNumOf: () => insertNum };
};

describe("FileService.addFiles", () => {
  const filesOf = (count: number) =>
    Array.from({ length: count }, (_, idx) => new File([`body ${idx}`], `f${idx}.png`, { type: "image/png" }));
  const metasOf = (count: number) => Array.from({ length: count }, () => ({ lastModifiedAt: dayjs(), size: 0 }));

  test("creates every row of the batch in one insert, then starts one stream per file once they are committed", async () => {
    const { service, created, streamed, insertNumOf } = uploadServiceOn();
    const files = await service.addFiles(filesOf(3), metasOf(3), "test", "default");
    expect(files.map(({ id }) => id)).toEqual(["u0", "u1", "u2"]);
    expect(created).toHaveLength(3);
    expect(insertNumOf()).toBe(1);
    expect(streamed).toHaveLength(3);
    expect(streamed.every((path) => path.startsWith("test/default/") && path.endsWith(".png"))).toBe(true);
  });

  test("starts no stream when the batch insert is refused", async () => {
    const { service, streamed } = uploadServiceOn({ refuseInsert: true });
    await expect(service.addFiles(filesOf(3), metasOf(3), "test", "default")).rejects.toThrow("insert refused");
    expect(streamed).toEqual([]);
  });
});

describe("FileService upload progress", () => {
  test("records it once a second at most, however many chunks the body comes in", async () => {
    const recorded: (number | undefined)[] = [];
    const { service } = uploadServiceOn();
    Object.defineProperty(service, "fileModel", {
      value: { progressUpload: async (_id: string, loaded?: number) => void recorded.push(loaded) },
    });
    const uploaded = Promise.withResolvers<void>();
    Object.assign(service.storageApi, {
      uploadDataFromStream: async ({ updateProgress }: { updateProgress: (progress: { loaded: number }) => void }) => {
        for (let loaded = 1; loaded <= 300; loaded++) {
          updateProgress({ loaded });
          await Bun.sleep(5);
        }
        uploaded.resolve();
      },
    });
    await service.addFiles(
      [new File(["x"], "a.mp4", { type: "video/mp4" })],
      [{ lastModifiedAt: dayjs(), size: 0 }],
      "test",
    );
    await uploaded.promise;
    expect(recorded.length).toBeGreaterThan(0);
    expect(recorded.length).toBeLessThanOrEqual(3);
  });
});

describe("FileService upload limits", () => {
  const oversizedFile = () => {
    const file = new File(["x"], "big.mp4", { type: "video/mp4" });
    Object.defineProperty(file, "size", { value: FileService.maxUploadBytes + 1 });
    return file;
  };

  test("refuses a batch holding a file over the cap before any row is created", async () => {
    const { service, created, streamed } = uploadServiceOn();
    const files = [new File(["ok"], "ok.png", { type: "image/png" }), oversizedFile()];
    const metas = files.map(() => ({ lastModifiedAt: dayjs(), size: 0 }));
    await expect(service.addFiles(files, metas, "test", "default")).rejects.toMatchObject({
      message: "file.error.fileTooLarge",
      statusCode: 413,
    });
    expect(created).toEqual([]);
    expect(streamed).toEqual([]);
  });

  test("accepts a file exactly at the cap", async () => {
    const { service, created } = uploadServiceOn();
    const file = new File(["x"], "edge.png", { type: "image/png" });
    Object.defineProperty(file, "size", { value: FileService.maxUploadBytes });
    await service.addFiles([file], [{ lastModifiedAt: dayjs(), size: 0 }], "test", "default");
    expect(created).toHaveLength(1);
  });
});

describe("FileService.addFileFromLocal content type", () => {
  let dir: string;
  const localFileOf = async (filename: string, mimetype: string, body: string): Promise<LocalFile> => {
    const localPath = join(dir, filename);
    await writeFile(localPath, body);
    return { filename, mimetype, encoding: "7bit", localPath };
  };
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "file-service-type-"));
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  test("stores HTML as application/octet-stream, in the row and in the bucket", async () => {
    const { service, uploadedTypes } = serviceOn();
    const file = await service.addFileFromLocal(await localFileOf("page.html", "text/html", "<p>hi</p>"), "test");
    expect(file.mimetype).toBe("application/octet-stream");
    expect(uploadedTypes).toEqual(["application/octet-stream"]);
  });

  test("stores SVG as application/octet-stream", async () => {
    const { service } = serviceOn();
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"></svg>';
    const file = await service.addFileFromLocal(await localFileOf("logo.svg", "image/svg+xml", svg), "test");
    expect(file.mimetype).toBe("application/octet-stream");
  });

  test("drops an extension a served type cannot spell in [a-z0-9]{1,10}", async () => {
    const { service } = serviceOn();
    const file = await service.addFileFromLocal(await localFileOf("clip", "video/x-matroska", "mkv"), "test");
    expect(file.mimetype).toBe("video/x-matroska");
    expect(file.url.split("/").at(-1)).not.toContain(".");
  });

  test("keeps a served type and names the object after it", async () => {
    const { service } = serviceOn();
    const file = await service.addFileFromLocal(await localFileOf("doc", "application/pdf", "%PDF-1.4"), "test");
    expect(file.mimetype).toBe("application/pdf");
    expect(file.url.endsWith(".pdf")).toBe(true);
  });
});

describe("FileService.eraseSomeUploadsOf on object storage", () => {
  const pathname = "/bucket/shop/backend/default/f1-내 사진.png";
  const url = `https://cdn.test/shop/backend/default/${encodeURIComponent("f1-내 사진.png")}`;
  const objects = new Set<string>();
  let refuses = false;
  let bucketServer: ReturnType<typeof Bun.serve>;

  beforeAll(() => {
    bucketServer = Bun.serve({
      port: 0,
      fetch: (req) => {
        const asked = decodeURIComponent(new URL(req.url).pathname);
        if (req.method === "DELETE") {
          if (refuses) return new Response("<Error><Code>AccessDenied</Code></Error>", { status: 403 });
          objects.delete(asked);
          return new Response(null, { status: 204 });
        }
        const listed = [...objects].map(
          (path) => `<Contents><Key>${path.slice("/bucket/".length)}</Key><Size>4</Size></Contents>`,
        );
        return new Response(`<ListBucketResult><IsTruncated>false</IsTruncated>${listed.join("")}</ListBucketResult>`);
      },
    });
  });
  afterAll(() => {
    bucketServer.stop(true);
  });
  beforeEach(() => {
    objects.clear();
    objects.add(pathname);
    refuses = false;
  });

  const serviceOnBucket = () => {
    const service = new FileService();
    const endpoint = `http://127.0.0.1:${bucketServer.port}`;
    const storageApi = new ObjectStorageApi("shop", {
      ...{ service: "custom", region: "auto", accessKey: "standin", secretAccessKey: "standin", bucket: "bucket" },
      ...{ distributionId: null, host: "cdn.test", endpoint },
    });
    const stored = new Map([["f1", docOf({ id: "f1", url, uploader: "leaver", removedAt: dayjs() })]]);
    const fileModel = {
      listUploadsOf: async (uploader: string) => [...stored.values()].filter((file) => file.uploader === uploader),
    };
    const purgeByIds = async (ids: string[]) => {
      for (const id of ids) stored.delete(id);
    };
    Object.defineProperties(service, {
      storageApi: { value: storageApi },
      fileModel: { value: fileModel },
      purgeByIds: { value: purgeByIds },
    });
    return { service, stored };
  };

  test("keeps the row while the bucket refuses, and finishes on a later call", async () => {
    const { service, stored } = serviceOnBucket();
    refuses = true;
    expect(await service.eraseSomeUploadsOf("leaver", ["f1"])).toBe(1);
    expect([objects.size, stored.has("f1")]).toEqual([1, true]);

    refuses = false;
    expect(await service.eraseSomeUploadsOf("leaver", ["f1"])).toBe(0);
    expect([objects.size, stored.has("f1")]).toEqual([0, false]);
  });

  test("leaves another member's upload where it is", async () => {
    const { service, stored } = serviceOnBucket();
    expect(await service.eraseSomeUploadsOf("somebody-else", ["f1"])).toBe(0);
    expect([objects.size, stored.has("f1")]).toEqual([1, true]);
  });
});
