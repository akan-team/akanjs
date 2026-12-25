import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { readdir } from "node:fs/promises";
import { ObjectStorageApi } from "./objectStorageApi";
import type { ObjectStorageOptions } from "./objectStorageApi.helper";
import { StorageApi } from "./storageApi";

process.env.AKAN_PUBLIC_APP_NAME ??= "util";
process.env.AKAN_PUBLIC_REPO_NAME ??= "akanjs";
process.env.AKAN_PUBLIC_SERVE_DOMAIN ??= "localhost";

interface Stored {
  body: Uint8Array<ArrayBuffer>;
  type: string | null;
  isPublic: boolean;
}

const workspace = `${Bun.env.TMPDIR ?? Bun.env.TEMP ?? "/tmp"}/object-storage-${crypto.randomUUID()}`;
const bytesOf = (text: string) => new TextEncoder().encode(text);
const errorOf = (code: string, status: number) =>
  new Response(`<?xml version="1.0"?><Error><Code>${code}</Code></Error>`, { status });
const allUsers = "http://acs.amazonaws.com/groups/global/AllUsers";
const grantOf = (grantee: string, permission: string) =>
  `<Grant><Grantee>${grantee}</Grantee><Permission>${permission}</Permission></Grant>`;
const never = () => new Promise<Response>(() => undefined);

