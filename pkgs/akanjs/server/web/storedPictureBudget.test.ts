import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Any } from "akanjs/base";
import { adapt, getDefaultInjectRegistry, getDefaultLiveRegistry } from "akanjs/service";
import type { Endpoint } from "../../signal/endpoint";
import { buildEndpoint } from "../../signal/endpointInfo";
import { EndpointRateLimit } from "../../signal/endpointRateLimit";
import type { Guard } from "../../signal/guard";
import { Public } from "../../signal/guards";
import { SignalContext } from "../../signal/signalContext";
import { TestFolders } from "../../test/testFolders";
import type { RequestSeries } from "../metrics/requestMetrics";
import { httpEndpointHandler } from "../resolver/httpEndpointHandler";
import type { HttpRoutes } from "../routeTypes";
import { ImageOptimizer } from "./imageOptimizer";
import { StoredFiles } from "./storedFiles";

const onePixelPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const adaptor = new (adapt("storedPictureBudget"))();

describe("stored pictures of an app that limits the calls of each visitor", () => {
  let root: string;
  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), "stored-picture-budget-"));
    await Bun.write(path.join(root, "photo.jpg"), await new Bun.Image(onePixelPng).resize(1_000).jpeg().bytes());
  });
  afterAll(() => TestFolders.remove(root));
  beforeEach(() => {
    EndpointRateLimit.reset();
    SignalContext.setHttpPeerResolver(() => ({ address: "198.51.100.1", port: 40_000 }));
  });
  afterEach(() => {
    EndpointRateLimit.reset();
    SignalContext.setHttpPeerResolver(null);
  });

  test("a page of 40 new ones is shown whole where a minute allows 60 calls", async () => {
    EndpointRateLimit.configure({ enabled: true, budget: { calls: 60 } });
    const endpointInfo = buildEndpoint
      .query(Any, { guards: [Public] })
      .exec(() => new Response(Bun.file(path.join(root, "photo.jpg")).stream()));
    const GET = async (req: Bun.BunRequest) =>
      (await SignalContext.try(adaptor, endpointInfo, "getBlob", async () => {
        const context = await new SignalContext("getBlob", req, {
          endpointInfo,
          adaptor,
          registry: getDefaultInjectRegistry(),
          env: {} as never,
          live: getDefaultLiveRegistry(),
          middleware: new Map(),
        }).init();
        return (await context.exec()) as Response;
      })) as Response;
    const optimizer = new ImageOptimizer({
      publicDir: path.join(root, "public"),
      cacheDir: path.join(root, "cache"),
      prodMode: true,
      storedFiles: StoredFiles.of(
        { "localFile/getBlob/*": { GET } } as unknown as HttpRoutes,
        (route) => `/api/${route}`,
      ),
    });
    const ask = async (name: string) => {
      const query = new URLSearchParams({ url: `/api/localFile/getBlob/${name}`, w: "640", q: "75" });
      const { status, headers } = await optimizer.handle(new Request(`http://app.test/_akan/image?${query}`));
      if (status !== 307) return status;
      return (await GET(new Request(`http://app.test${headers.get("location")}`) as Bun.BunRequest)).status;
    };
    const statuses = await Promise.all(Array.from({ length: 40 }, (_, n) => ask(`photo-${n}.jpg`)));
    expect(statuses.filter((status) => status !== 200)).toEqual([]);
  });

  test("a new one is counted as the one call it is, and its guards are asked at both reads", async () => {
    EndpointRateLimit.configure({ enabled: true, budget: { calls: 1 } });
    const [asked, counted] = [[] as string[], [] as number[]];
    class WhileOpen implements Guard {
      static readonly scope = "resource";
      canPass(context: SignalContext) {
        const { pathname } = new URL(context.getHttpContext().req.url);
        return asked.push(path.basename(pathname)) !== 4;
      }
    }
    const endpointInfo = buildEndpoint
      .query(Any, { guards: [WhileOpen] })
      .exec(() => new Response(Bun.file(path.join(root, "photo.jpg")).stream()));
    const calls = { observe: (status: number) => void counted.push(status) } as unknown as RequestSeries;
    const GET = httpEndpointHandler(calls, "getBlob", endpointInfo, adaptor as unknown as Endpoint, {
      registry: getDefaultInjectRegistry(),
      env: {} as never,
      live: getDefaultLiveRegistry(),
      middleware: new Map(),
    });
    const optimizer = new ImageOptimizer({
      publicDir: path.join(root, "public"),
      cacheDir: path.join(root, "cache-guarded"),
      prodMode: true,
      storedFiles: StoredFiles.of(
        { "localFile/getBlob/*": { GET } } as unknown as HttpRoutes,
        (route) => `/api/${route}`,
      ),
    });
    const ask = async (name: string, address: string) => {
      SignalContext.setHttpPeerResolver(() => ({ address, port: 40_000 }));
      const query = new URLSearchParams({ url: `/api/localFile/getBlob/${name}`, w: "640", q: "75" });
      return (await optimizer.handle(new Request(`http://app.test/_akan/image?${query}`))).status;
    };
    expect(await ask("open.jpg", "198.51.100.1")).toBe(200);
    expect(await ask("closed-meanwhile.jpg", "198.51.100.2")).toBe(307);
    expect(asked).toEqual(["open.jpg", "open.jpg", "closed-meanwhile.jpg", "closed-meanwhile.jpg"]);
    expect(counted).toEqual([200, 200]);
  });
});
