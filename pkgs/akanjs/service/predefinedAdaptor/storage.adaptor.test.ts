import { afterAll, afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import * as fs from "node:fs/promises";
import { mkdir, readdir, utimes } from "node:fs/promises";
import { resolve } from "node:path";
import { resetEnvCache } from "akanjs/base";
import { BlobStorage } from "./storage.adaptor";

const envKeys = [
  "AKAN_DATABASE_MODE",
  "AKAN_STORAGE_SHARED",
  "AKAN_PUBLIC_ENV",
  "AKAN_PUBLIC_OPERATION_MODE",
  "AKAN_PUBLIC_APP_NAME",
  "AKAN_PUBLIC_REPO_NAME",
  "AKAN_PUBLIC_SERVE_DOMAIN",
] as const;
const saved = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));

const useEnv = (env: Partial<Record<(typeof envKeys)[number], string>>) => {
  for (const key of envKeys) delete process.env[key];
  Object.assign(process.env, {
    AKAN_PUBLIC_APP_NAME: "probe",
    AKAN_PUBLIC_REPO_NAME: "repo",
    AKAN_PUBLIC_SERVE_DOMAIN: "example.com",
    ...env,
  });
  resetEnvCache();
};

const thrownBy = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return error;
  }
  return null;
};

afterEach(() => {
  for (const key of envKeys) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  resetEnvCache();
});

describe("BlobStorage.resolveLocalPath", () => {
  const workspace = resolve(Bun.env.TMPDIR ?? "/tmp", `blob-storage-${crypto.randomUUID()}`);
  const storage = Object.assign(new BlobStorage(), {
    root: `${workspace}/backend`,
    privateRoot: `${workspace}/server-private`,
  });
  afterAll(async () => {
    await Bun.$`rm -rf ${workspace}`.quiet();
  });

  test("resolves a stored path under the root a read of that path uses", () => {
    expect(storage.resolveLocalPath("memo/a.png")).toBe(resolve(workspace, "backend", "memo/a.png"));
    expect(storage.resolveLocalPath("private/memo/a.pdf")).toBe(
      resolve(workspace, "server-private", "private/memo/a.pdf"),
    );
  });

  test("with access, picks the root an upload with that access wrote to", () => {
    expect(storage.resolveLocalPath("memo/a.pdf", "private")).toBe(resolve(workspace, "server-private", "memo/a.pdf"));
    expect(storage.resolveLocalPath("private/a.png", "public")).toBe(resolve(workspace, "backend", "private/a.png"));
  });

  test("refuses a path that leaves its root or names the root itself", () => {
    for (const path of ["../server-private/key.pem", "memo/../../x", "/etc/passwd", "", ".", "memo/..", "memo/a\0.png"])
      expect(storage.resolveLocalPath(path)).toBeNull();
    expect(storage.resolveLocalPath("../backend/a.png", "private")).toBeNull();
  });

  test("refuses an absolute key even inside the root, since the adaptor joins every key under it", () => {
    expect(storage.resolveLocalPath(resolve(workspace, "backend", "memo/a.png"))).toBeNull();
  });

  test("keeps a name that only starts with two dots", () => {
    expect(storage.resolveLocalPath("..hidden/a.png")).toBe(resolve(workspace, "backend", "..hidden/a.png"));
  });

  test("is the path the adaptor writes to and reads from", async () => {
    useEnv({ AKAN_PUBLIC_ENV: "local", AKAN_PUBLIC_OPERATION_MODE: "local" });
    const local = `${workspace}/src.txt`;
    await Bun.write(local, "hello");
    await storage.uploadDataFromLocal({ path: "memo/b.txt", localPath: local, access: "private" });
    expect(await Bun.file(storage.resolveLocalPath("memo/b.txt", "private") ?? "").text()).toBe("hello");
  });

  test("every read, write, copy, delete and listing refuses a key outside its root", async () => {
    useEnv({ AKAN_PUBLIC_ENV: "local", AKAN_PUBLIC_OPERATION_MODE: "local" });
    const outside = `${workspace}/outside.txt`;
    await Bun.write(outside, "kept");
    await Bun.write(`${workspace}/backend/memo/c.txt`, "c");
    const escape = "../outside.txt";

    await expect(storage.readData(escape)).rejects.toThrow("outside the storage root");
    await expect(storage.readData(escape)).rejects.toMatchObject({ code: "invalidStorageKey", statusCode: 400 });
    await expect(storage.readDataAsJson(escape)).rejects.toThrow("outside the storage root");
    await expect(storage.getDataList("../")).rejects.toThrow("outside the storage root");
    await expect(storage.uploadDataFromLocal({ path: escape, localPath: outside })).rejects.toThrow(
      "outside the storage root",
    );
    await expect(
      storage.uploadDataFromLocal({ path: "../x.txt", localPath: outside, access: "private" }),
    ).rejects.toThrow("outside the storage root");
    await expect(
      storage.copyData({ bucket: "", copyPath: "memo/c.txt", pastePath: escape, filename: "c.txt" }),
    ).rejects.toThrow("outside the storage root");
    await expect(
      storage.copyData({ bucket: "", copyPath: escape, pastePath: "memo/d.txt", filename: "d.txt" }),
    ).rejects.toThrow("outside the storage root");
    expect(await storage.deleteDataByPath(escape)).toBe(false);
    expect(await storage.deleteDataByPath("/etc/hosts")).toBe(false);
    expect(await Bun.file(outside).text()).toBe("kept");
    expect(await Bun.file(`${workspace}/backend/memo/d.txt`).exists()).toBe(false);
    expect((await storage.getDataList("memo")).map((url) => url.split("/").at(-1))).toEqual(["c.txt"]);
  });
});

