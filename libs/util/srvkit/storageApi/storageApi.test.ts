import { afterAll, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import * as fs from "node:fs/promises";
import { readdir } from "node:fs/promises";
import { getEnv } from "akanjs/base";
import { AppHosts } from "akanjs/common";
import { AgentRelayFiles } from "akanjs/service";
import { BlobStorageApi } from "./blobStorageApi";
import { ObjectStorageApi } from "./objectStorageApi";
import type { ObjectStorageOptions } from "./objectStorageApi.helper";
import { StorageApi } from "./storageApi";

process.env.AKAN_PUBLIC_APP_NAME ??= "util";
process.env.AKAN_PUBLIC_REPO_NAME ??= "akanjs";
process.env.AKAN_PUBLIC_SERVE_DOMAIN ??= "localhost";

const r2 = (bucket: string): ObjectStorageOptions => ({
  service: "r2",
  region: "https://account.r2.cloudflarestorage.com",
  accessKey: "access-key",
  secretAccessKey: "secret-access-key",
  distributionId: null,
  bucket,
  host: null,
});
const bucketOf = (url: string | null) => new URL(url ?? "").pathname.split("/")[1];
const envArchive = "private/portal-build/main/devProject/1/env.tar";

const workspace = `${Bun.env.TMPDIR ?? Bun.env.TEMP ?? "/tmp"}/storage-api-${crypto.randomUUID()}`;
afterAll(async () => {
  await Bun.$`rm -rf ${workspace}`.quiet();
});

describe("StorageApi private routing", () => {
  test("sends a private/ path to the private bucket and every other path to the public one", () => {
    const storage = Object.assign(new StorageApi(), {
      objectStorageOptions: r2("public-bucket"),
      privateStorageOptions: r2("private-bucket"),
    });

    expect(bucketOf(storage.presignUpload(envArchive, 60))).toBe("private-bucket");
    expect(bucketOf(storage.presignDownload(envArchive, 60))).toBe("private-bucket");
    expect(bucketOf(storage.presignUpload("image/default/1.png", 60))).toBe("public-bucket");
    expect(storage.urlPrefix).toBe(`https://public-bucket.s3.${r2("public-bucket").region}.amazonaws.com`);
  });

  test("refuses private data instead of writing it to the public bucket when no private bucket is set", () => {
    const storage = Object.assign(new StorageApi(), { objectStorageOptions: r2("public-bucket") });

    expect(() => storage.presignUpload(envArchive, 60)).toThrow("util.error.adaptorNotConfigured");
    expect(() => storage.getDataSize(envArchive)).toThrow("util.error.adaptorNotConfigured");
    expect(() =>
      storage.uploadDataFromLocal({ path: "env.tar", localPath: `${workspace}/env.tar`, access: "private" }),
    ).toThrow("util.error.adaptorNotConfigured");
    expect(bucketOf(storage.presignUpload("image/default/1.png", 60))).toBe("public-bucket");
  });

  test("keeps blob mode's private files under the server-private root", async () => {
    const blobStorageApi = Object.assign(new BlobStorageApi(), {
      root: `${workspace}/backend`,
      privateRoot: `${workspace}/server-private`,
      urlPrefix: "/api/localFile/getBlob",
    });
    const storage = Object.assign(new StorageApi(), { blobStorageApi });

    await storage.uploadDataFromReadableStream({
      path: envArchive,
      body: new Blob(["env"]).stream(),
      access: "private",
    });

    expect(await Bun.file(`${workspace}/server-private/${envArchive}`).text()).toBe("env");
    expect(await Bun.file(`${workspace}/backend/${envArchive}`).exists()).toBe(false);
    expect(await new Response(await storage.readData(envArchive)).text()).toBe("env");
  });
});

describe("StorageApi.uploadDataFromLocal content type", () => {
  const received: { method: string; contentType: string | null }[] = [];
  let server: ReturnType<typeof Bun.serve>;
  let storage: StorageApi;
  const htmlPath = `${workspace}/page.html`;

  afterAll(() => {
    server?.stop(true);
  });

  test("stores a local file under the mimetype it is given, not the one its name implies", async () => {
    server = Bun.serve({
      port: 0,
      fetch: (req) => {
        received.push({ method: req.method, contentType: req.headers.get("content-type") });
        return new Response(null, { status: 200, headers: { etag: '"standin"' } });
      },
    });
    storage = Object.assign(new StorageApi(), {
      objectStorageOptions: { ...r2("public-bucket"), region: `http://127.0.0.1:${server.port}` },
    });
    await Bun.write(htmlPath, "<p>hi</p>");

    await storage.uploadDataFromLocal({
      path: "test/default/page.html",
      localPath: htmlPath,
      mimetype: "application/octet-stream",
    });
    expect(received.filter(({ method }) => method === "PUT").map(({ contentType }) => contentType)).toEqual([
      "application/octet-stream",
    ]);
  });
});

describe("BlobStorageApi keeps every key under its root", () => {
  const blobOf = () =>
    Object.assign(new BlobStorageApi(), {
      root: `${workspace}/confined/backend`,
      privateRoot: `${workspace}/confined/server-private`,
      urlPrefix: "/api/localFile/getBlob",
    });
  const escapes = ["../outside.txt", "a/../../outside.txt", `${workspace}/confined/backend/abs.txt`, "/etc/hosts"];
  const refusal = "security.error.storagePathOutsideRoot";
  const sourcePath = `${workspace}/confined-source.txt`;

  test("refuses an escaping key at every entry point", async () => {
    const blob = blobOf();
    await Bun.write(sourcePath, "source");
    for (const path of escapes) {
      await expect(blob.uploadDataFromLocal({ path, localPath: sourcePath })).rejects.toThrow(refusal);
      await expect(blob.uploadDataFromLocal({ path, localPath: sourcePath, access: "private" })).rejects.toThrow(
        refusal,
      );
      await expect(blob.uploadDataFromReadableStream({ path, body: new Blob(["x"]).stream() })).rejects.toThrow(
        refusal,
      );
      const logged: string[] = [];
      Object.defineProperty(blob, "logger", { value: { error: (message: string) => logged.push(message) } });
      let isUploaded = false;
      await blob.uploadDataFromStream({
        path,
        body: new Blob(["x"]).stream(),
        mimetype: "text/plain",
        updateProgress: () => undefined,
        uploadSuccess: () => {
          isUploaded = true;
        },
      });
      expect(isUploaded).toBe(false);
      expect(logged).toEqual([refusal]);
      await expect(blob.copyData({ bucket: "", copyPath: "kept.txt", pastePath: path, filename: "" })).rejects.toThrow(
        refusal,
      );
      await expect(blob.copyData({ bucket: "", copyPath: path, pastePath: "kept.txt", filename: "" })).rejects.toThrow(
        refusal,
      );
      await expect(blob.getDataList(path)).rejects.toThrow(refusal);
      await expect(blob.readData(path)).rejects.toThrow(refusal);
      await expect(blob.getDataSize(path)).rejects.toThrow(refusal);
    }
    await expect(blob.getDataList("..")).rejects.toThrow(refusal);
    expect(await Bun.file(`${workspace}/confined/outside.txt`).exists()).toBe(false);
    expect(await Bun.file(`${workspace}/outside.txt`).exists()).toBe(false);
  });

  test("still writes, copies, lists and reads ordinary keys", async () => {
    const blob = blobOf();
    await Bun.write(sourcePath, "source");
    await blob.uploadDataFromLocal({ path: "test/default/a.txt", localPath: sourcePath });
    await blob.uploadDataFromReadableStream({ path: "test/default/b.txt", body: new Blob(["b"]).stream() });
    await blob.uploadDataFromLocal({ path: "private/c.txt", localPath: sourcePath, access: "private" });
    expect(
      await blob.copyData({ bucket: "", copyPath: "test/default/a.txt", pastePath: "test/copy.txt", filename: "" }),
    ).toBe("test/copy.txt");
    expect(await new Response(await blob.readData("test/copy.txt")).text()).toBe("source");
    expect(await new Response(await blob.readData("private/c.txt")).text()).toBe("source");
    expect((await blob.getDataList("test/default")).sort()).toEqual([
      "/api/localFile/getBlob/test/default/a.txt",
      "/api/localFile/getBlob/test/default/b.txt",
    ]);
    expect(await blob.getDataList("private/")).toEqual(["/api/localFile/getBlob/private/c.txt"]);
    expect(await blob.getDataList()).toEqual([]);
    for (const url of [...(await blob.getDataList("test/default")), ...(await blob.getDataList("private/"))])
      expect(await blob.deleteData(url)).toBe(true);
    expect(await blob.getDataList("test/default")).toEqual([]);
    expect(await new Response(await blob.readData("test/copy.txt")).text()).toBe("source");
  });

  test("copies into and within the private root, and never out of it", async () => {
    const blob = blobOf();
    const copyOf = (copyPath: string, pastePath: string) => ({ bucket: "", filename: "", copyPath, pastePath });
    await Bun.write(sourcePath, "source");
    await blob.uploadDataFromLocal({ path: "copies/open.txt", localPath: sourcePath });
    await blob.copyData(copyOf("copies/open.txt", "private/copies/a.txt"));
    await blob.copyData(copyOf("private/copies/a.txt", "private/copies/b.txt"));
    await expect(blob.copyData(copyOf("private/copies/a.txt", "copies/a.txt"))).rejects.toThrow(
      "util.error.privateCopyToPublic",
    );
    const filesUnder = async (root: string) =>
      (await readdir(`${workspace}/confined/${root}`, { recursive: true, withFileTypes: true }))
        .filter((entry) => entry.isFile() && entry.parentPath.includes("copies"))
        .map(({ name }) => name)
        .sort();
    expect(await filesUnder("server-private")).toEqual(["a.txt", "b.txt"]);
    expect(await filesUnder("backend")).toEqual(["open.txt"]);
  });
});

describe("StorageApi streams a body to object storage", () => {
  const megabyte = 1024 * 1024;
  const servers: ReturnType<typeof Bun.serve>[] = [];
  afterAll(() => {
    for (const server of servers) server.stop(true);
  });

  const xmlOf = (body: string) => new Response(`<?xml version="1.0"?>${body}`);
  const objectStoreOf = ({ holdParts, refuse = false }: { holdParts?: Promise<void>; refuse?: boolean } = {}) => {
    const calls: string[] = [];
    const parts = new Map<number, Uint8Array>();
    const server = Bun.serve({
      port: 0,
      idleTimeout: 60,
      fetch: async (req) => {
        const { searchParams } = new URL(req.url);
        const body = new Uint8Array(await req.arrayBuffer());
        if (req.method === "POST") calls.push(searchParams.has("uploads") ? "begin" : "complete");
        else calls.push(req.method === "DELETE" ? "abort" : "put");
        if (req.method === "POST")
          return searchParams.has("uploads")
            ? xmlOf("<InitiateMultipartUploadResult><UploadId>u1</UploadId></InitiateMultipartUploadResult>")
            : xmlOf('<CompleteMultipartUploadResult><ETag>"e"</ETag></CompleteMultipartUploadResult>');
        if (req.method === "DELETE") return new Response(null, { status: 204 });
        if (refuse) return new Response("<Error><Code>AccessDenied</Code></Error>", { status: 403 });
        await holdParts;
        parts.set(Number(searchParams.get("partNumber") ?? 1), body);
        return new Response(null, { headers: { etag: '"standin"' } });
      },
    });
    servers.push(server);
    const storage = Object.assign(new StorageApi(), {
      objectStorageOptions: { ...r2("public-bucket"), region: `http://127.0.0.1:${server.port}` },
    });
    const storedOf = () => Buffer.concat([...parts].sort(([a], [b]) => a - b).map(([, part]) => part));
    return { storage, calls, storedOf };
  };
  const sourceOf = (megabytes: number, { diesAt }: { diesAt?: number } = {}) => {
    const source = { readNum: 0, isCanceled: false };
    const body = new ReadableStream<Uint8Array>(
      {
        async pull(controller) {
          await Bun.sleep(0);
          if (source.readNum === diesAt) throw new Error("the source died");
          if (source.readNum === megabytes) return controller.close();
          controller.enqueue(new Uint8Array(megabyte).fill(++source.readNum));
        },
        cancel: () => {
          source.isCanceled = true;
        },
      },
      { highWaterMark: 0 },
    );
    return { source, body };
  };

  test("reads a long body only as fast as storage takes it, and stores it whole", async () => {
    const parts = Promise.withResolvers<void>();
    const { storage, storedOf, calls } = objectStoreOf({ holdParts: parts.promise });
    const { source, body } = sourceOf(120);
    const upload = storage.uploadDataFromReadableStream({ path: "backup/default/1.bin", body });
    await Bun.sleep(500);
    expect(source.readNum).toBeLessThan(60);

    parts.resolve();
    expect((await upload).size).toBe(120 * megabyte);
    const stored = storedOf();
    expect(stored.length).toBe(120 * megabyte);
    expect(Array.from({ length: 120 }, (_, idx) => stored[idx * megabyte + 5])).toEqual(
      Array.from({ length: 120 }, (_, idx) => idx + 1),
    );
    expect(calls.at(-1)).toBe("complete");
  }, 20_000);

  test("leaves no half upload behind when the source dies", async () => {
    const { storage, calls } = objectStoreOf();
    const { body } = sourceOf(60, { diesAt: 30 });
    await expect(storage.uploadDataFromReadableStream({ path: "backup/default/1.bin", body })).rejects.toThrow(
      "the source died",
    );
    for (let tryNum = 0; tryNum < 50 && !calls.includes("abort"); tryNum++) await Bun.sleep(20);
    expect(calls).toContain("abort");
    expect(calls).not.toContain("complete");
  });

  test("tells its caller that storage refused the bytes, and stops reading them", async () => {
    const { storage } = objectStoreOf({ refuse: true });
    const { source, body } = sourceOf(60);
    const outcomes: string[] = [];
    await storage.uploadDataFromStream({
      path: "test/default/1.bin",
      body,
      mimetype: "video/mp4",
      updateProgress: () => undefined,
      uploadSuccess: () => void outcomes.push("success"),
      uploadFail: () => void outcomes.push("fail"),
    });
    expect(outcomes).toEqual(["fail"]);
    expect(source.isCanceled).toBe(true);
  });

  const halfBlob = () =>
    Object.assign(new BlobStorageApi(), {
      root: `${workspace}/half/backend`,
      privateRoot: `${workspace}/half/server-private`,
      urlPrefix: "/api/localFile/getBlob",
    });

  test("keeps the local file a key holds until the next one arrived whole, and lists no part of it", async () => {
    const blob = halfBlob();
    await blob.uploadDataFromReadableStream({ path: "test/kept.bin", body: new Blob(["good"]).stream() });
    const listed: string[][] = [];
    const broken = sourceOf(4, { diesAt: 2 }).body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform: async (chunk, controller) => {
          listed.push((await blob.listObjects()).map(({ path }) => path));
          controller.enqueue(chunk);
        },
      }),
    );
    await expect(blob.uploadDataFromReadableStream({ path: "test/kept.bin", body: broken })).rejects.toThrow(
      "the source died",
    );
    expect(listed).toEqual([["test/kept.bin"], ["test/kept.bin"]]);
    expect(await new Response(await blob.readData("test/kept.bin")).text()).toBe("good");
    expect(await readdir(`${workspace}/half/backend/.uploading`)).toEqual([]);

    await blob.uploadDataFromReadableStream({ path: "test/kept.bin", body: new Blob(["better"]).stream() });
    expect(await new Response(await blob.readData("test/kept.bin")).text()).toBe("better");
  });

  test("keeps the local file a key holds when an upload from disk or a copy breaks off", async () => {
    const blob = halfBlob();
    const localPath = `${workspace}/half-next.txt`;
    await Bun.write(localPath, "better");
    await blob.uploadDataFromLocal({ path: "next/a.txt", localPath });
    for (const [path, access] of [
      ["disk/a.txt", "public"],
      ["private/disk/a.txt", "private"],
    ] as const)
      await blob.uploadDataFromReadableStream({ path, body: new Blob(["good"]).stream(), access });
    const stores = [
      () => blob.uploadDataFromLocal({ path: "disk/a.txt", localPath, meta: { by: "me" } }),
      () => blob.uploadDataFromLocal({ path: "private/disk/a.txt", localPath, access: "private" }),
      () => blob.copyData({ bucket: "", copyPath: "next/a.txt", pastePath: "disk/a.txt", filename: "" }),
    ];
    const real = { ...fs };
    const write = Bun.write;
    const breakOff = async (path: string) => {
      await write(path, "cut");
      throw new Error("the disk is full");
    };
    const diskFull = spyOn(Bun, "write").mockImplementation(breakOff as never);
    mock.module("node:fs/promises", () => ({ ...real, copyFile: (_: string, path: string) => breakOff(path) }));
    try {
      for (const store of stores) await expect(store()).rejects.toThrow("the disk is full");
    } finally {
      diskFull.mockRestore();
      mock.module("node:fs/promises", () => real);
    }
    const stored = async () =>
      await Promise.all(
        ["disk/a.txt", "private/disk/a.txt"].map(async (path) => await new Response(await blob.readData(path)).text()),
      );
    expect(await stored()).toEqual(["good", "good"]);
    for (const dir of ["backend", "server-private"])
      expect(await readdir(`${workspace}/half/${dir}/.uploading`)).toEqual([]);
    for (const store of stores) await store();
    expect(await stored()).toEqual(["better", "better"]);
  });

  test("removes the part of a local file whose source died, and reports it", async () => {
    const blob = halfBlob();
    const outcomes: string[] = [];
    await blob.uploadDataFromStream({
      path: "test/default/1.bin",
      body: sourceOf(4, { diesAt: 2 }).body,
      mimetype: "video/mp4",
      updateProgress: () => undefined,
      uploadSuccess: () => void outcomes.push("success"),
      uploadFail: () => void outcomes.push("fail"),
    });
    expect(outcomes).toEqual(["fail"]);
    expect(await blob.getDataSize("test/default/1.bin")).toBeNull();
  });
});

