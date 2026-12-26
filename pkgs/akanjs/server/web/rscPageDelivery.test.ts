import "react-dom/server.browser";
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import path from "node:path";
import { brotliDecompressSync, constants, gunzipSync } from "node:zlib";
import { AkanError } from "akanjs/base";
import { DEFAULT_AKAN_I18N } from "akanjs/common";
import { RouteClientCache } from "../artifact";
import { outletClientManifest, outletSsrModuleMap } from "../browser/rscOutletManifest.fixture";
import type { BaseBuildArtifact } from "../buildArtifact";
import { compressStreamResponse } from "../contentEncoding";
import { defaultAkanImageConfig } from "../imageConfig";
import { SessionRefresh } from "../sessionRefresh";
import { HtmlResultCache } from "./htmlResultCache";
import { RscWorker } from "./rscWorkerHost";
import { WebDocumentRoute } from "./webDocumentRoute";
import { WebRouteContext } from "./webRouteContext";
import { WebRscRoute } from "./webRscRoute";

const artifact: BaseBuildArtifact = {
  rscClientUrl: "/_akan/client/rsc.js",
  vendorMap: { react: "/_akan/client/react.js" },
  pagesBundlePath: path.join(import.meta.dir, "rscPageDelivery.fixture.tsx"),
  pagesBundleBuildId: 1,
  rscRuntimeClientManifest: outletClientManifest,
  rscRuntimeSsrManifest: { moduleLoading: null, moduleMap: outletSsrModuleMap },
  cssAssets: {},
  domains: [],
  subRoutes: {},
  basePaths: [],
  branches: [],
  i18n: DEFAULT_AKAN_I18N,
  imageConfig: defaultAkanImageConfig,
};
const workerEnv: Record<string, string> = {
  AKAN_RSC_WORKER_PATH: path.join(import.meta.dir, "../worker/rscWorker.tsx"),
  AKAN_PUBLIC_APP_NAME: "pagedelivery",
  AKAN_PUBLIC_REPO_NAME: "akanjs",
  AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
  AKAN_HTML_RESULT_CACHE: "0",
  AKAN_RSC_RESULT_CACHE: "0",
  AKAN_MEMORY_LOG_INTERVAL_MS: "20",
};
const savedEnv = Object.fromEntries(Object.keys(workerEnv).map((key) => [key, process.env[key]]));

const until = async (check: () => boolean) => {
  while (!check()) await Bun.sleep(5);
};
const rowsOf = (flight: string) => flight.match(/row \d+ of the list/g);
const unbrotli = (bytes: Uint8Array) =>
  brotliDecompressSync(bytes, { finishFlush: constants.BROTLI_OPERATION_FLUSH }).toString();