describe("BlobStorage keeps a key whole", () => {
  const workspace = resolve(Bun.env.TMPDIR ?? "/tmp", `blob-storage-${crypto.randomUUID()}`);
  const openStorage = () => {
    const base = `${workspace}/${crypto.randomUUID()}`;
    const logged: string[] = [];
    const storage = Object.assign(new BlobStorage(), {
      root: `${base}/backend`,
      privateRoot: `${base}/server-private`,
      urlPrefix: "/api/localFile/getBlob",
    });
    Object.defineProperty(storage, "logger", { value: { error: (message: string) => logged.push(message) } });
    return { storage, logged, root: storage.root, privateRoot: storage.privateRoot };
  };
  const bodyOf = (chunks: string[], { diesAfter }: { diesAfter?: () => Promise<void> } = {}) => {
    let idx = 0;
    return new ReadableStream<Uint8Array>(
      {
        async pull(controller) {
          const chunk = chunks[idx++];
          if (chunk !== undefined) return controller.enqueue(new TextEncoder().encode(chunk));
          if (!diesAfter) return controller.close();
          await diesAfter();
          controller.error(new Error("the sender left"));
        },
      },
      { highWaterMark: 0 },
    );
  };
  const upload = async (storage: BlobStorage, path: string, body: ReadableStream, access?: "public" | "private") => {
    const told: string[] = [];
    await storage.uploadDataFromStream({
      path,
      body,
      mimetype: "text/plain",
      access,
      updateProgress: () => undefined,
      uploadSuccess: (url) => void told.push(`success ${url}`),
      uploadFail: (error) => void told.push(`fail ${error instanceof Error ? error.message : String(error)}`),
    });
    return told;
  };
  beforeEach(() => {
    useEnv({ AKAN_PUBLIC_ENV: "local", AKAN_PUBLIC_OPERATION_MODE: "local" });
  });
  afterAll(async () => {
    await Bun.$`rm -rf ${workspace}`.quiet();
  });

  test("a stream that breaks off leaves nothing under a new key, and tells the caller", async () => {
    const { storage, logged, root } = openStorage();
    const body = bodyOf(["a".repeat(200_000)], { diesAfter: async () => undefined });
    expect(await upload(storage, "memo/a.bin", body)).toEqual(["fail the sender left"]);
    expect(await Bun.file(`${root}/memo/a.bin`).exists()).toBe(false);
    expect(await readdir(`${root}/.uploading`)).toEqual([]);
    expect(logged.join()).toContain("the sender left");
  });

  test("the file a key holds stays until the next one arrived whole", async () => {
    const { storage, root } = openStorage();
    await Bun.write(`${root}/memo/a.txt`, "good");
    const stored = async () => await Bun.file(`${root}/memo/a.txt`).text();
    const seen: string[] = [];
    const broken = bodyOf(["cut".repeat(100_000)], { diesAfter: async () => void seen.push(await stored()) });
    expect(await upload(storage, "memo/a.txt", broken)).toEqual(["fail the sender left"]);
    expect([...seen, await stored()]).toEqual(["good", "good"]);

    expect(await upload(storage, "memo/a.txt", bodyOf(["bet", "ter"]))).toEqual([
      "success /api/localFile/getBlob/memo/a.txt",
    ]);
    expect(await stored()).toBe("better");
  });

  test("the file a key holds stays when an upload from disk or a copy breaks off", async () => {
    const { storage, root, privateRoot } = openStorage();
    await Bun.write(`${root}/next.txt`, "better");
    for (const kept of [`${root}/memo/a.txt`, `${root}/memo/a.txt.meta`, `${privateRoot}/memo/a.txt`])
      await Bun.write(kept, "good");
    const localPath = `${root}/next.txt`;
    const uploads = {
      public: () => storage.uploadDataFromLocal({ path: "memo/a.txt", localPath, meta: { by: "me" } }),
      private: () => storage.uploadDataFromLocal({ path: "memo/a.txt", localPath, access: "private" }),
      copy: () => storage.copyData({ bucket: "", copyPath: "next.txt", pastePath: "memo/a.txt", filename: "" }),
    };
    const real = { ...fs };
    const write = Bun.write;
    const breakOff = async (path: string) => {
      await write(path, "cut");
      throw new Error("the disk is full");
    };
    const diskFull = spyOn(Bun, "write").mockImplementation(breakOff as never);
    mock.module("node:fs/promises", () => ({ ...real, copyFile: (_: string, path: string) => breakOff(path) }));
    try {
      for (const store of Object.values(uploads)) await expect(store()).rejects.toThrow("the disk is full");
    } finally {
      diskFull.mockRestore();
      mock.module("node:fs/promises", () => real);
    }
    const stored = async () =>
      await Promise.all([root, privateRoot].map(async (dir) => await Bun.file(`${dir}/memo/a.txt`).text()));
    expect(await stored()).toEqual(["good", "good"]);
    expect([await readdir(`${root}/.uploading`), await readdir(`${privateRoot}/.uploading`)]).toEqual([[], []]);

    expect(await uploads.private()).toBe("/api/localFile/getBlob/memo/a.txt");
    expect(await stored()).toEqual(["good", "better"]);
    expect(await uploads.copy()).toBe("memo/a.txt");
    expect(await stored()).toEqual(["better", "better"]);
    expect(await Bun.file(`${root}/memo/a.txt.meta`).text()).toBe("good");
    expect(await uploads.public()).toBe("/api/localFile/getBlob/memo/a.txt");
    expect(await Bun.file(`${root}/memo/a.txt.meta`).json()).toEqual({ by: "me" });
  });

  test("bytes on their way are in no listing, and a private file's stay under the private root", async () => {
    const { storage, root, privateRoot } = openStorage();
    await Bun.write(`${root}/top.txt`, "top");
    const seen: string[][] = [];
    const body = bodyOf(["x".repeat(100_000)], {
      diesAfter: async () => {
        seen.push(await storage.getDataList(), await readdir(`${privateRoot}/.uploading`));
      },
    });
    expect(await upload(storage, "report.txt", body, "private")).toEqual(["fail the sender left"]);
    expect(seen).toEqual([["/api/localFile/getBlob/top.txt"], [expect.any(String)]]);
    expect(await readdir(root)).toEqual(["top.txt"]);
  });

  test("what a stopped server left on its way is removed, and another server's upload is not", async () => {
    const { storage, root } = openStorage();
    await mkdir(`${root}/.uploading`, { recursive: true });
    const longAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
    await Bun.write(`${root}/.uploading/left`, "half");
    await utimes(`${root}/.uploading/left`, longAgo, longAgo);
    await Bun.write(`${root}/.uploading/running`, "half");
    await upload(storage, "memo/a.txt", bodyOf(["whole"]));
    expect(await readdir(`${root}/.uploading`)).toEqual(["running"]);
  });

  test("a listed address names the file it was listed for, to read and to delete", async () => {
    const { storage, root } = openStorage();
    await Bun.write(`${root}/a.txt`, "top");
    await Bun.write(`${root}/reports/2026/a.txt`, "a");
    await Bun.write(`${root}/reports/2026/b.txt`, "b");
    await Bun.write(`${root}/reports/2026/deep/c.txt`, "c");
    for (const prefix of ["reports/2026", "reports/2026/"]) {
      expect((await storage.getDataList(prefix)).sort()).toEqual([
        "/api/localFile/getBlob/reports/2026/a.txt",
        "/api/localFile/getBlob/reports/2026/b.txt",
      ]);
    }
    expect(await storage.getDataList("reports")).toEqual([]);
    for (const url of await storage.getDataList("reports/2026")) expect(await storage.deleteData(url)).toBe(true);
    expect(await storage.getDataList("reports/2026")).toEqual([]);
    expect(await Bun.file(`${root}/a.txt`).text()).toBe("top");
    expect(await Bun.file(`${root}/reports/2026/deep/c.txt`).text()).toBe("c");
  });

  test("deleteData says false for a file that is not there", async () => {
    const { storage, logged } = openStorage();
    expect(await storage.deleteData("/api/localFile/getBlob/missing.txt")).toBe(false);
    expect(logged).toHaveLength(1);
  });
});