describe("ObjectStorageApi on MinIO", () => {
  const objects = new Map<string, Uint8Array<ArrayBuffer>>();
  let server: ReturnType<typeof Bun.serve>;
  let storage: ObjectStorageApi;
  beforeAll(() => {
    server = Bun.serve({
      port: 0,
      fetch: async (req) => {
        const key = decodeURIComponent(new URL(req.url).pathname);
        if (req.method === "PUT") {
          objects.set(key, new Uint8Array(await req.arrayBuffer()));
          return new Response(null, { headers: { etag: '"standin"' } });
        }
        if (req.method === "DELETE") {
          objects.delete(key);
          return new Response(null, { status: 204 });
        }
        const held = objects.get(key);
        return held ? new Response(held) : new Response("<Error><Code>NoSuchKey</Code></Error>", { status: 404 });
      },
    });
    storage = new ObjectStorageApi("shop", {
      ...r2("bucket"),
      service: "minio",
      region: "us-east-1",
      host: `localhost:${server.port}`,
      protocol: "http",
      endpoint: `http://127.0.0.1:${server.port}`,
    });
  });
  afterAll(() => {
    server?.stop(true);
  });
  const textOf = async (path: string) => await new Response(await storage.readData(path)).text();

  test("stores two uploads of one file name apart, each readable by its path and its address", async () => {
    const urls = Promise.withResolvers<string>();
    await storage.uploadDataFromStream({
      path: "order/1/receipt.txt",
      body: new Blob(["for Kim"]).stream(),
      mimetype: "text/plain",
      updateProgress: () => undefined,
      uploadSuccess: urls.resolve,
      uploadFail: urls.reject,
    });
    const { url } = await storage.uploadDataFromReadableStream({
      path: "order/2/receipt.txt",
      body: new Blob(["for Lee"]).stream(),
    });
    const kimUrl = await urls.promise;

    expect([await textOf("order/1/receipt.txt"), await textOf("order/2/receipt.txt")]).toEqual(["for Kim", "for Lee"]);
    expect(await (await fetch(kimUrl)).text()).toBe("for Kim");
    expect(await (await fetch(url)).text()).toBe("for Lee");
    expect(await storage.deleteData(kimUrl)).toBe(true);
    expect([...objects.keys()]).toEqual(["/bucket/shop/backend/order/2/receipt.txt"]);
  });

  test("an object an older version stored under the file name alone is still read and deleted by its address", async () => {
    objects.set("/bucket/invoice.txt", new TextEncoder().encode("from before"));
    const url = `${storage.urlPrefix}/invoice.txt`;
    await storage.uploadDataFromReadableStream({ path: "order/3/invoice.txt", body: new Blob(["new"]).stream() });

    expect(await (await fetch(url)).text()).toBe("from before");
    await expect(textOf("order/4/invoice.txt")).rejects.toThrow();
    expect(await storage.deleteData(url)).toBe(true);
    expect(objects.has("/bucket/invoice.txt")).toBe(false);
    expect(await textOf("order/3/invoice.txt")).toBe("new");
  });
});

