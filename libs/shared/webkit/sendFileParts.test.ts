import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { dayjs } from "akanjs/base";
import { until } from "akanjs/test";

const shell = globalThis as { __AKAN_NATIVE__?: { platform: string } };
const realFetch = globalThis.fetch;
const posts: { url: string; index: string; size: number; key: string }[] = [];
const statuses: (number | "down")[] = [];
const calls: [method: string, args: Record<string, unknown>][] = [];
let granted = true;
let isDiskFull = false;
let copies: { name: string; mtime: number }[] = [];

const record = (method: string) => async (args: Record<string, unknown>) => {
  const { url } = args;
  const copied = typeof url === "string" && url.startsWith("blob:") ? { url: (await readBlob(url)).size } : {};
  calls.push([method, { ...args, ...copied }]);
  if (isDiskFull && method === "writeFile") throw new Error("disk full");
  return { id: "t1" };
};
const readBlob = async (url: string) => await (await realFetch(url)).blob();

beforeAll(async () => {
  const isSupported = () => granted;
  mock.module("akanjs/client/native/transfers", () => ({
    transfers: {
      isSupported,
      upload: record("upload"),
      list: async () => ({ transfers: [{ file: { base: "data", path: "akan-uploads/sent" } }] }),
    },
  }));
  mock.module("akanjs/client/native/filesystem", () => ({
    filesystem: {
      isSupported,
      writeFile: record("writeFile"),
      remove: record("remove"),
      readDir: async () => ({ entries: copies }),
    },
  }));
  const base = await import("akanjs/base");
  mock.module("akanjs/base", () => ({
    ...base,
    getServerOrigin: () => "https://api.shop.test",
    getApiPrefix: () => "/api",
  }));
  const common = await import("akanjs/common");
  mock.module("akanjs/common", () => ({ ...common, sleep: async () => undefined }));
  globalThis.fetch = (async (url: string, { body }: { body: FormData }) => {
    const status = statuses.shift() ?? 200;
    posts.push({
      url,
      index: String(body.get("index")),
      size: (body.get("part") as File).size,
      key: `${String(body.get("fileId"))}/${String(body.get("key"))}`,
    });
    if (status === "down") throw new TypeError("Failed to fetch");
    return new Response(null, { status });
  }) as unknown as typeof fetch;
});

afterAll(() => {
  globalThis.fetch = realFetch;
});

afterEach(() => {
  delete shell.__AKAN_NATIVE__;
  posts.length = 0;
  statuses.length = 0;
  calls.length = 0;
  granted = true;
  isDiskFull = false;
  copies = [];
});

const keyUntil = (expiresAt = dayjs().add(1, "hour")) => ({ fileId: "f1", key: "k1", partSize: 4, expiresAt });
const film = new File(["0123456789"], "film.mp4", { type: "video/mp4" });

describe("sendFileParts in a page", () => {
  test("sends one part after another, and one again when the line or the server was down", async () => {
    const { sendFileParts } = await import("./sendFileParts");
    statuses.push(200, "down", 503, 200);
    await sendFileParts(film, keyUntil());
    await until(() => posts.length === 5);
    expect(posts.map(({ index, size }) => [index, size])).toEqual([
      ["0", 4],
      ["1", 4],
      ["1", 4],
      ["1", 4],
      ["2", 2],
    ]);
    expect(posts[0]).toMatchObject({ url: "https://api.shop.test/api/file/addFilePart", key: "f1/k1" });
    expect(calls).toEqual([]);
  });

  test("stops at a refusal, and at the end of its key", async () => {
    const { sendFileParts } = await import("./sendFileParts");
    statuses.push(401);
    await sendFileParts(film, keyUntil());
    await until(() => posts.length === 1);
    statuses.push("down");
    await sendFileParts(film, keyUntil(dayjs().subtract(1, "minute")));
    await until(() => posts.length === 2);
    await Bun.sleep(0);
    expect(posts.length).toBe(2);
  });
});

describe("sendFileParts in an app", () => {
  test("hands the system a copy of the file, which it deletes itself", async () => {
    const { sendFileParts } = await import("./sendFileParts");
    shell.__AKAN_NATIVE__ = { platform: "ios" };
    await sendFileParts(film, keyUntil(), { network: "unmetered", title: "Film" });
    const place = { base: "data", path: "akan-uploads/f1" };
    expect(calls).toEqual([
      ["writeFile", { ...place, recursive: true, append: false, url: 10 }],
      [
        "upload",
        {
          url: "https://api.shop.test/api/file/addFilePart",
          from: place,
          form: { field: "part", fields: { fileId: "f1", key: "k1" } },
          parts: { size: 4, field: "index" },
          forget: true,
          network: "unmetered",
          title: "Film",
        },
      ],
    ]);
    expect(posts).toEqual([]);
  });

  test("copies a plugin's file without the page, and leaves nothing behind when that fails", async () => {
    const { sendFileParts } = await import("./sendFileParts");
    shell.__AKAN_NATIVE__ = { platform: "android" };
    isDiskFull = true;
    const photo = { url: "app://localhost/.akan-native/files/1", mime: "image/jpeg", size: 10 };
    await expect(sendFileParts(photo, keyUntil())).rejects.toThrow("disk full");
    expect(calls.map(([method, { url }]) => [method, url])).toEqual([
      ["writeFile", photo.url],
      ["remove", undefined],
    ]);
  });

  test("deletes a day-old copy no transfer sends, left by a page that ended while it copied", async () => {
    const { sendFileParts } = await import("./sendFileParts");
    shell.__AKAN_NATIVE__ = { platform: "ios" };
    const old = Date.now() - 2 * 24 * 60 * 60 * 1000;
    copies = [
      { name: "sent", mtime: old },
      { name: "left", mtime: old },
      { name: "copying", mtime: Date.now() },
    ];
    await sendFileParts(film, keyUntil());
    expect(calls.filter(([method]) => method === "remove")).toEqual([
      ["remove", { base: "data", path: "akan-uploads/left" }],
    ]);
  });

  test("sends from the page where the app does not name transfers", async () => {
    const { sendFileParts } = await import("./sendFileParts");
    shell.__AKAN_NATIVE__ = { platform: "ios" };
    granted = false;
    await sendFileParts(film, keyUntil());
    await until(() => posts.length === 3);
    expect(calls).toEqual([]);
  });
});