describe("BlobStorage.assertShared", () => {
  test("[F-1] a deployed multi-instance app refuses a disk nobody said was shared", () => {
    for (const mode of ["multiple", "cluster"]) {
      useEnv({ AKAN_DATABASE_MODE: mode, AKAN_PUBLIC_ENV: "main", AKAN_PUBLIC_OPERATION_MODE: "cloud" });
      expect(() => BlobStorage.assertShared("uploads")).toThrow("AKAN_STORAGE_SHARED");
      expect(thrownBy(() => BlobStorage.assertShared("uploads"))).toMatchObject({
        code: "storageNotShared",
        statusCode: 500,
      });
    }
  });

  test("accepts a volume the operator declares shared, one instance, and a development machine", () => {
    useEnv({
      AKAN_DATABASE_MODE: "cluster",
      AKAN_PUBLIC_ENV: "main",
      AKAN_PUBLIC_OPERATION_MODE: "cloud",
      AKAN_STORAGE_SHARED: "true",
    });
    expect(() => BlobStorage.assertShared("uploads")).not.toThrow();
    useEnv({ AKAN_DATABASE_MODE: "single", AKAN_PUBLIC_ENV: "main", AKAN_PUBLIC_OPERATION_MODE: "cloud" });
    expect(() => BlobStorage.assertShared("uploads")).not.toThrow();
    useEnv({ AKAN_DATABASE_MODE: "cluster", AKAN_PUBLIC_ENV: "debug", AKAN_PUBLIC_OPERATION_MODE: "local" });
    expect(() => BlobStorage.assertShared("uploads")).not.toThrow();
  });
});