describe("StorageApi.getDataSize", () => {
  test("finds the object behind a longer key that object storage lists first", async () => {
    const root = `${getEnv().appName}/backend`;
    const server = Bun.serve({
      port: 0,
      fetch: (req) => {
        const { searchParams } = new URL(req.url);
        const isLast = searchParams.get("continuation-token") === "next";
        const [key, size] = isLast ? ["a.json", 7] : ["a.json.sig", 1];
        return new Response(
          `<?xml version="1.0"?><ListBucketResult><IsTruncated>${!isLast}</IsTruncated>${
            isLast ? "" : "<NextContinuationToken>next</NextContinuationToken>"
          }<Contents><Key>${root}/${key}</Key><Size>${size}</Size></Contents></ListBucketResult>`,
          { headers: { "content-type": "application/xml" } },
        );
      },
    });
    try {
      const storage = Object.assign(new StorageApi(), {
        objectStorageOptions: { ...r2("public-bucket"), region: `http://127.0.0.1:${server.port}` },
      });
      expect(await storage.getDataSize("a.json")).toBe(7);
    } finally {
      server.stop(true);
    }
  });
});

describe("StorageApi.listObjects", () => {
  const listed = (objects: { path: string }[]) => objects.map(({ path }) => path).sort();

  test("lists blob files recursively with size and time, each path deletable as listed", async () => {
    const blobStorageApi = Object.assign(new BlobStorageApi(), {
      root: `${workspace}/listing/backend`,
      privateRoot: `${workspace}/listing/server-private`,
      urlPrefix: "/api/localFile/getBlob",
    });
    const storage = Object.assign(new StorageApi(), { blobStorageApi });
    const before = Date.now() - 5000;
    await Bun.write(`${workspace}/listing/backend/backup/2026/a.sql`, "12345");
    await Bun.write(`${workspace}/listing/backend/backup/b.sql`, "123");
    await Bun.write(`${workspace}/listing/backend/backup-old.sql`, "1");
    await Bun.write(`${workspace}/listing/backend/image/c.png`, "");
    await Bun.write(`${workspace}/listing/server-private/private/env.tar`, "env");

    const backups = await storage.listObjects("backup/");
    expect(listed(backups)).toEqual(["backup/2026/a.sql", "backup/b.sql"]);
    expect(backups.find(({ path }) => path === "backup/2026/a.sql")?.size).toBe(5);
    for (const { lastModified } of backups) {
      expect(lastModified).toBeInstanceOf(Date);
      expect(lastModified.getTime()).toBeGreaterThan(before);
    }
    expect(listed(await storage.listObjects("backup"))).toEqual([
      "backup-old.sql",
      "backup/2026/a.sql",
      "backup/b.sql",
    ]);
    expect(listed(await storage.listObjects())).toEqual([
      "backup-old.sql",
      "backup/2026/a.sql",
      "backup/b.sql",
      "image/c.png",
    ]);
    expect(await storage.listObjects("missing/")).toEqual([]);
    expect(listed(await storage.listObjects("private/"))).toEqual(["private/env.tar"]);

    for (const { path } of await storage.listObjects()) expect(await storage.deleteDataByPath(path)).toBe(true);
    expect(await storage.listObjects()).toEqual([]);
    expect(await storage.deleteDataByPath("private/env.tar")).toBe(true);
    expect(await storage.listObjects("private/")).toEqual([]);
    await expect(storage.listObjects("../outside")).rejects.toThrow("security.error.storagePathOutsideRoot");
  });

  test("pages through every object-storage result and strips the root so a path deletes as listed", async () => {
    const root = `${getEnv().appName}/backend`;
    const requests: URLSearchParams[] = [];
    const deleted: string[] = [];
    const object = (key: string, size: number) =>
      `<Contents><Key>${key}</Key><LastModified>2026-01-0${size}T00:00:00.000Z</LastModified><Size>${size}</Size></Contents>`;
    const page = (contents: string[], next?: string) =>
      new Response(
        `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><Name>b</Name><IsTruncated>${next ? "true" : "false"}</IsTruncated>${
          next ? `<NextContinuationToken>${next}</NextContinuationToken>` : ""
        }${contents.join("")}</ListBucketResult>`,
        { headers: { "content-type": "application/xml" } },
      );
    const server = Bun.serve({
      port: 0,
      fetch: (req) => {
        const { searchParams, pathname } = new URL(req.url);
        if (req.method === "DELETE") {
          deleted.push(decodeURIComponent(pathname));
          return new Response(null, { status: 204 });
        }
        requests.push(searchParams);
        return searchParams.get("continuation-token") === "next"
          ? page([object(`${root}/backup/c.sql`, 3), object(`${root}/backup/dir/`, 0)])
          : page([object(`${root}/backup/a.sql`, 1), object(`${root}/backup/b.sql`, 2)], "next");
      },
    });
    try {
      const storage = Object.assign(new StorageApi(), {
        objectStorageOptions: { ...r2("public-bucket"), region: `http://127.0.0.1:${server.port}` },
      });
      const objects = await storage.listObjects("backup/");

      expect(objects.map(({ path, size }) => [path, size])).toEqual([
        ["backup/a.sql", 1],
        ["backup/b.sql", 2],
        ["backup/c.sql", 3],
      ]);
      expect(objects[0]?.lastModified.toISOString()).toBe("2026-01-01T00:00:00.000Z");
      expect(requests.map((params) => params.get("prefix"))).toEqual([`${root}/backup/`, `${root}/backup/`]);
      expect(requests.map((params) => params.get("continuation-token"))).toEqual([null, "next"]);

      expect(await storage.deleteDataByPath(objects[0]?.path ?? "")).toBe(true);
      expect(deleted.at(-1)?.endsWith(`/${root}/backup/a.sql`)).toBe(true);
      expect(deleted.at(-1)?.includes(`backend/${root}`)).toBe(false);
    } finally {
      server.stop(true);
    }
  });
});