describe("ObjectStorageApi", () => {
  const objects = new Map<string, Stored>();
  const requests: string[] = [];
  let intercept: (req: Request, url: URL) => Response | Promise<Response> | null = () => null;
  let server: ReturnType<typeof Bun.serve>;

  //? Keeps what S3 keeps: a type and an access for each object, a copy private unless it is told otherwise.
  const answer = async (req: Request, url: URL, body: Uint8Array<ArrayBuffer>) => {
    const key = decodeURIComponent(url.pathname);
    const held = objects.get(key);
    const isPublic = req.headers.get("x-amz-acl") === "public-read";
    const signed = /SignedHeaders=([^,]+)/.exec(req.headers.get("authorization") ?? "")?.[1]?.split(";") ?? [];
    if ([...req.headers.keys()].some((name) => name.startsWith("x-amz-copy") && !signed.includes(name)))
      return errorOf("AccessDenied", 403);
    if (url.searchParams.has("list-type")) {
      const prefix = `/${key.split("/")[1]}/${url.searchParams.get("prefix")}`;
      const delimiter = url.searchParams.get("delimiter");
      const contents = [...objects]
        .filter(([each]) => each.startsWith(prefix) && !(delimiter && each.slice(prefix.length).includes(delimiter)))
        .map(([each, { body }]) => {
          const name = each.split("/").slice(2).join("/").replaceAll("&", "&amp;");
          return `<Contents><Key>${name}</Key><Size>${body.length}</Size></Contents>`;
        });
      return new Response(
        `<?xml version="1.0"?><ListBucketResult><IsTruncated>false</IsTruncated>${contents.join("")}</ListBucketResult>`,
      );
    }
    if (url.searchParams.has("acl")) {
      if (!held) return errorOf("NoSuchKey", 404);
      if (req.method === "PUT") {
        held.isPublic = isPublic;
        return new Response(null);
      }
      const grants = [grantOf("<ID>owner</ID>", "FULL_CONTROL")];
      if (held.isPublic) grants.push(grantOf(`<URI>${allUsers}</URI>`, "READ"));
      return new Response(`<?xml version="1.0"?><AccessControlPolicy>${grants.join("")}</AccessControlPolicy>`);
    }
    if (req.method === "PUT") {
      const copySource = req.headers.get("x-amz-copy-source");
      const source = copySource === null ? null : objects.get(`/${decodeURIComponent(copySource)}`);
      if (source === undefined) return errorOf("NoSuchKey", 404);
      const stored = source ?? { body, type: req.headers.get("content-type") };
      objects.set(key, { body: stored.body, type: stored.type, isPublic });
      if (source) return new Response("<CopyObjectResult><ETag>x</ETag></CopyObjectResult>");
      return new Response(null, { headers: { etag: '"standin"' } });
    }
    if (req.method === "DELETE") {
      objects.delete(key);
      return new Response(null, { status: 204 });
    }
    if (!held) return errorOf("NoSuchKey", 404);
    const headers = { "content-type": held.type ?? "", "content-length": String(held.body.length), etag: '"standin"' };
    return new Response(req.method === "HEAD" ? null : held.body, { headers });
  };

  beforeAll(() => {
    server = Bun.serve({
      port: 0,
      idleTimeout: 0,
      fetch: async (req) => {
        const url = new URL(req.url);
        requests.push(`${req.method} ${decodeURIComponent(url.pathname)}${url.search.replace(/=$/, "")}`);
        const body = new Uint8Array(await req.arrayBuffer());
        return (await intercept(req, url)) ?? (await answer(req, url, body));
      },
    });
  });
  afterAll(async () => {
    await server?.stop(true);
    await Bun.$`rm -rf ${workspace}`.quiet();
  });
  beforeEach(() => {
    objects.clear();
    requests.length = 0;
    intercept = () => null;
  });

  const optionsOf = (service: string, bucket = "bucket"): ObjectStorageOptions => ({
    service,
    region: service === "r2" ? `http://127.0.0.1:${server.port}` : "ap-northeast-2",
    accessKey: "standin",
    secretAccessKey: "standin",
    distributionId: null,
    bucket,
    host: "cdn.example.com",
    endpoint: `http://127.0.0.1:${server.port}`,
  });
  const storageOf = (service = "custom") => new ObjectStorageApi("shop", optionsOf(service));
  const uploadTo = async (storage: ObjectStorageApi, path: string, access: "public" | "private" = "public") => {
    const body = new Blob([bytesOf("<svg/>")]).stream();
    return (await storage.uploadDataFromReadableStream({ path, body, mimetype: "image/svg+xml", access })).url;
  };
  const copyOf = (copyPath: string, pastePath: string) => ({ bucket: "", filename: "", copyPath, pastePath });

  describe("a list of what is stored", () => {
    test("names the files directly under a prefix by the addresses that delete them", async () => {
      const storage = storageOf();
      const urls = [await uploadTo(storage, "reports/2026/a b.svg"), await uploadTo(storage, "reports/2026/c.svg")];
      for (const path of ["reports/2026/old/d.svg", "reports/20260/e.svg", "top.svg"]) await uploadTo(storage, path);
      objects.set("/bucket/shop/backend/reports/2026/", { body: bytesOf(""), type: null, isPublic: false });
      expect((await storage.getDataList("reports/2026")).sort()).toEqual(urls);
      expect(await storage.getDataList("reports/2026/")).toEqual(await storage.getDataList("reports/2026"));
      expect(await storage.getDataList("reports")).toEqual([]);
      expect(await storage.getDataList()).toEqual(["https://cdn.example.com/shop/backend/top.svg"]);
      for (const url of urls) expect(await storage.deleteData(url)).toBe(true);
      expect(await storage.getDataList("reports/2026")).toEqual([]);
    });

    test("goes on after a page that holds nothing but folders", async () => {
      const pageOf = (content: string) =>
        new Response(`<?xml version="1.0"?><ListBucketResult>${content}</ListBucketResult>`);
      const [folders, file] = [
        "<IsTruncated>true</IsTruncated><NextContinuationToken>next</NextContinuationToken><CommonPrefixes><Prefix>shop/backend/a/</Prefix></CommonPrefixes>",
        "<IsTruncated>false</IsTruncated><Contents><Key>shop/backend/z.svg</Key><Size>6</Size></Contents>",
      ];
      intercept = (_req, { searchParams }) =>
        pageOf(searchParams.get("continuation-token") === "next" ? file : folders);
      expect(await storageOf().getDataList()).toEqual(["https://cdn.example.com/shop/backend/z.svg"]);
    });
  });

  describe("a copy", () => {
    test("is made inside the store and keeps its type and its access, public or private", async () => {
      const storage = storageOf();
      await uploadTo(storage, "a/open.svg");
      await uploadTo(storage, "a/closed.svg", "private");
      requests.length = 0;
      expect(await storage.copyData(copyOf("a/open.svg", "b/한글 +1.svg"))).toBe(
        "https://cdn.example.com/shop/backend/b/%ED%95%9C%EA%B8%80%20%2B1.svg",
      );
      await storage.copyData(copyOf("a/closed.svg", "b/closed.svg"));

      const stored = (path: string) => {
        const { type, isPublic, body } = objects.get(`/bucket/shop/backend/${path}`) ?? {};
        return { type, isPublic, size: body?.length };
      };
      expect(stored("b/한글 +1.svg")).toEqual({ type: "image/svg+xml", isPublic: true, size: 6 });
      expect(stored("b/closed.svg")).toEqual({ type: "image/svg+xml", isPublic: false, size: 6 });
      expect(requests).toEqual([
        "GET /bucket/shop/backend/a/open.svg?acl",
        "PUT /bucket/shop/backend/b/한글 +1.svg",
        "GET /bucket/shop/backend/a/closed.svg?acl",
        "PUT /bucket/shop/backend/b/closed.svg",
      ]);
    });

    test("is private when nobody may read the access of its source", async () => {
      const storage = storageOf();
      const warned = spyOn(storage.logger, "warn").mockImplementation(() => undefined);
      await uploadTo(storage, "a/open.svg");
      intercept = (_req, url) => (url.searchParams.has("acl") ? errorOf("AccessDenied", 403) : null);
      await storage.copyData(copyOf("a/open.svg", "b/copy.svg"));
      expect(objects.get("/bucket/shop/backend/b/copy.svg")?.isPublic).toBe(false);
      expect(warned).toHaveBeenCalledTimes(1);
    });

    test("fails when its source is missing, when it breaks off behind a 200, and on a key a URL would fold", async () => {
      for (const service of ["custom", "r2"]) {
        const storage = storageOf(service);
        await expect(storage.copyData(copyOf("a/none.svg", "b/copy.svg"))).rejects.toMatchObject({
          message: "util.error.storageRequestFailed",
          data: { status: 404, reason: "NoSuchKey" },
        });
      }
      const storage = storageOf();
      await uploadTo(storage, "a/open.svg");
      await expect(storage.copyData(copyOf("a/open.svg", "../../other/copy.svg"))).rejects.toThrow(
        "util.error.storageRequestFailed",
      );
      intercept = (req) => (req.headers.has("x-amz-copy-source") ? errorOf("InternalError", 200) : null);
      await expect(storage.copyData(copyOf("a/open.svg", "b/copy.svg"))).rejects.toThrow(
        "util.error.storageRequestFailed",
      );
      expect([...objects.keys()]).toEqual(["/bucket/shop/backend/a/open.svg"]);
    });

    test("asks no access of R2 and MinIO, which open files by bucket", async () => {
      for (const service of ["r2", "minio"]) {
        const storage = storageOf(service);
        await uploadTo(storage, "a/open.svg");
        requests.length = 0;
        await storage.copyData(copyOf("a/open.svg", "b/copy.svg"));
        expect(requests).toEqual(["PUT /bucket/shop/backend/b/copy.svg"]);
        expect(objects.get("/bucket/shop/backend/b/copy.svg")?.type).toBe("image/svg+xml");
      }
    });
  });

  test("opens and closes a file without its bytes or its type changing hands, and says no where a bucket decides", async () => {
    const storage = storageOf();
    await uploadTo(storage, "a/pic.svg");
    requests.length = 0;
    expect(await storage.makePrivate("a/pic.svg")).toBe(true);
    expect(objects.get("/bucket/shop/backend/a/pic.svg")).toMatchObject({ isPublic: false, type: "image/svg+xml" });
    expect(await storage.makePublic("a/pic.svg")).toBe(true);
    expect(objects.get("/bucket/shop/backend/a/pic.svg")).toMatchObject({ isPublic: true, type: "image/svg+xml" });
    expect(requests).toEqual(Array(2).fill("PUT /bucket/shop/backend/a/pic.svg?acl"));

    const r2 = storageOf("r2");
    spyOn(r2.logger, "warn").mockImplementation(() => undefined);
    expect(await r2.makePrivate("a/pic.svg")).toBe(false);
    expect(requests).toHaveLength(2);
  });

  test("hands out an address that opens the file it names, and deletes by it and by one handed out before", async () => {
    const storage = storageOf();
    const names = ["a#b?c.png", "100%.png", "한글 이름.png", "a b+c.png", "a%20b.png", "plain-1.png"];
    for (const name of names) {
      const url = await uploadTo(storage, `f/${name}`);
      expect(decodeURIComponent(new URL(url).pathname)).toBe(`/shop/backend/f/${name}`);
      expect(objects.has(`/bucket/shop/backend/f/${name}`)).toBe(true);
      expect(await storage.deleteData(url)).toBe(true);
      expect([...objects.keys()]).toEqual([]);

      await uploadTo(storage, `f/${name}`);
      expect(await storage.deleteData(`${storage.urlPrefix}/shop/backend/f/${name}`)).toBe(true);
      expect([...objects.keys()]).toEqual([]);
    }
  });

  describe("a CloudFront invalidation", () => {
    const previousEndpoint = process.env.AWS_ENDPOINT_URL_CLOUDFRONT;
    const sent: { address: string; authorization: string; paths: string[]; reference?: string }[] = [];
    const refusals: [status: number, code: string][] = [];
    let edge: ReturnType<typeof Bun.serve>;
    beforeAll(() => {
      edge = Bun.serve({
        port: 0,
        fetch: async (req) => {
          const body = await req.text();
          sent.push({
            address: `${req.method} ${new URL(req.url).pathname}`,
            authorization: req.headers.get("authorization") ?? "",
            paths: [...body.matchAll(/<Path>([^<]*)/g)].map(([, path = ""]) => path),
            reference: /<CallerReference>([^<]+)/.exec(body)?.[1],
          });
          const [status, code] = refusals.shift() ?? [];
          if (!status) return new Response("<Invalidation><Id>I1</Id></Invalidation>", { status: 201 });
          return new Response(`<ErrorResponse><Error><Code>${code}</Code></Error></ErrorResponse>`, { status });
        },
      });
      process.env.AWS_ENDPOINT_URL_CLOUDFRONT = `http://127.0.0.1:${edge.port}`;
    });
    beforeEach(() => {
      sent.length = 0;
      refusals.length = 0;
    });
    afterAll(() => {
      edge.stop(true);
      if (previousEndpoint === undefined) delete process.env.AWS_ENDPOINT_URL_CLOUDFRONT;
      else process.env.AWS_ENDPOINT_URL_CLOUDFRONT = previousEndpoint;
    });
    const storageOfEdge = () => new ObjectStorageApi("shop", { ...optionsOf("s3"), distributionId: "D1" });

    test("goes out with the keys the storage was given, and names each file by every address it was handed out under", async () => {
      const storage = storageOfEdge();
      await storage.invalidateObjects(["img/a.png", "img/*", "img/한 a+b&c.png"]);
      await storage.invalidateObjects([]);
      expect(sent.map(({ paths }) => paths)).toEqual([
        [
          "/shop/backend/img/a.png",
          "/shop/backend/img/*",
          "/shop/backend/img/%ED%95%9C%20a%2Bb%26c.png",
          "/shop/backend/img/%ED%95%9C%20a+b&amp;c.png",
        ],
      ]);
      expect(sent[0]?.address).toBe("POST /2020-05-31/distribution/D1/invalidation");
      expect(sent[0]?.authorization).toMatch(/Credential=standin\/\d{8}\/us-east-1\/cloudfront\/aws4_request/);
    });

    test("is asked for again under one name while CloudFront is busy, and once when it is refused", async () => {
      for (const passing of [
        [503, "ServiceUnavailable"],
        [429, "TooManyRequests"],
        [400, "ThrottlingException"],
        [400, "Throttling"],
        [400, "RequestTimeout"],
      ] as [number, string][]) {
        sent.length = 0;
        refusals.push(passing, passing);
        await storageOfEdge().invalidateObjects(["img/a.png"]);
        expect([passing, sent.length, new Set(sent.map(({ reference }) => reference)).size]).toEqual([passing, 3, 1]);
      }
      for (const [status, reason] of [
        [403, "AccessDenied"],
        [400, "TooManyInvalidationsInProgress"],
      ] as [number, string][]) {
        sent.length = 0;
        refusals.push([status, reason]);
        await expect(storageOfEdge().invalidateObjects(["img/a.png"])).rejects.toMatchObject({
          message: "util.error.storageRequestFailed",
          data: { status, reason },
        });
        expect(sent).toHaveLength(1);
      }
    });

    test("is signed for the region its part of AWS answers in", async () => {
      for (const [region, edgeRegion] of [
        ["ap-northeast-2", "us-east-1"],
        ["cn-north-1", "cn-northwest-1"],
        ["eusc-de-east-1", "eusc-de-east-1"],
      ]) {
        sent.length = 0;
        await new ObjectStorageApi("shop", {
          ...optionsOf("s3"),
          region: region ?? "",
          distributionId: "D1",
        }).invalidateObjects(["img/a.png"]);
        expect(sent[0]?.authorization).toContain(`/${edgeRegion}/cloudfront/aws4_request`);
      }
    });
  });

  describe("StorageApi between its two buckets", () => {
    const storageApiOf = () =>
      Object.assign(new StorageApi(), {
        objectStorageOptions: optionsOf("custom", "open"),
        privateStorageOptions: optionsOf("custom", "closed"),
      });
    const upload = async (storage: StorageApi, path: string, access: "public" | "private") =>
      await storage.uploadDataFromReadableStream({
        path,
        body: new Blob([bytesOf("%PDF")]).stream(),
        mimetype: "application/pdf",
        access,
      });

    test("copies into the private one with the type, and within it, and opens neither", async () => {
      const storage = storageApiOf();
      const keyOf = (bucket: string, path: string) => `/${bucket}/${storage.root}/${path}`;
      await upload(storage, "doc/a.bin", "public");
      await storage.copyData(copyOf("doc/a.bin", "private/a.bin"));
      await storage.copyData(copyOf("private/a.bin", "private/b.bin"));
      const kept = { type: "application/pdf", isPublic: false, body: bytesOf("%PDF") };
      expect(objects.get(keyOf("closed", "private/a.bin"))).toEqual(kept);
      expect(objects.get(keyOf("closed", "private/b.bin"))).toEqual(kept);
      expect([...objects.keys()].filter((key) => key.startsWith("/open/"))).toEqual([keyOf("open", "doc/a.bin")]);
    });

    test("never copies a private file to a public path", async () => {
      const storage = storageApiOf();
      await upload(storage, "private/a.bin", "private");
      requests.length = 0;
      await expect(storage.copyData(copyOf("private/a.bin", "doc/a.bin"))).rejects.toThrow(
        "util.error.privateCopyToPublic",
      );
      expect(requests).toEqual([]);
    });
  });

  describe("a download to a local file", () => {
    test("replaces the file only once it is all there", async () => {
      const storage = storageOf();
      const localPath = `${workspace}/save/new/a.bin`;
      await uploadTo(storage, "a/pic.svg");
      expect(await storage.saveData({ path: "a/pic.svg", localPath })).toEqual({ localPath });
      expect(await Bun.file(localPath).text()).toBe("<svg/>");

      const cutter = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        socket: { data: (socket) => void socket.end("HTTP/1.1 200 OK\r\ncontent-length: 100\r\n\r\nhalf") },
      });
      const endpoint = `http://127.0.0.1:${cutter.port}`;
      const cut = new ObjectStorageApi("shop", { ...optionsOf("custom"), endpoint });
      await expect(cut.saveData({ path: "a/pic.svg", localPath })).rejects.toThrow();
      cutter.stop(true);
      await expect(storage.saveData({ path: "a/none.svg", localPath })).rejects.toThrow();
      expect(await Bun.file(localPath).text()).toBe("<svg/>");
      expect(await readdir(`${workspace}/save/new`)).toEqual(["a.bin"]);

      const renamePath = `${workspace}/save/b.bin`;
      expect(await storage.saveData({ path: "a/pic.svg", localPath, renamePath })).toEqual({ localPath: renamePath });
      expect(await Bun.file(renamePath).text()).toBe("<svg/>");
    });
  });

  describe("a store that says nothing", () => {
    const inHurry = async <T>(run: (limits: number[]) => Promise<T>) => {
      const limits: number[] = [];
      const realSetTimeout = globalThis.setTimeout;
      const realTimeout = AbortSignal.timeout.bind(AbortSignal);
      const hurry = (ms = 0) => {
        if (ms < 10_000) return ms;
        limits.push(ms);
        return 100;
      };
      const spies = [
        spyOn(globalThis, "setTimeout").mockImplementation(((task: () => void, ms?: number) =>
          realSetTimeout(task, hurry(ms))) as typeof setTimeout),
        spyOn(AbortSignal, "timeout").mockImplementation((ms) => realTimeout(hurry(ms))),
      ];
      try {
        return await run(limits);
      } finally {
        for (const spy of spies) spy.mockRestore();
      }
    };

    test("holds no call past its limit", async () => {
      const storage = storageOf();
      const errors: string[] = [];
      for (const level of ["warn", "error"] as const)
        spyOn(storage.logger, level).mockImplementation((line) => void errors.push(String(line)));
      await uploadTo(storage, "a/pic.svg");
      const localPath = `${workspace}/silent.svg`;
      await Bun.write(localPath, "<svg/>");
      intercept = () => never();
      await inHurry(async (limits) => {
        const calls: Record<string, () => Promise<unknown>> = {
          list: () => storage.listObjects("a/"),
          names: () => storage.getDataList("a/"),
          size: () => storage.getDataSize("a/pic.svg"),
          json: () => storage.readDataAsJson("a/pic.svg"),
          read: () => storage.readReadyData("a/pic.svg"),
          save: () => storage.saveData({ path: "a/pic.svg", localPath: `${workspace}/silent.bin` }),
          copy: () => storage.copyData(copyOf("a/pic.svg", "b/copy.svg")),
          open: () => storage.makePublic("a/pic.svg"),
          file: () => storage.uploadDataFromLocal({ path: "a/new.svg", localPath }),
          stream: async () => await uploadTo(storage, "a/new.svg"),
        };
        for (const [name, call] of Object.entries(calls)) {
          const failure = await call().then(
            () => "answered",
            (error: Error) => error.message,
          );
          expect({ name, failure }).toEqual({ name, failure: "util.error.storageUnanswered" });
        }
        expect(await storage.deleteDataByPath("a/pic.svg")).toBe(false);
        expect(Math.min(...limits)).toBe(20_000);
        expect(Math.max(...limits)).toBe(300_000);
      });
    });

    test("ends a download it began, and gives a large upload the time a slow line takes", async () => {
      const storage = storageOf();
      intercept = (req) => {
        if (req.method !== "GET") return never();
        return new Response(
          new ReadableStream<Uint8Array>({ start: (controller) => controller.enqueue(bytesOf("half")) }),
        );
      };
      await inHurry(async (limits) => {
        const stream = await storage.readReadyData("a/pic.svg");
        await expect(new Response(stream).text()).rejects.toThrow("util.error.storageUnanswered");
        limits.length = 0;
        const body = new Blob([new Uint8Array(4 * 1024 * 1024)]).stream();
        await expect(storage.uploadDataFromReadableStream({ path: "a/big.bin", body })).rejects.toThrow(
          "util.error.storageUnanswered",
        );
        expect(limits.at(-1)).toBe(20_000 + (4 * 1024 * 1024) / 64);
      });
    });
  });
});
