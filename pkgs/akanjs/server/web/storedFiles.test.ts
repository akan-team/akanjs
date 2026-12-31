import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { HttpRoutes } from "../routeTypes";
import { ImageOptimizer } from "./imageOptimizer";
import { StoredFiles } from "./storedFiles";

const onePixelPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const stored = "/api/localFile/getBlob/memo/a.png";
const under = (prefix: string) => (route: string) => `${prefix}/${route}`;

let root: string;
let picture: Uint8Array<ArrayBuffer>;
let asked: Request[] = [];
let answer: () => Response;
let count = 0;

const optimizerOf = (config: { maxRemoteBytes?: number } = {}) => {
  const routes = {
    "localFile/getBlob/*": {
      GET: async (req: Request) => {
        asked.push(req);
        return answer();
      },
    },
  } as unknown as HttpRoutes;
  count += 1;
  return new ImageOptimizer({
    publicDir: path.join(root, "public"),
    cacheDir: path.join(root, `cache-${count}`),
    prodMode: true,
    config,
    storedFiles: StoredFiles.of(routes, under("/api")),
  });
};
const request = (url: string, headers: Record<string, string> = {}) =>
  new Request(`http://app.test/_akan/image?${new URLSearchParams({ url, w: "32", q: "75" })}`, {
    headers: { accept: "image/webp", ...headers },
  });

describe("a stored picture through the image optimizer", () => {
  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), "stored-files-"));
    picture = new Uint8Array(await new Bun.Image(onePixelPng).resize(64).png().bytes());
    await Bun.write(path.join(root, "public/photo.png"), picture);
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });
  beforeEach(() => {
    asked = [];
    answer = () => new Response(picture);
  });

  test("is read from its route and shrunk, under a relative address and one a development server stored", async () => {
    const network = spyOn(globalThis, "fetch");
    try {
      const optimizer = optimizerOf();
      for (const url of [stored, `http://localhost:9500${stored}`, `http://localhost${stored}?v=1`]) {
        const response = await optimizer.handle(request(url));
        expect(response.status).toBe(200);
        expect(response.headers.get("content-type")).toBe("image/webp");
        expect(response.headers.get("cache-control")).toStartWith("public");
      }
      const [first, toBeShrunk, ...others] = asked.map((req) => new URL(req.url).pathname);
      expect([first, toBeShrunk, others]).toEqual([stored, stored, [stored, stored]]);
      expect(network).not.toHaveBeenCalled();
    } finally {
      network.mockRestore();
    }
  });

  test("is asked for without the caller's login, and sent to the browser when the route refuses it so", async () => {
    answer = () => new Response("no", { status: 403 });
    const response = await optimizerOf().handle(request(stored, { cookie: "jwt=secret", authorization: "Bearer x" }));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(stored);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(asked[0]?.headers.get("cookie")).toBeNull();
    expect(asked[0]?.headers.get("authorization")).toBeNull();
  });

  test("is not served from the cache once it is removed or closed off", async () => {
    const optimizer = optimizerOf();
    expect((await optimizer.handle(request(stored))).status).toBe(200);
    answer = () => new Response("gone", { status: 404 });
    expect((await optimizer.handle(request(stored))).status).toBe(404);
    answer = () => new Response("no", { status: 401 });
    expect((await optimizer.handle(request(stored))).status).toBe(307);
  });

  test("is left to the browser when it is private, or too large to work on", async () => {
    answer = () => new Response(picture, { headers: { "cache-control": "private, max-age=60" } });
    expect((await optimizerOf().handle(request(stored))).status).toBe(307);
    answer = () => new Response(picture);
    expect((await optimizerOf({ maxRemoteBytes: 16 }).handle(request(stored))).status).toBe(307);
  });

  test("lets the shell of an app read its pixels, and no other site, also one left to the browser", async () => {
    const optimizer = optimizerOf();
    const read = async (origin?: string) => {
      const response = await optimizer.handle(request(stored, origin ? { origin } : {}));
      return [response.status, response.headers.get("access-control-allow-origin"), response.headers.get("vary")];
    };
    expect(await read("app://localhost")).toEqual([200, "app://localhost", "Accept, Origin"]);
    expect(await read("https://app.localhost")).toEqual([200, "https://app.localhost", "Accept, Origin"]);
    expect(await read("https://evil.example")).toEqual([200, null, "Accept, Origin"]);
    expect(await read()).toEqual([200, null, "Accept, Origin"]);
    answer = () => new Response("no", { status: 401 });
    expect((await read("app://localhost")).slice(0, 2)).toEqual([307, "app://localhost"]);
  });

  test("does not open any other endpoint or address of this machine", async () => {
    const optimizer = optimizerOf();
    const refusals: [url: string, status: number][] = [
      ["/api/localFile/getBlob/../../user/me", 404],
      ["/api/user/me", 404],
      ["http://localhost:9500/api/user/me", 400],
      [`http://127.0.0.1:9500${stored}`, 400],
      [`https://localhost.evil.example${stored}`, 400],
    ];
    for (const [url, status] of refusals)
      expect([url, (await optimizer.handle(request(url))).status]).toEqual([url, status]);
    expect(asked).toEqual([]);
    expect((await optimizer.handle(request("/photo.png"))).status).toBe(200);
  });

  test("an app without the route has no stored files", () => {
    expect(StoredFiles.of({ "user/me": () => new Response() }, under("/api"))).toBeNull();
    expect(StoredFiles.of(undefined, under("/api"))).toBeNull();
  });
});