describe("StorageApi's public address", () => {
  const options = (name: string, over: Partial<ObjectStorageOptions> = {}): ObjectStorageOptions => ({
    ...r2(name),
    service: "s3",
    region: "ap-northeast-2",
    ...over,
  });
  const sentAs = async (url: string) => {
    const messages = [{ role: "user" as const, attachments: [{ name: "a.png", mimeType: "image/png", url }] }];
    const llm = { accepts: { image: true }, fileSource: { host: "http://10.0.0.5:8000/v1" } };
    const [message] = (await AgentRelayFiles.checked({ messages, tools: [], context: [] }, llm)).messages;
    return message?.attachments?.[0]?.url;
  };

  test("is one a chat's file may be sent by, for a bucket, a CDN in front of it and MinIO alike", async () => {
    const storages = [
      options("s3-files"),
      options("cdn-files", { host: "cdn.example.com" }),
      options("minio-files", { service: "minio", host: "10.0.0.7:9000", protocol: "http" }),
    ];
    for (const objectStorageOptions of storages) {
      const storage = Object.assign(new StorageApi(), { objectStorageOptions });
      const url = `${storage.urlPrefix}/util/backend/a.png`;
      expect(await sentAs(url)).toBeUndefined();
      storage.onInit();
      expect(await sentAs(url)).toBe(url);
    }
    expect(await sentAs("http://10.0.0.7:9000/other-bucket/a.png")).toBeUndefined();
  });

  test("is its folder alone when the delivery host is the app's own", async () => {
    AppHosts.declare(["app.example.com"]);
    const objectStorageOptions = options("own-files", { host: "app.example.com" });
    const storage = Object.assign(new StorageApi(), { objectStorageOptions });
    storage.onInit();
    const url = `${storage.urlPrefix}/${storage.root}/a.png`;
    expect(await sentAs(url)).toBe(url);
    expect(await sentAs("https://app.example.com/oauth/authorize")).toBeUndefined();
    AppHosts.reset();
  });
});