describe("the way of a page from its worker to the client", () => {
  let rsc: RscWorker;
  let server: Bun.Server<undefined>;
  let channelBytes = 0;

  const ask = async (at: string, headers: Record<string, string> = {}, signal?: AbortSignal) =>
    await fetch(`${server.url.origin}${at}`, { headers, signal, decompress: false });
  const move = async (page: string, encoding = "br", signal?: AbortSignal) =>
    await ask(`/__rsc?url=${encodeURIComponent(page)}`, { "accept-encoding": encoding }, signal);
  const channelBytesOf = async (run: () => Promise<unknown>) => {
    const before = channelBytes;
    await run();
    return channelBytes - before;
  };

  beforeAll(async () => {
    Object.assign(process.env, workerEnv);
    const spawn = Bun.spawn;
    const spawned = spyOn(Bun, "spawn").mockImplementation(((cmd: string[], options: { ipc?: unknown }) => {
      const ipc = options.ipc as (message: { data?: Uint8Array }) => void;
      return spawn(cmd, {
        ...options,
        ipc: (message: { data?: Uint8Array }) => {
          channelBytes += message.data?.buffer.byteLength ?? 0;
          ipc(message);
        },
      });
    }) as unknown as typeof Bun.spawn);
    rsc = new RscWorker(artifact);
    spawned.mockRestore();
    await rsc.ready;
    const context = new WebRouteContext({
      devScripts: null,
      artifact,
      prodMode: true,
      renderState: { buildId: 0, cssAssets: {}, cssBytesByUrl: {} },
      subRoutes: {},
      seedIndex: { entries: [], globalLayoutFiles: [] },
      routeCache: new RouteClientCache({
        buildRoute: async (routeId) => {
          throw new AkanError("artifactMissing", `no route build in this test: ${routeId}`);
        },
      }),
      hub: () => null,
    });
    const htmlCache = new HtmlResultCache({ prodMode: true, devRegistry: false });
    const documents = new WebDocumentRoute(context, { rsc, importMapKey: "k1", htmlCache });
    const navigations = new WebRscRoute(context, { rsc, importMapKey: "k1" }).routes() as Record<
      string,
      (req: Request) => Promise<Response>
    >;
    server = Bun.serve({
      port: 0,
      fetch: async (req) => {
        const url = new URL(req.url);
        const answered = navigations[url.pathname]?.(req) ?? documents.render(req, url);
        return compressStreamResponse(req, await answered);
      },
    });
  });

  afterAll(() => {
    void server.stop(true);
    rsc.kill();
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  test("a page crosses the channel all pages share in a fraction of its bytes", async () => {
    const plain = await (await move("/en/rows", "identity")).text();
    expect(plain).toContain("row 499 of the list");
    expect(plain.length).toBeGreaterThan(100_000);
    for (const run of [
      async () => await (await move("/en/rows")).bytes(),
      async () => await (await move("/en/rows", "identity")).text(),
      async () => await (await ask("/en/rows", { "accept-encoding": "identity" })).text(),
    ])
      expect(await channelBytesOf(run)).toBeLessThan(plain.length / 4);
  }, 20_000);

  test("a move is answered in the encoding its caller takes, and says so", async () => {
    const plain = await move("/en/rows", "identity");
    const rows = rowsOf(await plain.text());
    expect(rows).toHaveLength(500);
    expect(plain.headers.get("content-encoding")).toBeNull();
    expect(plain.headers.get("vary")).toContain("Accept-Encoding");
    for (const [accepted, encoding, decode] of [
      ["gzip, deflate, br", "br", brotliDecompressSync],
      ["gzip", "gzip", gunzipSync],
    ] as const) {
      const response = await move("/en/rows", accepted);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-encoding")).toBe(encoding);
      expect(response.headers.get("vary")).toBe("Accept-Encoding");
      expect(response.headers.get("content-type")).toBe("text/x-component; charset=utf-8");
      expect(rowsOf(decode(await response.bytes()).toString())).toEqual(rows);
    }
    const missing = await move("/en/nowhere");
    expect(missing.status).toBe(404);
    expect(missing.headers.get("content-encoding")).toBe("br");
    expect(brotliDecompressSync(await missing.bytes()).length).toBeGreaterThan(0);
  }, 20_000);

  test("what a page has drawn reaches the client while the rest of it still waits", async () => {
    const response = await move("/en/slow");
    const seen: string[] = [];
    let wire: Uint8Array = new Uint8Array();
    for await (const chunk of response.body ?? []) {
      wire = Buffer.concat([wire, chunk]);
      seen.push(unbrotli(wire));
    }
    expect(seen[0]).toContain("shell content");
    expect(seen[0]).not.toContain("late content");
    expect(brotliDecompressSync(wire).toString()).toContain("late content");
  }, 20_000);

  test("a session renewed on the way is set beside the encoded page", async () => {
    SessionRefresh.use(() => ["session=renewed; Path=/"]);
    try {
      const response = await ask(`/__rsc?url=${encodeURIComponent("/en/rows")}`, {
        "accept-encoding": "br",
        cookie: "session=old",
      });
      expect(response.headers.getSetCookie()).toEqual(["session=renewed; Path=/"]);
      expect(response.headers.get("content-encoding")).toBe("br");
      expect(brotliDecompressSync(await response.bytes()).toString()).toContain("row 499 of the list");
    } finally {
      SessionRefresh.use(null);
    }
  }, 20_000);

  test("a client that goes away ends the render it asked for", async () => {
    const leaving = new AbortController();
    const response = await move("/en/pending", "br", leaving.signal);
    const reader = response.body?.getReader();
    expect((await reader?.read())?.done).toBe(false);
    await until(() => rsc.getMetrics().rscInFlightRenderCount === 1);
    leaving.abort();
    await until(() => rsc.getMetrics().rscInFlightRenderCount === 0);
    expect(rsc.getMetrics().rscPendingRenderCount).toBe(0);
  }, 20_000);

  test("a worker that ends in the middle of a page cuts its body short, never closes it as whole", async () => {
    const response = await move("/en/dying");
    expect(response.status).toBe(200);
    let wire: Uint8Array = new Uint8Array();
    const read = (async () => {
      for await (const chunk of response.body ?? []) wire = Buffer.concat([wire, chunk]);
      return "whole";
    })();
    expect(await read.catch(() => "cut")).toBe("cut");
    expect(unbrotli(wire)).toContain("shell content");
    await until(() => rsc.status === "ready");
    expect((await move("/en/rows")).status).toBe(200);
  }, 20_000);
});
