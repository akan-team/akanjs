import { describe, expect, spyOn, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { brotliCompressSync, brotliDecompressSync } from "node:zlib";
import { AkanError, getEnv } from "akanjs/base";
import { DEFAULT_AKAN_I18N, Logger } from "akanjs/common";
import { createRequestStore, SessionCookie } from "akanjs/fetch";
import { signOutsKeyOf } from "../../client/storageKeys";
import { signedInPeople } from "../../common/signedInPeople";
import { TestFolders } from "../../test/testFolders";
import type { RouteSeedIndex, RoutesManifest } from "../artifact";
import type { BaseBuildArtifact } from "../buildArtifact";
import { encodeBody } from "../contentEncoding";
import { DevWebSurface } from "../hmr/devWebSurface";
import { defaultAkanImageConfig } from "../imageConfig";
import { metricRegistry } from "../metrics/metricRegistry";
import { ProxiedAnswer } from "../proxy/proxiedAnswer";
import type { ServerListener } from "../routing/serverListener";
import { ServerMetrics } from "../serverMetrics";
import { SessionRefresh } from "../sessionRefresh";
import {
  createRouteCacheEntry,
  isPublicRouteCacheableRequest,
  resolveRouteCacheStoreTtl,
  type RouteCacheInvalidation,
  type RouteCacheRenderState,
  shouldStoreRouteCache,
} from "../shared/cachePolicy";
import { RouteCacheTally } from "../shared/routeCacheTally";
import {
  AKAN_RSC_DICTIONARY_HEADER,
  AKAN_RSC_IMPORT_MAP_HEADER,
  AKAN_RSC_NOT_FOUND_HEADER,
  AKAN_RSC_PREFETCH_HEADER,
  encodeAkanRouterState,
  encodeAkanRscPatchSegmentPath,
} from "../shared/routeState";
import type { RscTraceMetadata, SsrLateControl } from "../shared/ssrTypes";
import {
  cacheHtmlWhileStreaming,
  DEFAULT_HTML_RESULT_CACHE_MAX_BODY_BYTES,
  resolveHtmlRouteCacheStoreTtl,
} from "./htmlResultCache";
import {
  createRscNavigationStreamResponse,
  createRscNotFoundFallbackResponse,
  createRscRedirectResponse,
  createRscStreamResponse,
} from "./rscResponse";
import type { RscRenderResult } from "./rscWorkerHost";
import { SsrFromRscRenderer } from "./ssrFromRscRenderer";
import { cancelStreamForHeadResponse } from "./webDocumentRoute";
import { WebRouteContext } from "./webRouteContext";
import { WebRouter } from "./webRouter";
import { normalizeRscTargetUrlForHostBasePath } from "./webRscRoute";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const streamOf = (text: string) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(text));
      controller.close();
    },
  });

const setEnv = (key: string, value: string | undefined) => {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
};

const withEnv = async <T>(key: string, value: string | undefined, run: () => Promise<T>) => {
  const previous = process.env[key];
  setEnv(key, value);
  try {
    return await run();
  } finally {
    setEnv(key, previous);
  }
};

type FullSsrHandler = (req: Request) => Response | Promise<Response>;
type RouteHandler = (req: Request) => Response | Promise<Response>;

interface FakeRscWorker {
  renderCalls: Request[];
  invalidations: Array<string | RouteCacheInvalidation | undefined>;
  ready: Promise<void>;
  renderWithMeta(
    req: Request,
    input?: { clientManifest?: Record<string, unknown>; prefetch?: boolean },
  ): Promise<RscRenderResult>;
  invalidateRouteResultCache(invalidation?: string | RouteCacheInvalidation): void;
  kill(): void;
  reload(): Promise<unknown>;
  getMetrics(): Record<string, unknown>;
  metricFamilies(): never[];
}

function createFakeRscWorker(
  resolveRenderState: (
    req: Request,
    callIndex: number,
  ) => {
    cacheState?: RouteCacheRenderState;
    lateControl?: SsrLateControl | null;
    lateControlAfterMs?: number;
    status?: number;
  } = () => ({ cacheState: { cacheable: true, revalidate: 5 } }),
): FakeRscWorker {
  return {
    renderCalls: [],
    invalidations: [],
    ready: Promise.resolve(),
    async renderWithMeta(req) {
      this.renderCalls.push(req);
      const state = resolveRenderState(req, this.renderCalls.length);
      return {
        type: "stream",
        stream: streamOf("0:null\n"),
        status: state.status,
        lateControl:
          state.lateControlAfterMs === undefined
            ? Promise.resolve(state.lateControl ?? null)
            : sleep(state.lateControlAfterMs).then(() => state.lateControl ?? null),
        cacheState: Promise.resolve(state.cacheState ?? { cacheable: true, revalidate: 5 }),
        cancel: () => {},
      };
    },
    invalidateRouteResultCache(invalidation) {
      this.invalidations.push(invalidation);
    },
    kill() {},
    async reload() {},
    getMetrics() {
      return {};
    },
    metricFamilies() {
      return [];
    },
  };
}

function createTestArtifact(): BaseBuildArtifact {
  return {
    rscClientUrl: "/_akan/rsc-client.js",
    vendorMap: {},
    pagesBundlePath: "/tmp/akan-test-pages.js",
    pagesBundleBuildId: 1,
    cssAssets: {},
    domains: [],
    subRoutes: {},
    basePaths: [],
    branches: [],
    i18n: DEFAULT_AKAN_I18N,
    imageConfig: defaultAkanImageConfig,
  };
}

async function withFullSsrCacheHarness<T>(
  run: (input: {
    fullSsr: FullSsrHandler;
    renderEnvRoutes: Record<string, RouteHandler>;
    fakeWorker: FakeRscWorker;
    router: WebRouter;
  }) => Promise<T>,
  options: {
    artifact?: BaseBuildArtifact;
    worker?: FakeRscWorker;
    nodeEnv?: string;
    commandType?: string;
    htmlCacheEnabled?: string;
    htmlCachePaths?: string;
    htmlCacheMaxBodyBytes?: string;
    htmlCacheTtl?: string;
    appDir?: string;
    web?: { ssr: boolean; csr: boolean };
    prebuilt?: RoutesManifest;
    seedIndex?: RouteSeedIndex;
    onRenderInput?: (input: Parameters<SsrFromRscRenderer["render"]>[0]) => void;
    renderBody?: (pathname: string) => string;
    renderStream?: () => ReadableStream<Uint8Array>;
  } = {},
): Promise<T> {
  const envSnapshot = {
    NODE_ENV: process.env.NODE_ENV,
    AKAN_COMMAND_TYPE: process.env.AKAN_COMMAND_TYPE,
    AKAN_PUBLIC_APP_NAME: process.env.AKAN_PUBLIC_APP_NAME,
    AKAN_PUBLIC_REPO_NAME: process.env.AKAN_PUBLIC_REPO_NAME,
    AKAN_PUBLIC_SERVE_DOMAIN: process.env.AKAN_PUBLIC_SERVE_DOMAIN,
    AKAN_PUBLIC_OPERATION_MODE: process.env.AKAN_PUBLIC_OPERATION_MODE,
    AKAN_APP_DIR: process.env.AKAN_APP_DIR,
    AKAN_HTML_RESULT_CACHE: process.env.AKAN_HTML_RESULT_CACHE,
    AKAN_HTML_RESULT_CACHE_PATHS: process.env.AKAN_HTML_RESULT_CACHE_PATHS,
    AKAN_HTML_RESULT_CACHE_EXCLUDE_PATHS: process.env.AKAN_HTML_RESULT_CACHE_EXCLUDE_PATHS,
    AKAN_HTML_RESULT_CACHE_TTL: process.env.AKAN_HTML_RESULT_CACHE_TTL,
    AKAN_HTML_RESULT_CACHE_MAX_BODY_BYTES: process.env.AKAN_HTML_RESULT_CACHE_MAX_BODY_BYTES,
  };
  process.env.NODE_ENV = options.nodeEnv ?? "production";
  setEnv("AKAN_COMMAND_TYPE", options.commandType);
  process.env.AKAN_PUBLIC_APP_NAME = "akan-test";
  process.env.AKAN_PUBLIC_REPO_NAME = "akan";
  process.env.AKAN_PUBLIC_SERVE_DOMAIN = "example.test";
  process.env.AKAN_PUBLIC_OPERATION_MODE = "local";
  setEnv("AKAN_APP_DIR", options.appDir);
  setEnv("AKAN_HTML_RESULT_CACHE", options.htmlCacheEnabled);
  setEnv("AKAN_HTML_RESULT_CACHE_PATHS", options.htmlCachePaths);
  delete process.env.AKAN_HTML_RESULT_CACHE_EXCLUDE_PATHS;
  process.env.AKAN_HTML_RESULT_CACHE_TTL = options.htmlCacheTtl ?? "30";
  setEnv("AKAN_HTML_RESULT_CACHE_MAX_BODY_BYTES", options.htmlCacheMaxBodyBytes);

  const originalRender = SsrFromRscRenderer.prototype.render;
  let renderCount = 0;
  SsrFromRscRenderer.prototype.render = async (
    input: Parameters<SsrFromRscRenderer["render"]>[0],
  ): Promise<ReadableStream<Uint8Array>> => {
    options.onRenderInput?.(input);
    renderCount += 1;
    const pathname = input.request ? new URL(input.request.url).pathname : "/unknown";
    if (options.renderStream) return options.renderStream();
    return streamOf(
      `<html><body>${pathname}:render-${renderCount}${options.renderBody?.(pathname) ?? ""}</body></html>`,
    );
  };

  const fakeWorker = options.worker ?? createFakeRscWorker();
  const router = new WebRouter({
    artifact: options.artifact ?? createTestArtifact(),
    web: options.web ?? { ssr: true, csr: true },
    cssBytesByUrl: {},
    rsc: fakeWorker as never,
    seedIndex: options.seedIndex ?? { entries: [], globalLayoutFiles: [] },
    upgradeHmrWs: () => false,
    prebuilt: options.prebuilt,
    devSurface: DevWebSurface,
  });

  try {
    const { renderEnvRoutes } = await router.initializeRoute();
    const fullSsr = renderEnvRoutes["/*"] as unknown as FullSsrHandler;
    return await run({ fullSsr, renderEnvRoutes: renderEnvRoutes as Record<string, RouteHandler>, fakeWorker, router });
  } finally {
    router.dispose();
    SsrFromRscRenderer.prototype.render = originalRender;
    for (const [key, value] of Object.entries(envSnapshot)) setEnv(key, value);
  }
}

describe("WebRouter file names", () => {
  test("a name no file and no page has is a 404 the page worker is never asked for", async () => {
    const seedIndex: RouteSeedIndex = {
      entries: ["/:lang", "/:lang/about"].map((pattern) => ({ routeId: pattern, pattern, seeds: [] })),
      globalLayoutFiles: [],
    };
    await withFullSsrCacheHarness(
      async ({ fullSsr, fakeWorker }) => {
        for (const pathname of ["/llms.txt", "/manifest.json", "/wp-login.php", "/apple-touch-icon.png", "/.env"]) {
          const res = await fullSsr(new Request(`https://example.test${pathname}`));
          expect(`${pathname} ${res.status} ${await res.text()}`).toBe(`${pathname} 404 Not Found`);
        }
        expect(fakeWorker.renderCalls).toHaveLength(0);
      },
      { seedIndex, web: { ssr: true, csr: false } },
    );
  });
});

describe("WebRouter RSC target normalization", () => {
  test("maps public host paths to the hidden basePath route for RSC navigation", () => {
    const target = new URL("https://akanjs.com/en/docs/intro/quickstart");

    const normalized = normalizeRscTargetUrlForHostBasePath(target, {
      basePath: "akanjs",
      i18n: DEFAULT_AKAN_I18N,
    });

    expect(normalized.url.href).toBe("https://akanjs.com/en/akanjs/docs/intro/quickstart");
    expect(normalized.basePath).toBe("akanjs");
  });

  test("maps debug public paths by matching configured basePath route seeds", () => {
    const target = new URL("https://akanjs-debug.akanjs.com/en/references/cli/overview");

    const normalized = normalizeRscTargetUrlForHostBasePath(target, {
      basePath: null,
      basePaths: ["office", "akanjs", "soft"],
      i18n: DEFAULT_AKAN_I18N,
      seedEntries: [
        {
          routeId: "/:lang/akanjs/references/cli/overview",
          pattern: "/:lang/akanjs/references/cli/overview",
          seeds: [],
        },
      ],
    });

    expect(normalized.url.href).toBe("https://akanjs-debug.akanjs.com/en/akanjs/references/cli/overview");
    expect(normalized.basePath).toBe("akanjs");
  });

  test("does not duplicate an already internal basePath route", () => {
    const target = new URL("https://akanjs.com/en/akanjs/docs/intro/quickstart");

    const normalized = normalizeRscTargetUrlForHostBasePath(target, {
      basePath: "akanjs",
      i18n: DEFAULT_AKAN_I18N,
    });

    expect(normalized.url.href).toBe("https://akanjs.com/en/akanjs/docs/intro/quickstart");
    expect(normalized.basePath).toBe("akanjs");
  });

  test("confines a sub-route host to its own basePath, as a page load on that host is", () => {
    const seedEntries = [
      { routeId: "/:lang/soft/home", pattern: "/:lang/soft/home", seeds: [] },
      { routeId: "/:lang/office/admin", pattern: "/:lang/office/admin", seeds: [] },
    ];
    const onSoftHost = (
      pathname: string,
      basePaths = ["soft", "office"],
      seeds: typeof seedEntries | undefined = seedEntries,
    ) => {
      const normalized = normalizeRscTargetUrlForHostBasePath(new URL(`https://soft.akanjs.com${pathname}?tab=1`), {
        basePath: "soft",
        basePaths,
        i18n: DEFAULT_AKAN_I18N,
        seedEntries: seeds,
      });
      return `${normalized.url.pathname}${normalized.url.search} [${normalized.basePath}]`;
    };

    expect(onSoftHost("/en/home")).toBe("/en/soft/home?tab=1 [soft]");
    expect(onSoftHost("/en/soft/home")).toBe("/en/soft/home?tab=1 [soft]");
    expect(onSoftHost("/en/admin")).toBe("/en/soft/admin?tab=1 [soft]");
    expect(onSoftHost("/en/office/admin")).toBe("/en/soft/office/admin?tab=1 [soft]");
    expect(onSoftHost("/en")).toBe("/en/soft?tab=1 [soft]");
    expect(onSoftHost("/en/soft/foo", ["office", "soft"], undefined)).toBe("/en/soft/foo?tab=1 [soft]");
  });
});

describe("WebRouter sub route host resolution", () => {
  const artifactWithSubRoutes = (): BaseBuildArtifact => ({
    ...createTestArtifact(),
    subRoutes: { soft: ["soft.example.test"] },
    basePaths: ["soft"],
  });

  async function rscBasePathFor(
    headers: Record<string, string>,
    { env }: { env?: string } = {},
  ): Promise<string | null> {
    return await withEnv("AKAN_SUB_ROUTE_HOSTS", env, () =>
      withFullSsrCacheHarness(
        async ({ renderEnvRoutes, fakeWorker }) => {
          await renderEnvRoutes["/__rsc"](new Request("http://internal/__rsc?url=%2Fen%2Fhome", { headers }));
          return fakeWorker.renderCalls[0]?.headers.get("x-base-path") ?? null;
        },
        { artifact: artifactWithSubRoutes() },
      ),
    );
  }

  test("falls back to a host injected through AKAN_SUB_ROUTE_HOSTS", async () => {
    await expect(rscBasePathFor({ host: "soft-suite.try.example.test" })).resolves.toBeNull();
    await expect(
      rscBasePathFor({ host: "soft-suite.try.example.test" }, { env: "soft=soft-suite.try.example.test" }),
    ).resolves.toBe("soft");
  });

  test("keeps matching the hosts baked into the artifact", async () => {
    await expect(
      rscBasePathFor({ host: "soft.example.test" }, { env: "soft=soft-suite.try.example.test" }),
    ).resolves.toBe("soft");
  });

  test("ignores an env basePath this build does not serve", async () => {
    await expect(
      rscBasePathFor({ host: "nope.try.example.test" }, { env: "nope=nope.try.example.test" }),
    ).resolves.toBeNull();
  });

  test("ignores an x-base-path header naming an unknown basePath", async () => {
    await expect(rscBasePathFor({ host: "soft.example.test", "x-base-path": "nonsense" })).resolves.toBe("soft");
    await expect(rscBasePathFor({ host: "akanjs.example.test", "x-base-path": "soft" })).resolves.toBe("soft");
  });

  test("matches the first host of a multi-hop x-forwarded-host", async () => {
    await expect(
      rscBasePathFor({ host: "internal", "x-forwarded-host": "soft.example.test, lb.internal:8080" }),
    ).resolves.toBe("soft");
  });

  test("hands an RSC navigation the locale and public path LocaleWebProxy gives a page load of the same URL", async () => {
    const renderHeaders = await withFullSsrCacheHarness(
      async ({ renderEnvRoutes, fakeWorker }) => {
        await renderEnvRoutes["/__rsc"](
          new Request("http://internal/__rsc?url=%2Fko%2Fdocs%2Fintro", {
            headers: { host: "soft.example.test", "x-path": "/spoofed" },
          }),
        );
        return fakeWorker.renderCalls[0]?.headers;
      },
      { artifact: artifactWithSubRoutes() },
    );

    expect(renderHeaders?.get("x-base-path")).toBe("soft");
    expect(renderHeaders?.get("x-locale")).toBe("ko");
    expect(renderHeaders?.get("x-path")).toBe("/docs/intro");
  });

  test('routes an unprefixed RSC navigation under the default locale when localePrefix is "as-needed"', async () => {
    const renderOf = async (target: string) =>
      await withFullSsrCacheHarness(
        async ({ renderEnvRoutes, fakeWorker }) => {
          await renderEnvRoutes["/__rsc"](
            new Request(`http://internal/__rsc?url=${encodeURIComponent(target)}`, {
              headers: { host: "akanjs.example.test" },
            }),
          );
          const call = fakeWorker.renderCalls[0];
          return call
            ? `${new URL(call.url).pathname} [${call.headers.get("x-locale")} ${call.headers.get("x-path")}]`
            : null;
        },
        { artifact: { ...createTestArtifact(), i18n: { ...DEFAULT_AKAN_I18N, localePrefix: "as-needed" } } },
      );

    expect(await renderOf("/pokemon/deoxys")).toBe("/en/pokemon/deoxys [en /pokemon/deoxys]");
    expect(await renderOf("/")).toBe("/en/ [en /]");
    expect(await renderOf("/ko/pokemon/deoxys")).toBe("/ko/pokemon/deoxys [ko /pokemon/deoxys]");
  });

  test("renders an RSC navigation on a sub-route host inside that host's basePath only", async () => {
    const rendered = await withFullSsrCacheHarness(
      async ({ renderEnvRoutes, fakeWorker }) => {
        await renderEnvRoutes["/__rsc"](
          new Request("http://internal/__rsc?url=%2Fen%2Foffice%2Fadmin", { headers: { host: "soft.example.test" } }),
        );
        const call = fakeWorker.renderCalls[0];
        return call ? `${new URL(call.url).pathname} [${call.headers.get("x-base-path")}]` : null;
      },
      { artifact: { ...artifactWithSubRoutes(), basePaths: ["soft", "office"] } },
    );

    expect(rendered).toBe("/en/soft/office/admin [soft]");
  });
});

describe("WebRouter import map skew", () => {
  const artifactWithStoreVendor = (url: string): BaseBuildArtifact => ({
    ...createTestArtifact(),
    vendorMap: { "akanjs/store": url },
  });
  const importMapKeyOf = async (artifact: BaseBuildArtifact) => {
    const inputs: Array<Parameters<SsrFromRscRenderer["render"]>[0]> = [];
    await withFullSsrCacheHarness(
      async ({ fullSsr }) => {
        await fullSsr(new Request("https://example.test/en/docs"));
      },
      { artifact, onRenderInput: (input) => inputs.push(input) },
    );
    return inputs[0]?.bootstrapData?.importMapKey ?? "";
  };
  const navigateWith = async (headers: Record<string, string>) =>
    await withFullSsrCacheHarness(
      async ({ renderEnvRoutes, fakeWorker }) => {
        const res = await renderEnvRoutes["/__rsc"](
          new Request("https://example.test/__rsc?url=%2Fen%2Fdocs", { headers }),
        );
        return { status: res.status, rendered: fakeWorker.renderCalls.length };
      },
      { artifact: artifactWithStoreVendor("/_akan/client/store-b.js") },
    );

  test("refuses, unrendered, an RSC navigation from a document another build's import map loaded", async () => {
    const before = await importMapKeyOf(artifactWithStoreVendor("/_akan/client/store-a.js"));
    const current = await importMapKeyOf(artifactWithStoreVendor("/_akan/client/store-b.js"));

    expect(before).not.toBe("");
    expect(current).not.toBe(before);
    expect(await navigateWith({ [AKAN_RSC_IMPORT_MAP_HEADER]: before })).toEqual({ status: 409, rendered: 0 });
    expect(await navigateWith({ [AKAN_RSC_IMPORT_MAP_HEADER]: current })).toEqual({ status: 200, rendered: 1 });
  });

  test("renders a navigation from a document that names no import map, as one served before the check", async () => {
    expect(await navigateWith({})).toEqual({ status: 200, rendered: 1 });
  });
});

describe("WebRouter session refresh", () => {
  const renewed = ["jwt=new-access; Path=/; HttpOnly", "refresh=new-refresh; Path=/; HttpOnly"];
  const sent = "theme=dark; jwt=expired; refresh=old-refresh";
  const withRefresh = async <T>(run: (requests: Request[]) => Promise<T>) => {
    const requests: Request[] = [];
    SessionRefresh.use((request) => {
      requests.push(request);
      return renewed;
    });
    try {
      return await run(requests);
    } finally {
      SessionRefresh.use(null);
    }
  };
  const redirectingWorker = (): FakeRscWorker => ({
    ...createFakeRscWorker(),
    async renderWithMeta(req) {
      this.renderCalls.push(req);
      return { type: "redirect", location: "/en/signin", method: "replace", status: 307 };
    },
  });

  test("renders a page with the renewed session and answers it with the cookies, uncacheable", async () => {
    await withRefresh(async (requests) => {
      let storeCookie: string | null | undefined;
      const { response, renderCookie } = await withFullSsrCacheHarness(
        async ({ fullSsr, fakeWorker }) => {
          const response = await fullSsr(new Request("http://localhost/en/home", { headers: { cookie: sent } }));
          await response.text();
          return { response, renderCookie: fakeWorker.renderCalls[0]?.headers.get("cookie") };
        },
        {
          htmlCacheEnabled: "1",
          onRenderInput: (input) => {
            storeCookie = input.requestStore?.request.headers.get("cookie");
          },
        },
      );

      expect(requests.map((request) => new URL(request.url).pathname)).toEqual(["/en/home"]);
      expect(renderCookie).toBe("theme=dark; jwt=new-access; refresh=new-refresh");
      expect(storeCookie).toBe("theme=dark; jwt=new-access; refresh=new-refresh");
      expect(response.headers.getSetCookie()).toEqual(renewed);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(response.headers.get("x-akan-cache")).toBe("BYPASS");
    });
  });

  test("answers the page's redirect and an RSC navigation, redirect or not, with the renewed cookies", async () => {
    await withRefresh(async () => {
      const redirect = await withFullSsrCacheHarness(
        async ({ fullSsr }) => await fullSsr(new Request("http://localhost/en/admin", { headers: { cookie: sent } })),
        { worker: redirectingWorker() },
      );
      expect(redirect.status).toBe(307);
      expect(redirect.headers.getSetCookie()).toEqual(renewed);

      const navigations = await Promise.all(
        [createFakeRscWorker(), redirectingWorker()].map((worker) =>
          withFullSsrCacheHarness(
            async ({ renderEnvRoutes, fakeWorker }) => {
              const response = await renderEnvRoutes["/__rsc"](
                new Request("http://localhost/__rsc?url=%2Fen%2Fadmin", {
                  headers: { host: "localhost", cookie: sent },
                }),
              );
              return { response, renderCookie: fakeWorker.renderCalls[0]?.headers.get("cookie") };
            },
            { worker },
          ),
        ),
      );
      for (const { response, renderCookie } of navigations) {
        expect(renderCookie).toBe("theme=dark; jwt=new-access; refresh=new-refresh");
        expect(response.headers.getSetCookie()).toEqual(renewed);
      }
    });
  });

  test("is not asked for an asset, a crawler file or a CSR shell", async () => {
    await withRefresh(async (requests) => {
      await withFullSsrCacheHarness(async ({ fullSsr }) => {
        for (const pathname of ["/robots.txt", "/_akan/image", "/en/home?csr=true"])
          await fullSsr(new Request(`http://localhost${pathname}`, { headers: { cookie: sent } }));
      });
      expect(requests).toEqual([]);
    });
  });
});

describe("WebRouter local sub route index", () => {
  const artifactWithSubRoutes = (): BaseBuildArtifact => ({
    ...createTestArtifact(),
    subRoutes: { soft: ["soft.example.test"] },
    basePaths: ["soft", "office"],
  });

  async function requestRoot(
    pathname: string,
    { env, artifact }: { env?: string; artifact?: BaseBuildArtifact } = {},
  ): Promise<{ response: Response; renderCount: number }> {
    return await withEnv("AKAN_PUBLIC_ENV", env, () =>
      withFullSsrCacheHarness(
        async ({ fullSsr, fakeWorker }) => {
          const response = await fullSsr(new Request(`https://akan.example.test${pathname}`));
          return { response, renderCount: fakeWorker.renderCalls.length };
        },
        { artifact: artifact ?? artifactWithSubRoutes() },
      ),
    );
  }

  test("serves a basePath picker at the site root instead of a 404", async () => {
    const { response, renderCount } = await requestRoot("/en/", { env: "local" });
    const html = await response.text();

    expect(response.status).toBe(200);
    expect(renderCount).toBe(0);
    expect(html).toContain('href="/en/soft"');
    expect(html).toContain('href="/en/office"');
    expect(html).toContain("soft.example.test");
  });

  test("keeps the picker on the bare root and on every configured locale", async () => {
    await expect(requestRoot("/", { env: "local" }).then((r) => r.response.status)).resolves.toBe(200);
    const { response } = await requestRoot("/ko", { env: "local" });
    await expect(response.text()).resolves.toContain('href="/ko/soft"');
  });

  test("leaves non-root paths to the renderer", async () => {
    const { renderCount } = await requestRoot("/en/soft", { env: "local" });
    expect(renderCount).toBe(1);
  });

  test("stays local-only and sub-route-only", async () => {
    await expect(requestRoot("/en/", { env: "debug" }).then((r) => r.renderCount)).resolves.toBe(1);
    await expect(
      requestRoot("/en/", { env: "local", artifact: createTestArtifact() }).then((r) => r.renderCount),
    ).resolves.toBe(1);
  });
});

describe("WebRouter dev mode selection", () => {
  const devRoutes = async (commandType?: string) => {
    // A dev router opens the builder IPC channel, which exists only in a process the CLI spawned.
    const originalSend = process.send;
    process.send = ((): boolean => true) as typeof process.send;
    try {
      return await withFullSsrCacheHarness(async ({ renderEnvRoutes }) => Object.keys(renderEnvRoutes), {
        nodeEnv: "production",
        commandType,
      });
    } finally {
      process.send = originalSend;
    }
  };

  test("keeps dev mode under `akan start` even when NODE_ENV claims production", async () => {
    await expect(devRoutes("start")).resolves.toContain("/_akan/hmr");
  });

  test("stays in production mode when no command claims otherwise", async () => {
    await expect(devRoutes()).resolves.not.toContain("/_akan/hmr");
  });

  test("names an RSC navigation's route in its headers under `akan start` only", async () => {
    const tracingWorker = (): FakeRscWorker => ({
      ...createFakeRscWorker(),
      async renderWithMeta(req) {
        this.renderCalls.push(req);
        return {
          type: "stream",
          stream: streamOf("0:null\n"),
          trace: { pathname: "/en/docs", routeId: "/:lang/docs", cache: "miss", partial: "full" },
          lateControl: Promise.resolve(null),
          cacheState: Promise.resolve({ cacheable: false }),
          cancel: () => {},
        };
      },
    });
    const routeHeaderOf = async (commandType?: string) => {
      const originalSend = process.send;
      process.send = ((): boolean => true) as typeof process.send;
      try {
        return await withFullSsrCacheHarness(
          async ({ renderEnvRoutes }) => {
            const res = await renderEnvRoutes["/__rsc"](new Request("https://example.test/__rsc?url=%2Fen%2Fdocs"));
            return [res.headers.get("X-Akan-Rsc-Route"), res.headers.get("X-Akan-Rsc-Partial")];
          },
          { nodeEnv: "production", commandType, worker: tracingWorker() },
        );
      } finally {
        process.send = originalSend;
      }
    };

    expect(await routeHeaderOf("start")).toEqual(["/:lang/docs", "full"]);
    expect(await routeHeaderOf()).toEqual([null, null]);
  });
});

describe("WebRouter dev route builds", () => {
  test("builds the nearest layout route for a path only a route prefix matches", async () => {
    const originalSend = process.send;
    const requestedRouteIds: string[] = [];
    process.send = ((message: { type?: string; id?: number; routeId?: string }): boolean => {
      if (message.type !== "build-route" || !message.routeId) return true;
      requestedRouteIds.push(message.routeId);
      const data = { manifestDelta: {}, ssrManifestDelta: {}, newEntries: [], clientDeps: [] };
      queueMicrotask(() => process.emit("message", { type: "build-route-res", id: message.id, ok: true, data }));
      return true;
    }) as typeof process.send;
    try {
      await withFullSsrCacheHarness(
        async ({ fullSsr }) => await fullSsr(new Request("https://example.test/ko/blog/missing")),
        {
          nodeEnv: "development",
          commandType: "start",
          seedIndex: {
            entries: [
              { routeId: "/:lang/blog", pattern: "/:lang/blog", seeds: ["/repo/apps/demo/page/blog/_layout.tsx"] },
            ],
            globalLayoutFiles: [],
          },
        },
      );
      expect(requestedRouteIds).toEqual(["/:lang/blog"]);
    } finally {
      process.send = originalSend;
    }
  });

  test("keeps a dev document out of the browser's HTTP cache, and leaves production's to the cache policy", async () => {
    const cacheControlOf = async (options: { nodeEnv: string; commandType?: string }) =>
      await withFullSsrCacheHarness(async ({ fullSsr }) => {
        const response = await fullSsr(new Request("https://example.test/en/page"));
        expect(response.status).toBe(200);
        return response.headers.get("Cache-Control");
      }, options);
    const originalSend = process.send;
    process.send = ((): boolean => true) as typeof process.send;
    try {
      expect(await cacheControlOf({ nodeEnv: "development", commandType: "start" })).toBe("no-store");
      expect(await cacheControlOf({ nodeEnv: "production" })).toBe("no-cache");
    } finally {
      process.send = originalSend;
    }
  });
});

describe("WebRouter failed construction", () => {
  test("leaves no builder RPC listener or HTML cache sweep timer behind when it throws after subscribing", () => {
    const env = {
      NODE_ENV: "development",
      AKAN_PUBLIC_APP_NAME: "akan-test",
      AKAN_PUBLIC_REPO_NAME: "akan",
      AKAN_PUBLIC_SERVE_DOMAIN: "example.test",
      AKAN_PUBLIC_OPERATION_MODE: "local",
    };
    const previousEnv = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
    for (const [key, value] of Object.entries(env)) setEnv(key, value);
    const originalSend = process.send;
    process.send = ((): boolean => true) as typeof process.send;
    const setIntervalSpy = spyOn(globalThis, "setInterval");
    const clearIntervalSpy = spyOn(globalThis, "clearInterval");
    const listeners = process.listenerCount("message");
    try {
      expect(
        () =>
          new WebRouter({
            artifact: createTestArtifact(),
            web: { ssr: true, csr: true },
            cssBytesByUrl: {},
            rsc: createFakeRscWorker() as never,
            seedIndex: { entries: [], globalLayoutFiles: [] },
            upgradeHmrWs: () => false,
            devSurface: DevWebSurface,
            prebuilt: {
              routeIds: [],
              clientManifest: { "apps/a/ui/Card.tsx#Card": null as never },
              ssrManifest: { moduleLoading: null, moduleMap: {} },
              knownEntries: [],
              modulePreloads: { runtime: [], vendors: {}, chunkVendors: {} },
            },
          }),
      ).toThrow(TypeError);
      expect(process.listenerCount("message")).toBe(listeners);
      const started = setIntervalSpy.mock.results.map((result) => result.value);
      expect(started).not.toHaveLength(0);
      const cleared = clearIntervalSpy.mock.calls.map(([timer]): unknown => timer);
      expect(cleared).toHaveLength(started.length);
      for (const timer of started) expect(cleared.includes(timer)).toBe(true);
    } finally {
      setIntervalSpy.mockRestore();
      clearIntervalSpy.mockRestore();
      process.send = originalSend;
      for (const [key, value] of Object.entries(previousEnv)) setEnv(key, value);
    }
  });
});

describe("WebRouter csr surface", () => {
  const routeKeys = async (web?: { ssr: boolean; csr: boolean }) =>
    await withFullSsrCacheHarness(async ({ renderEnvRoutes }) => Object.keys(renderEnvRoutes), { web });

  test("mounts /__csr only while the csr surface is on", async () => {
    await expect(routeKeys()).resolves.toContain("/__csr");
    await expect(routeKeys({ ssr: true, csr: false })).resolves.not.toContain("/__csr");
  });

  const prodRouteTable = [
    "/__csr",
    "/_akan/client/*",
    "/_akan/styles/*",
    "/_akan/fonts/*",
    "/_akan/dict/*",
    "/_akan/image",
    "/__rsc",
    "/.well-known/apple-app-site-association",
    "/.well-known/assetlinks.json",
    "/.well-known/*",
    "/*",
  ];
  const devRouteKeys = async () => {
    const originalSend = process.send;
    process.send = ((): boolean => true) as typeof process.send;
    try {
      return await withFullSsrCacheHarness(async ({ renderEnvRoutes }) => Object.keys(renderEnvRoutes), {
        nodeEnv: "development",
      });
    } finally {
      process.send = originalSend;
    }
  };

  test("registers the production route table in its order", async () => {
    await expect(withEnv("AKAN_EXPOSE_RSC_MANIFEST", undefined, () => routeKeys())).resolves.toEqual(prodRouteTable);
  });

  test("adds the RSC manifest after /__rsc in production only when it is exposed", async () => {
    await expect(withEnv("AKAN_EXPOSE_RSC_MANIFEST", "1", () => routeKeys())).resolves.toEqual([
      ...prodRouteTable.slice(0, prodRouteTable.indexOf("/__rsc") + 1),
      "/__rsc/manifest",
      ...prodRouteTable.slice(prodRouteTable.indexOf("/__rsc") + 1),
    ]);
  });

  test("registers the dev route table in its order, the registry shells and HMR included", async () => {
    await expect(devRouteKeys()).resolves.toEqual([
      "/__csr",
      "/_akan/csr-dev/*",
      "/_akan/ssr-dev/*",
      "/_akan/client/*",
      "/_akan/styles/*",
      "/_akan/fonts/*",
      "/_akan/dict/*",
      "/_akan/image",
      "/_akan/hmr",
      "/__rsc",
      "/__rsc/manifest",
      "/.well-known/apple-app-site-association",
      "/.well-known/assetlinks.json",
      "/.well-known/*",
      "/*",
    ]);
  });

  test("stops answering ?csr=true once the csr surface is off", async () => {
    const withCsr = await withFullSsrCacheHarness(
      async ({ fullSsr }) => await fullSsr(new Request("https://example.test/?csr=true")),
      { web: { ssr: true, csr: true } },
    );
    // No artifact on disk, so this is the prod "no CSR html" 404 rather than a render — but it is the CSR path.
    expect(withCsr.status).toBe(404);

    const withoutCsr = await withFullSsrCacheHarness(
      async ({ fullSsr }) => await fullSsr(new Request("https://example.test/?csr=true")),
      { web: { ssr: true, csr: false } },
    );
    expect(withoutCsr.status).toBe(200);
    expect(await withoutCsr.text()).toContain("render-1");
  });
});

describe("WebRouter deep link associations", () => {
  const artifactWithDeepLinks = (): BaseBuildArtifact => ({
    ...createTestArtifact(),
    deepLinkAssociations: [
      {
        targetName: "default",
        iosAppId: "com.minimal.app",
        androidAppId: "com.minimal.app",
        domains: ["minimal.app"],
        iosTeamId: "TEAMID",
        androidSha256CertFingerprints: ["AA:BB"],
      },
      {
        targetName: "admin",
        iosAppId: "com.acme.admin",
        androidAppId: "com.minimal.admin",
        domains: ["minimal.app"],
        iosTeamId: "ADMINTEAM",
        androidSha256CertFingerprints: ["CC:DD"],
      },
    ],
  });

  const requestAppSiteAssociation = async (env: string) =>
    await withEnv("AKAN_PUBLIC_ENV", env, () =>
      withFullSsrCacheHarness(
        async ({ renderEnvRoutes }) => {
          const response = await renderEnvRoutes["/.well-known/apple-app-site-association"](
            new Request("https://minimal.app/.well-known/apple-app-site-association"),
          );
          expect(response.headers.get("Content-Type")).toContain("application/json");
          return (await response.json()) as {
            applinks: { apps: string[]; details: { appIDs: string[]; components: unknown[] }[] };
          };
        },
        { artifact: artifactWithDeepLinks() },
      ),
    );

  test("serves apple app site association from deep link metadata, each target under its iOS id", async () => {
    expect(await requestAppSiteAssociation("main")).toEqual({
      applinks: {
        apps: [],
        details: [
          { appIDs: ["TEAMID.com.minimal.app"], components: [{ "/": "/*" }] },
          { appIDs: ["ADMINTEAM.com.acme.admin"], components: [{ "/": "/*" }] },
        ],
      },
    });
  });

  test("vouches for the .debug bundle id of a dev build only outside main", async () => {
    const association = await requestAppSiteAssociation("debug");
    expect(association.applinks.details.map((detail) => detail.appIDs)).toEqual([
      ["TEAMID.com.minimal.app", "TEAMID.com.minimal.app.debug"],
      ["ADMINTEAM.com.acme.admin", "ADMINTEAM.com.acme.admin.debug"],
    ]);
  });

  interface AssetLink {
    relation: string[];
    target: { namespace: string; package_name: string; sha256_cert_fingerprints: string[] };
  }
  const requestAssetLinks = async (env: string) =>
    await withEnv("AKAN_PUBLIC_ENV", env, () =>
      withFullSsrCacheHarness(
        async ({ renderEnvRoutes }) => {
          const response = await renderEnvRoutes["/.well-known/assetlinks.json"](
            new Request("https://minimal.app/.well-known/assetlinks.json"),
          );
          expect(response.headers.get("Content-Type")).toContain("application/json");
          return (await response.json()) as AssetLink[];
        },
        { artifact: artifactWithDeepLinks() },
      ),
    );

  test("serves android asset links from deep link metadata", async () => {
    expect(await requestAssetLinks("main")).toEqual([
      {
        relation: ["delegate_permission/common.handle_all_urls"],
        target: {
          namespace: "android_app",
          package_name: "com.minimal.app",
          sha256_cert_fingerprints: ["AA:BB"],
        },
      },
      {
        relation: ["delegate_permission/common.handle_all_urls"],
        target: {
          namespace: "android_app",
          package_name: "com.minimal.admin",
          sha256_cert_fingerprints: ["CC:DD"],
        },
      },
    ]);
  });

  test("vouches for the .debug package of a debug build only outside main", async () => {
    const assetLinks = await requestAssetLinks("debug");
    expect(assetLinks.map((assetLink) => assetLink.target.package_name)).toEqual([
      "com.minimal.app",
      "com.minimal.app.debug",
      "com.minimal.admin",
      "com.minimal.admin.debug",
    ]);
    expect(assetLinks[1]?.target.sha256_cert_fingerprints).toEqual(["AA:BB"]);
  });
});

describe("WebRouter firebase messaging service worker", () => {
  //* The push plugin writes `public/firebase-messaging-sw.js`; a framework route would silently shadow that asset.
  test("is not a framework route, so the app's own public asset is what gets served", async () => {
    const routeKeys = await withFullSsrCacheHarness(async ({ renderEnvRoutes }) => Object.keys(renderEnvRoutes));

    expect(routeKeys).not.toContain("/firebase-messaging-sw.js");
  });
});

const withArtifactFiles = async <T>(files: Record<string, string | Uint8Array>, run: () => Promise<T>) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "akan-webrouter-artifact-"));
  for (const [relPath, content] of Object.entries(files)) {
    const filePath = path.join(root, ".akan", "artifact", relPath);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content);
  }
  const cwd = process.cwd();
  process.chdir(root);
  try {
    return await run();
  } finally {
    process.chdir(cwd);
    TestFolders.removeNow(root);
  }
};

describe("WebRouter client assets", () => {
  test("answers a client chunk it does not hold with a 404 no cache may keep", async () => {
    await withArtifactFiles({ "base-artifact.json": "{}", "client/chunks/kept.js": "export const kept = 1;" }, () =>
      withFullSsrCacheHarness(async ({ renderEnvRoutes }) => {
        const answer = async (name: string) => {
          const res = await renderEnvRoutes["/_akan/client/*"](
            new Request(`https://example.test/_akan/client/${name}`),
          );
          return [res.status, res.headers.get("Cache-Control"), res.headers.get("X-Content-Type-Options")];
        };
        expect(await answer("chunks/kept.js")).toEqual([200, "public, max-age=31536000, immutable", "nosniff"]);
        expect(await answer("chunks/gone.js")).toEqual([404, "no-store", "nosniff"]);
        expect(await answer("..%2Fbase-artifact.json")).toEqual([404, "no-store", "nosniff"]);
      }),
    );
  });

  test("asks a proxy to read scripts and stylesheets whole, so pictures asked for later do not go between their pieces", async () => {
    const files = {
      "client/chunks/kept.js": "export const kept = 1;",
      "styles/root.css": "a{color:red}",
      "dict/en-abc.js": 'export const lang = "en";',
      "fonts/brand.woff2": "font",
    };
    await withArtifactFiles({ "base-artifact.json": "{}", ...files }, () =>
      withFullSsrCacheHarness(async ({ renderEnvRoutes }) => {
        const buffered = await Promise.all(
          Object.keys(files).map(async (name) => {
            const route = renderEnvRoutes[`/_akan/${name.split("/")[0]}/*`];
            const res = await route?.(new Request(`https://example.test/_akan/${name}`));
            return [name, res?.status, res?.headers.get("X-Accel-Buffering")];
          }),
        );
        expect(buffered).toEqual([
          ["client/chunks/kept.js", 200, "yes"],
          ["styles/root.css", 200, "yes"],
          ["dict/en-abc.js", 200, "yes"],
          ["fonts/brand.woff2", 200, null],
        ]);
      }),
    );
  });
});

describe("WebRouter dictionary assets", () => {
  const withArtifactCwd = <T>(run: () => Promise<T>) =>
    withArtifactFiles(
      {
        "base-artifact.json": "{}",
        "dict/en-abc.js": 'export const lang = "en";',
        "dict/en-abc.js.br": brotliCompressSync('export const lang = "en";'),
        "dict/en.json": "{}",
      },
      run,
    );
  const dictRoute = (renderEnvRoutes: Record<string, RouteHandler>) => {
    const route = renderEnvRoutes["/_akan/dict/*"];
    if (!route) throw new Error("no /_akan/dict/* route");
    return route;
  };

  test("serves a production dictionary as immutable, from its brotli sidecar, and an unknown name as 404", async () => {
    await withArtifactCwd(() =>
      withFullSsrCacheHarness(async ({ renderEnvRoutes }) => {
        const route = dictRoute(renderEnvRoutes);
        const res = await route(
          new Request("https://example.test/_akan/dict/en-abc.js", { headers: { "accept-encoding": "br" } }),
        );
        expect(res.status).toBe(200);
        expect(res.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
        expect(res.headers.get("Content-Encoding")).toBe("br");
        expect(res.headers.get("Content-Type")).toStartWith("text/javascript");
        expect(brotliDecompressSync(new Uint8Array(await res.arrayBuffer())).toString()).toBe(
          'export const lang = "en";',
        );
        const current = await route(new Request("https://example.test/_akan/dict/en.json"));
        expect(current.headers.get("Cache-Control")).toBe("no-cache");
        expect(current.headers.get("Content-Type")).toStartWith("application/json");
        expect((await route(new Request("https://example.test/_akan/dict/en-gone.js"))).status).toBe(404);
        expect((await route(new Request("https://example.test/_akan/dict/..%2Fbase-artifact.json"))).status).toBe(404);
      }),
    );
  });

  const artifactWithDictionaries = (): BaseBuildArtifact => ({
    ...createTestArtifact(),
    dictAssets: {
      en: { url: "/_akan/dict/en-abc.js", relPath: "dict/en-abc.js" },
      ko: { url: "/_akan/dict/ko-def.js", relPath: "dict/ko-def.js" },
    },
  });

  test("names the page's dictionary in a head preload and the bootstrap, by the locale the worker resolves", async () => {
    const inputs: Array<Parameters<SsrFromRscRenderer["render"]>[0]> = [];
    await withFullSsrCacheHarness(
      async ({ fullSsr }) => {
        await fullSsr(
          new Request("https://example.test/ko/docs", { headers: { "x-locale": "ko", "x-path": "/docs" } }),
        );
        await fullSsr(new Request("https://example.test/docs"));
        await fullSsr(
          new Request("https://example.test/fr/docs", { headers: { "x-locale": "fr", "x-path": "/docs" } }),
        );
        await fullSsr(
          new Request("https://example.test/docs/intro", { headers: { "x-locale": "ko", "x-path": "/intro" } }),
        );
        await fullSsr(new Request("https://example.test/ko/docs", { headers: { "x-locale": "constructor" } }));
      },
      { artifact: artifactWithDictionaries(), onRenderInput: (input) => inputs.push(input) },
    );

    expect(inputs.map((input) => input.modulePreloads)).toEqual([
      ["/_akan/dict/ko-def.js"],
      ["/_akan/dict/en-abc.js"],
      ["/_akan/dict/en-abc.js"],
      ["/_akan/dict/ko-def.js"],
      ["/_akan/dict/ko-def.js"],
    ]);
    expect(inputs[0]?.bootstrapData?.dictionaryUrl).toBe("/_akan/dict/ko-def.js");
  });

  test("names an RSC navigation's dictionary in a header, by its target's locale", async () => {
    const dictionaryHeaders = await withFullSsrCacheHarness(
      async ({ renderEnvRoutes }) =>
        await Promise.all(
          ["%2Fko%2Fdocs", "%2Fen%2Fdocs"].map(async (target) => {
            const res = await renderEnvRoutes["/__rsc"](new Request(`https://example.test/__rsc?url=${target}`));
            return res.headers.get(AKAN_RSC_DICTIONARY_HEADER);
          }),
        ),
      { artifact: artifactWithDictionaries() },
    );

    expect(dictionaryHeaders).toEqual(["/_akan/dict/ko-def.js", "/_akan/dict/en-abc.js"]);
  });

  test("refuses an RSC navigation whose target is no URL as the caller's mistake", async () => {
    const answers = await withFullSsrCacheHarness(
      async ({ renderEnvRoutes, fakeWorker }) => {
        const statuses = await Promise.all(
          ["http://[", "https://", "//", "http://a:99999/"].map(
            async (target) =>
              (
                await renderEnvRoutes["/__rsc"](
                  new Request(`https://example.test/__rsc?url=${encodeURIComponent(target)}`),
                )
              ).status,
          ),
        );
        return { statuses, renders: fakeWorker.renderCalls.length };
      },
      { artifact: artifactWithDictionaries() },
    );

    expect(answers).toEqual({ statuses: [400, 400, 400, 400], renders: 0 });
  });

  test("names no dictionary for an artifact built before the asset", async () => {
    const inputs: Array<Parameters<SsrFromRscRenderer["render"]>[0]> = [];
    const rscHeader = await withFullSsrCacheHarness(
      async ({ fullSsr, renderEnvRoutes }) => {
        await fullSsr(new Request("https://example.test/en/docs"));
        const res = await renderEnvRoutes["/__rsc"](new Request("https://example.test/__rsc?url=%2Fen%2Fdocs"));
        return res.headers.get(AKAN_RSC_DICTIONARY_HEADER);
      },
      { onRenderInput: (input) => inputs.push(input) },
    );

    expect(inputs[0]?.modulePreloads).toBeUndefined();
    expect(inputs[0]?.bootstrapData?.dictionaryUrl).toBeUndefined();
    expect(rscHeader).toBeNull();
  });

  test("keeps a dev dictionary out of the browser's HTTP cache", async () => {
    const originalSend = process.send;
    process.send = ((): boolean => true) as typeof process.send;
    try {
      await withArtifactCwd(() =>
        withFullSsrCacheHarness(
          async ({ renderEnvRoutes }) => {
            const res = await dictRoute(renderEnvRoutes)(new Request("https://example.test/_akan/dict/en-abc.js"));
            expect(res.status).toBe(200);
            expect(res.headers.get("Cache-Control")).toBe("no-store");
          },
          { nodeEnv: "development", commandType: "start" },
        ),
      );
    } finally {
      process.send = originalSend;
    }
  });
});

describe("WebRouter artifact folders", () => {
  test("serves styles and fonts from their own folders only", async () => {
    const files = {
      "base-artifact.json": "{}",
      "server/pages-abc.js": "export const pages = {};",
      "styles/root-abc.css": "body{}",
      "fonts/brand-400-normal-abc.woff2": "font-bytes",
    };
    await withArtifactFiles(files, () =>
      withFullSsrCacheHarness(async ({ renderEnvRoutes }) => {
        const statusOf = async (pathname: string) => {
          const route = renderEnvRoutes[`/_akan/${pathname.split("/")[0]}/*`];
          if (!route) throw new Error(`no route for ${pathname}`);
          return (await route(new Request(`https://example.test/_akan/${pathname}`))).status;
        };
        const escapes = ["styles", "fonts", "client", "dict"].flatMap((folder) =>
          ["..%2Fbase-artifact.json", "..%5Cbase-artifact.json", "..%2Fserver%2Fpages-abc.js"].map(
            (name) => `${folder}/${name}`,
          ),
        );

        expect(await statusOf("styles/root-abc.css")).toBe(200);
        expect(await statusOf("fonts/brand-400-normal-abc.woff2")).toBe(200);
        expect(
          Object.fromEntries(await Promise.all(escapes.map(async (escape) => [escape, await statusOf(escape)]))),
        ).toEqual(Object.fromEntries(escapes.map((escape) => [escape, 404])));
      }),
    );
  });
});

describe("WebRouter public files and the web manifest", () => {
  test("lets any origin read a font from public/, as an MCP view's CORS-mode font fetch needs, and nothing else", async () => {
    const appDir = fs.mkdtempSync(path.join(os.tmpdir(), "akan-webrouter-public-"));
    fs.mkdirSync(path.join(appDir, "public", "fonts"), { recursive: true });
    fs.writeFileSync(path.join(appDir, "public", "fonts", "brand.woff2"), "wOF2");
    fs.writeFileSync(path.join(appDir, "public", "logo.png"), "png");
    try {
      await withFullSsrCacheHarness(
        async ({ fullSsr }) => {
          const font = await fullSsr(new Request("https://example.test/fonts/brand.woff2"));
          const image = await fullSsr(new Request("https://example.test/logo.png"));

          expect(font.status).toBe(200);
          expect(font.headers.get("Access-Control-Allow-Origin")).toBe("*");
          expect(image.status).toBe(200);
          expect(image.headers.get("Access-Control-Allow-Origin")).toBeNull();
        },
        { appDir },
      );
    } finally {
      TestFolders.removeNow(appDir);
    }
  });

  test("caches a public file briefly, serves it stale while revalidating, and answers its ETag with a 304", async () => {
    const appDir = fs.mkdtempSync(path.join(os.tmpdir(), "akan-webrouter-public-"));
    fs.mkdirSync(path.join(appDir, "public"), { recursive: true });
    fs.writeFileSync(path.join(appDir, "public", "poster.webp"), "webp");
    try {
      await withFullSsrCacheHarness(
        async ({ fullSsr }) => {
          const first = await fullSsr(new Request("https://example.test/poster.webp"));
          expect(first.headers.get("Cache-Control")).toBe("public, max-age=300, stale-while-revalidate=86400");
          const etag = first.headers.get("ETag") ?? "";
          expect(etag).toStartWith("W/");

          const revalidated = await fullSsr(
            new Request("https://example.test/poster.webp", { headers: { "if-none-match": etag } }),
          );
          expect(revalidated.status).toBe(304);
        },
        { appDir },
      );
    } finally {
      TestFolders.removeNow(appDir);
    }
  });

  test("answers 503 for the web manifest while the RSC worker cannot, and the manifest once it can", async () => {
    const requestManifest = async (webManifest: () => Promise<unknown>) =>
      await withFullSsrCacheHarness(
        async ({ fullSsr }) => await fullSsr(new Request("https://example.test/manifest.webmanifest")),
        { worker: Object.assign(createFakeRscWorker(), { webManifest }) },
      );

    const unavailable = await requestManifest(async () => {
      throw new Error("rsc worker is stopped");
    });
    const served = await requestManifest(async () => ({ name: "Fixture" }));

    expect(unavailable.status).toBe(503);
    expect(unavailable.headers.get("Cache-Control")).toBe("no-store");
    expect(served.status).toBe(200);
    expect(served.headers.get("Content-Type")).toContain("application/manifest+json");
    await expect(served.json()).resolves.toEqual({ name: "Fixture" });
  });
});

describe("WebRouter RSC request counts", () => {
  test("counts a Link prefetch apart from a navigation, so navigation traffic stays what users clicked", async () => {
    const metrics = await withFullSsrCacheHarness(async ({ renderEnvRoutes, router }) => {
      await renderEnvRoutes["/__rsc"](new Request("https://example.test/__rsc?url=%2Fen%2Fdocs"));
      await renderEnvRoutes["/__rsc"](
        new Request("https://example.test/__rsc?url=%2Fen%2Fdocs", { headers: { [AKAN_RSC_PREFETCH_HEADER]: "1" } }),
      );
      return router.getMetrics();
    });

    expect(metrics.httpRscNavigationCount).toBe(1);
    expect(metrics.httpRscPrefetchCount).toBe(1);
  });

  test("asks the worker for a prefetch only through /__rsc, and answers a page that opts out with an empty 204", async () => {
    const worker = createFakeRscWorker((_req, callIndex) => ({ status: callIndex === 1 ? 204 : 200 }));
    const prefetches: Array<boolean | undefined> = [];
    const render = worker.renderWithMeta.bind(worker);
    worker.renderWithMeta = async (req, input) => {
      prefetches.push(input?.prefetch);
      return await render(req);
    };
    const prefetchHeaders = { [AKAN_RSC_PREFETCH_HEADER]: "1" };
    const optedOut = await withFullSsrCacheHarness(
      async ({ fullSsr, renderEnvRoutes }) => {
        const response = await renderEnvRoutes["/__rsc"](
          new Request("https://example.test/__rsc?url=%2Fen%2Fdocs", { headers: prefetchHeaders }),
        );
        await fullSsr(new Request("https://example.test/en/docs", { headers: prefetchHeaders }));
        return response;
      },
      { worker },
    );

    expect(prefetches).toEqual([true, undefined]);
    expect(optedOut.status).toBe(204);
    expect(optedOut.headers.get("Cache-Control")).toBe("no-store");
    expect(await optedOut.text()).toBe("");
  });
});

describe("WebRouter page request metrics", () => {
  const pageSamples = (name: string) => metricRegistry.snapshot().find((family) => family.name === name)?.samples ?? [];
  const countOf = (route: string) =>
    pageSamples("akan_page_requests_total")
      .filter((sample) => sample.labels.route === route && sample.labels.status_class === "2xx")
      .reduce((total, sample) => total + ("value" in sample ? sample.value : 0), 0);
  const timedOf = (route: string) => {
    const sample = pageSamples("akan_page_request_duration_seconds").find(({ labels }) => labels.route === route);
    return sample && "count" in sample ? sample.count : 0;
  };
  const routesSeen = () => new Set(pageSamples("akan_page_requests_total").map((sample) => sample.labels.route));

  test("counts a page and its RSC payload under the route id, and every path no route matches under one series", async () => {
    const [docsBefore, unmatchedBefore, timedBefore] = [countOf("/docs"), countOf("unmatched"), timedOf("/docs")];
    const seen = await withFullSsrCacheHarness(
      async ({ fullSsr, renderEnvRoutes }) => {
        expect((await fullSsr(new Request("https://example.test/docs"))).status).toBe(200);
        expect((await renderEnvRoutes["/__rsc"](new Request("https://example.test/__rsc?url=%2Fdocs"))).status).toBe(
          200,
        );
        const known = routesSeen();
        for (const path of ["/a", "/b/c", "/users/42?token=x", "/docs/missing"])
          await fullSsr(new Request(`https://example.test${path}`));
        return { known, after: routesSeen() };
      },
      {
        seedIndex: { entries: [{ routeId: "/docs", pattern: "/docs", seeds: [] }], globalLayoutFiles: [] },
        prebuilt: {
          routeIds: ["/docs"],
          clientManifest: {},
          ssrManifest: { moduleLoading: null, moduleMap: {} },
          knownEntries: [],
        },
      },
    );

    expect(countOf("/docs") - docsBefore).toBe(2);
    expect(countOf("unmatched") - unmatchedBefore).toBe(4);
    expect(timedOf("/docs") - timedBefore).toBe(2);
    expect(seen.after).toEqual(new Set([...seen.known, "unmatched"]));
  });

  test("counts a CSR document under its route id, and one no route matches as unmatched", async () => {
    const cwd = process.cwd();
    const appDir = fs.mkdtempSync(path.join(os.tmpdir(), "akan-webrouter-csr-"));
    fs.mkdirSync(path.join(appDir, "csr"));
    fs.writeFileSync(path.join(appDir, "csr", "index.html"), "<html><body>csr shell</body></html>");
    const [docsBefore, unmatchedBefore, timedBefore] = [countOf("/docs"), countOf("unmatched"), timedOf("/docs")];
    try {
      process.chdir(appDir);
      await withFullSsrCacheHarness(
        async ({ fullSsr }) => {
          const shell = await fullSsr(new Request("https://example.test/docs?csr=true"));
          expect(shell.status).toBe(200);
          expect(await shell.text()).toContain("csr shell");
          expect((await fullSsr(new Request("https://example.test/users/42?csr=true"))).status).toBe(200);
        },
        { seedIndex: { entries: [{ routeId: "/docs", pattern: "/docs", seeds: [] }], globalLayoutFiles: [] } },
      );
    } finally {
      process.chdir(cwd);
      TestFolders.removeNow(appDir);
    }

    expect(countOf("/docs") - docsBefore).toBe(1);
    expect(timedOf("/docs") - timedBefore).toBe(1);
    expect(countOf("unmatched") - unmatchedBefore).toBe(1);
  });
});

describe("WebRouter RSC redirect response", () => {
  test("uses the Akan RSC redirect envelope with status metadata", async () => {
    const response = createRscRedirectResponse("/target", "push", 308);

    expect(response.status).toBe(200);
    expect(response.headers.get("X-Akan-Redirect")).toBe("/target");
    expect(response.headers.get("X-Akan-Redirect-Method")).toBe("push");
    expect(response.headers.get("X-Akan-Redirect-Status")).toBe("308");
    await expect(response.json()).resolves.toEqual({
      type: "redirect",
      location: "/target",
      method: "push",
      status: 308,
    });
  });
});

describe("WebRouter RSC stream response", () => {
  test("preserves 404 status for not-found Flight payloads", async () => {
    const response = createRscStreamResponse("flight", 404);

    expect(response.status).toBe(404);
    expect(response.headers.get("Content-Type")).toBe("text/x-component; charset=utf-8");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    await expect(response.text()).resolves.toBe("flight");
  });

  test("uses an RSC payload for the not-found fallback response", async () => {
    const response = createRscNotFoundFallbackResponse();

    expect(response.status).toBe(404);
    expect(response.headers.get("Content-Type")).toBe("text/x-component; charset=utf-8");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    await expect(response.text()).resolves.toBe("0:null\n");
  });

  test("leaves late redirects in the streamed Flight payload for client fallback", async () => {
    const response = await createRscNavigationStreamResponse({
      type: "stream",
      stream: streamOf('0:E{"digest":"AKAN_REDIRECT"}\n'),
      lateControl: Promise.resolve({ type: "redirect", location: "/target", method: "replace", status: 307 }),
      cacheState: Promise.resolve({ cacheable: false, reason: "late-redirect" }),
      cancel: () => {},
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("text/x-component; charset=utf-8");
    expect(response.headers.get("X-Akan-Redirect")).toBeNull();
    await expect(response.text()).resolves.toBe('0:E{"digest":"AKAN_REDIRECT"}\n');
  });

  test("explains a render in its trace headers when asked, as a dev server does", async () => {
    const response = await createRscNavigationStreamResponse(
      {
        type: "stream",
        stream: streamOf("0:null\n"),
        trace: {
          navId: "7",
          pathname: "/en/docs",
          routeId: "/:lang/docs",
          cache: "hit",
          cacheReason: "env-opt-out",
          cacheKeyHash: "abc123",
          partial: "patch",
          partialReason: "sibling-page",
          partialCommonPrefixLength: 2,
          patchStartIndex: 2,
          patchSegmentPath: encodeAkanRscPatchSegmentPath(["root:/:0", "layout:/docs:1", "page:/:lang/docs:2"]),
          patchStartSegment: "page:/:lang/docs:2",
          patchHeadSafe: true,
          routeState: encodeAkanRouterState({
            version: 1,
            buildId: 9,
            href: "https://example.test/en/docs",
            routeId: "/:lang/docs",
            segments: [{ kind: "page", path: "/:lang/docs", key: "page:/:lang/docs:0" }],
          }),
        },
        lateControl: Promise.resolve(null),
        cacheState: Promise.resolve({ cacheable: true }),
        cancel: () => {},
      },
      { explain: true },
    );

    expect(response.headers.get("X-Akan-Rsc-Nav-Id")).toBe("7");
    expect(response.headers.get("X-Akan-Rsc-Pathname")).toBe("/en/docs");
    expect(response.headers.get("X-Akan-Rsc-Route")).toBe("/:lang/docs");
    expect(response.headers.get("X-Akan-Rsc-Cache")).toBe("hit");
    expect(response.headers.get("X-Akan-Rsc-Cache-Reason")).toBe("env-opt-out");
    expect(response.headers.get("X-Akan-Rsc-Cache-Key")).toBe("abc123");
    expect(response.headers.get("X-Akan-Rsc-Partial")).toBe("patch");
    expect(response.headers.get("X-Akan-Rsc-Partial-Reason")).toBe("sibling-page");
    expect(response.headers.get("X-Akan-Rsc-Partial-Common-Prefix")).toBe("2");
    expect(response.headers.get("X-Akan-Rsc-Patch-Start-Index")).toBe("2");
    expect(response.headers.get("X-Akan-Rsc-Patch-Segment-Path")).toBeTruthy();
    expect(response.headers.get("X-Akan-Rsc-Patch-Start-Segment")).toBe("page:/:lang/docs:2");
    expect(response.headers.get("X-Akan-Rsc-Patch-Head-Safe")).toBe("1");
    expect(response.headers.get("X-Akan-Rsc-State")).toBeTruthy();
  });

  test("sends a production client only the headers it reads: a patch's, the route state, and nginx's", async () => {
    const answer = async (trace: RscTraceMetadata) =>
      (
        await createRscNavigationStreamResponse({
          type: "stream",
          stream: streamOf("0:null\n"),
          status: 404,
          trace,
          lateControl: Promise.resolve(null),
          cacheState: Promise.resolve({ cacheable: false }),
          cancel: () => {},
        })
      ).headers;
    const missing = await answer({
      navId: "9",
      pathname: "/en/vault/missing",
      routeId: "__not_found__",
      cache: "bypass",
      partial: "full",
      partialReason: "missing-route",
      partialCommonPrefixLength: 0,
    });
    expect([...missing.keys()].sort()).toEqual([
      "cache-control",
      "content-type",
      "x-accel-buffering",
      "x-akan-rsc-not-found",
    ]);

    const patched = await answer({
      pathname: "/en/docs",
      routeId: "/:lang/docs",
      cache: "miss",
      partial: "patch",
      partialReason: "sibling-page",
      patchStartIndex: 2,
      patchStartSegment: "page:/:lang/docs:2",
    });
    expect(patched.get("X-Akan-Rsc-Partial")).toBe("patch");
    expect(patched.get("X-Akan-Rsc-Patch-Start-Index")).toBe("2");
    expect(patched.get("X-Akan-Rsc-Route")).toBeNull();
    expect(patched.get("X-Akan-Rsc-Partial-Reason")).toBeNull();
  });

  test("exposes same-route searchParams patch trace metadata on response headers", async () => {
    const response = await createRscNavigationStreamResponse(
      {
        type: "stream",
        stream: streamOf("0:null\n"),
        trace: {
          navId: "8",
          pathname: "/en/docs",
          routeId: "/:lang/docs",
          cache: "miss" as const,
          partial: "patch",
          partialReason: "same-route-page",
          partialCommonPrefixLength: 3,
          patchStartIndex: 2,
          patchSegmentPath: encodeAkanRscPatchSegmentPath(["root:/:0", "layout:/docs:1", "page:/:lang/docs:2"]),
          patchStartSegment: "page:/:lang/docs:2",
          patchHeadSafe: true,
          routeState: encodeAkanRouterState({
            version: 1,
            buildId: 9,
            href: "https://example.test/en/docs?page=2",
            routeId: "/:lang/docs",
            segments: [
              { kind: "root-layout", path: "/", key: "root:/:0" },
              { kind: "layout", path: "/docs", key: "layout:/docs:1" },
              { kind: "page", path: "/:lang/docs", key: "page:/:lang/docs:2" },
            ],
          }),
        },
        lateControl: Promise.resolve(null),
        cacheState: Promise.resolve({ cacheable: true }),
        cancel: () => {},
      },
      { explain: true },
    );

    expect(response.headers.get("X-Akan-Rsc-Partial")).toBe("patch");
    expect(response.headers.get("X-Akan-Rsc-Partial-Reason")).toBe("same-route-page");
    expect(response.headers.get("X-Akan-Rsc-Partial-Common-Prefix")).toBe("3");
    expect(response.headers.get("X-Akan-Rsc-Patch-Start-Index")).toBe("2");
    expect(response.headers.get("X-Akan-Rsc-Patch-Segment-Path")).toBeTruthy();
    expect(response.headers.get("X-Akan-Rsc-Patch-Start-Segment")).toBe("page:/:lang/docs:2");
    expect(response.headers.get("X-Akan-Rsc-Patch-Head-Safe")).toBe("1");
    expect(response.headers.get("X-Akan-Rsc-State")).toBeTruthy();
  });

  test("streams RSC navigation Flight without waiting for completion", async () => {
    let releaseSecond!: () => void;
    const response = await createRscNavigationStreamResponse({
      type: "stream",
      stream: new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(encoder.encode("first"));
          await new Promise<void>((resolve) => {
            releaseSecond = resolve;
          });
          controller.enqueue(encoder.encode("second"));
          controller.close();
        },
      }),
      lateControl: new Promise(() => {}),
      cacheState: Promise.resolve({ cacheable: true }),
      cancel: () => {},
    });
    const reader = response.body?.getReader();
    expect(reader).toBeDefined();

    const first = await reader?.read();
    expect(first?.done).toBe(false);
    expect(decoder.decode(first?.value)).toBe("first");

    const secondRead = reader?.read();
    const pendingSecond = await Promise.race([secondRead, sleep(20).then(() => null)]);
    expect(pendingSecond).toBeNull();

    releaseSecond();
    const second = await secondRead;
    expect(second?.done).toBe(false);
    expect(decoder.decode(second?.value)).toBe("second");
    await reader?.cancel();
  });

  test("propagates RSC navigation response cancellation to the source stream", async () => {
    let cancelledReason: unknown;
    const response = await createRscNavigationStreamResponse({
      type: "stream",
      stream: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode("first"));
        },
        cancel(reason) {
          cancelledReason = reason;
        },
      }),
      lateControl: new Promise(() => {}),
      cacheState: Promise.resolve({ cacheable: false, reason: "cancelled" }),
      cancel: () => {},
    });
    const reader = response.body?.getReader();
    const reason = new Error("client disconnected");

    await reader?.read();
    await reader?.cancel(reason);

    expect(cancelledReason).toBe(reason);
  });

  test("preserves RSC navigation status while streaming", async () => {
    const response = await createRscNavigationStreamResponse({
      type: "stream",
      stream: streamOf("flight"),
      status: 404,
      lateControl: Promise.resolve(null),
      cacheState: Promise.resolve({ cacheable: false, reason: "not-found" }),
      cancel: () => {},
    });

    expect(response.status).toBe(404);
    expect(response.headers.get("Content-Type")).toBe("text/x-component; charset=utf-8");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    await expect(response.text()).resolves.toBe("flight");
  });

  test("marks a rendered not-found view apart from the bare not-found payload", async () => {
    const streamed = (status?: number) =>
      createRscNavigationStreamResponse({
        type: "stream",
        stream: streamOf("flight"),
        status,
        lateControl: Promise.resolve(null),
        cacheState: Promise.resolve({ cacheable: false, reason: "not-found" }),
        cancel: () => {},
      });

    expect((await streamed(404)).headers.get(AKAN_RSC_NOT_FOUND_HEADER)).toBe("view");
    expect((await streamed()).headers.get(AKAN_RSC_NOT_FOUND_HEADER)).toBeNull();
    expect(createRscNotFoundFallbackResponse().headers.get(AKAN_RSC_NOT_FOUND_HEADER)).toBeNull();
  });
});

describe("WebRouter HTML cache streaming", () => {
  test("uses public route cache identity without mixing TTL into the key", () => {
    const request = new Request("https://example.test/docs?tab=a", {
      headers: {
        "accept-language": "ko",
        cookie: "theme=dark",
        "x-base-path": "akanjs",
        "x-locale": "ko",
      },
    });
    const url = new URL(request.url);

    expect(isPublicRouteCacheableRequest(request)).toBe(true);
    expect(isPublicRouteCacheableRequest(new Request(request, { headers: { authorization: "Bearer token" } }))).toBe(
      false,
    );
    expect(
      isPublicRouteCacheableRequest(
        new Request("https://example.test/docs", {
          headers: { cookie: "theme=dark; session=private" },
        }),
      ),
    ).toBe(false);

    const shortTtl = createRouteCacheEntry({ request, url, theme: "dark", ttl: 5 });
    const longTtl = createRouteCacheEntry({ request, url, theme: "dark", ttl: 60 });
    expect(shortTtl.key).toBe(longTtl.key);
    expect(shortTtl.ttl).toBe(5);
    expect(longTtl.ttl).toBe(60);
  });

  test("blocks route cache writes for dynamic request APIs and render controls", () => {
    const dynamicState = shouldStoreRouteCache({
      policy: { routeId: "/docs", revalidate: 60, tags: new Set(["docs"]) },
      dynamicUsage: { headers: true, cookies: false },
    });
    const redirectState = shouldStoreRouteCache({
      policy: { routeId: "/docs", revalidate: 60, tags: new Set(["docs"]) },
      dynamicUsage: { headers: false, cookies: false },
      renderControlType: "redirect",
      lateRedirect: true,
    });

    expect(dynamicState).toEqual({
      cacheable: false,
      routeId: "/docs",
      revalidate: 60,
      tags: ["docs"],
      dynamicUsage: { headers: true, cookies: false },
      reason: "dynamic-request-api",
    });
    expect(redirectState).toEqual({
      cacheable: false,
      routeId: "/docs",
      revalidate: 60,
      tags: ["docs"],
      dynamicUsage: { headers: false, cookies: false },
      reason: "late-redirect",
    });
    expect(resolveRouteCacheStoreTtl(120, { cacheable: true, revalidate: 30 })).toBe(30);
    expect(resolveRouteCacheStoreTtl(120, dynamicState)).toBeNull();
    expect(resolveRouteCacheStoreTtl(120, { cacheable: true, revalidate: false })).toBeNull();
  });

  test("passes through the first chunk before caching the completed HTML", async () => {
    let cachedHtml = "";
    const stream = cacheHtmlWhileStreaming(
      new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(encoder.encode("<html>first"));
          await sleep(20);
          controller.enqueue(encoder.encode("second</html>"));
          controller.close();
        },
      }),
      (html) => {
        cachedHtml = decoder.decode(html);
      },
    );
    const reader = stream.getReader();

    const first = await reader.read();
    expect(first.done).toBe(false);
    expect(decoder.decode(first.value)).toBe("<html>first");
    expect(cachedHtml).toBe("");

    let rest = "";
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      rest += decoder.decode(next.value);
    }

    expect(rest).toBe("second</html>");
    expect(cachedHtml).toBe("<html>firstsecond</html>");
  });

  test("passes through completed HTML but skips caching when a late redirect is observed", async () => {
    let cachedHtml = "";
    const stream = cacheHtmlWhileStreaming(
      streamOf("<html>redirect</html>"),
      (html) => {
        cachedHtml = decoder.decode(html);
      },
      {
        shouldCache: () => Promise.resolve(false),
      },
    );

    await expect(new Response(stream).text()).resolves.toBe("<html>redirect</html>");
    expect(cachedHtml).toBe("");
  });

  test("waits for the cache decision before writing completed HTML", async () => {
    let cachedHtml = "";
    let storeTtl = 30;
    let observedStoreTtl = 0;
    const stream = cacheHtmlWhileStreaming(
      streamOf("<html>cache</html>"),
      (html) => {
        cachedHtml = decoder.decode(html);
        observedStoreTtl = storeTtl;
      },
      {
        shouldCache: async () => {
          await sleep(0);
          storeTtl = 5;
          return true;
        },
      },
    );

    await expect(new Response(stream).text()).resolves.toBe("<html>cache</html>");
    expect(cachedHtml).toBe("<html>cache</html>");
    expect(observedStoreTtl).toBe(5);
  });

  test("combines worker and host cache state before writing HTML", () => {
    const hostStore = createRequestStore(new Request("https://example.test/cache"));
    const storeTtl = (lateControl?: { type: "redirect" }) =>
      resolveHtmlRouteCacheStoreTtl({
        baseTtl: 120,
        workerCacheState: { cacheable: true, revalidate: 60 },
        hostRequestStore: hostStore,
        lateControl,
      });

    expect(storeTtl()).toBe(60);

    hostStore.policy.revalidate = 30;
    expect(storeTtl()).toBe(30);

    hostStore.dynamicUsage.headers = true;
    expect(storeTtl()).toBeNull();
    hostStore.dynamicUsage.headers = false;
    expect(storeTtl({ type: "redirect" })).toBeNull();
  });

  test("blocks HTML cache writes for worker controls and host dynamic usage", () => {
    const hostStore = createRequestStore(new Request("https://example.test/cache"));
    const notFoundTtl = resolveHtmlRouteCacheStoreTtl({
      baseTtl: 120,
      workerCacheState: { cacheable: false, reason: "render-not-found" },
      hostRequestStore: hostStore,
    });
    const errorTtl = resolveHtmlRouteCacheStoreTtl({
      baseTtl: 120,
      workerCacheState: { cacheable: false, reason: "render-error" },
      hostRequestStore: hostStore,
    });
    const lateRedirectTtl = resolveHtmlRouteCacheStoreTtl({
      baseTtl: 120,
      workerCacheState: { cacheable: true, revalidate: 60 },
      hostRequestStore: hostStore,
      lateControl: { type: "redirect" },
    });

    expect(notFoundTtl).toBeNull();
    expect(errorTtl).toBeNull();
    expect(lateRedirectTtl).toBeNull();

    const cookieDynamicStore = createRequestStore(new Request("https://example.test/cache"));
    cookieDynamicStore.dynamicUsage.cookies = true;
    const cookieDynamicTtl = resolveHtmlRouteCacheStoreTtl({
      baseTtl: 120,
      workerCacheState: { cacheable: true, revalidate: 60 },
      hostRequestStore: cookieDynamicStore,
    });

    expect(cookieDynamicTtl).toBeNull();
  });

  test("passes through completed HTML but skips caching when the body cap is exceeded", async () => {
    let cachedHtml = "";
    let skipReason: string | undefined;
    const stream = cacheHtmlWhileStreaming(
      streamOf("<html>too-large</html>"),
      (html) => {
        cachedHtml = decoder.decode(html);
      },
      {
        maxBodyBytes: 4,
        onSkip: (reason) => {
          skipReason = reason;
        },
      },
    );

    await expect(new Response(stream).text()).resolves.toBe("<html>too-large</html>");
    expect(cachedHtml).toBe("");
    expect(skipReason).toBe("body-too-large");
    expect(DEFAULT_HTML_RESULT_CACHE_MAX_BODY_BYTES).toBeGreaterThan(0);
  });

  test("cancels the unused HTML stream for HEAD responses as an abort", async () => {
    let cancelledReason: unknown;
    const stream = new ReadableStream<Uint8Array>({
      cancel(actualReason) {
        cancelledReason = actualReason;
      },
    });

    cancelStreamForHeadResponse(stream, "HEAD response does not consume body");
    await sleep(0);

    expect(cancelledReason).toBeInstanceOf(DOMException);
    expect(cancelledReason).toMatchObject({ name: "AbortError", message: "HEAD response does not consume body" });
  });
});

describe("WebRouter production boot", () => {
  test("serves the prebuilt route manifest without waiting on a worker that has not loaded yet", async () => {
    const worker = createFakeRscWorker();
    let reloads = 0;
    worker.reload = () => {
      reloads += 1;
      return new Promise(() => {});
    };
    const manifests: (Record<string, unknown> | undefined)[] = [];
    const render = worker.renderWithMeta.bind(worker);
    worker.renderWithMeta = async (req, input) => {
      manifests.push(input?.clientManifest);
      return await render(req);
    };
    const entry = { id: "/_akan/client/card.js", chunks: [], name: "Card", async: true };
    await withFullSsrCacheHarness(
      async ({ fullSsr }) => {
        await fullSsr(new Request("https://example.test/docs"));
        expect(reloads).toBe(0);
        expect(manifests[0]).toMatchObject({ "apps/a/ui/Card.tsx#Card": entry });
      },
      {
        worker,
        prebuilt: {
          routeIds: [],
          clientManifest: { "apps/a/ui/Card.tsx#Card": entry },
          ssrManifest: { moduleLoading: null, moduleMap: {} },
          knownEntries: [],
        },
      },
    );
  });

  test("hands the renderer a preload plan from the prebuilt manifest, and none to a manifest that lists no preloads", async () => {
    const entry = {
      id: "/_akan/client/card.js",
      chunks: ["/_akan/client/card.js", "/_akan/client/card.js"],
      name: "Card",
    };
    const prebuilt: RoutesManifest = {
      routeIds: [],
      clientManifest: { "apps/a/ui/Card.tsx#Card": entry },
      ssrManifest: { moduleLoading: null, moduleMap: {} },
      knownEntries: [],
    };
    const planOf = async (manifest: RoutesManifest) => {
      const inputs: Array<Parameters<SsrFromRscRenderer["render"]>[0]> = [];
      await withFullSsrCacheHarness(async ({ fullSsr }) => await fullSsr(new Request("https://example.test/docs")), {
        prebuilt: manifest,
        onRenderInput: (input) => inputs.push(input),
      });
      return inputs[0]?.modulePreloadPlan;
    };

    const plan = await planOf({
      ...prebuilt,
      modulePreloads: {
        runtime: ["/_akan/client/rsc.js"],
        vendors: { "akanjs/ui": ["/_akan/vendor/ui.js"] },
        chunkVendors: { "/_akan/client/card.js": ["akanjs/ui"] },
      },
    });
    expect(plan?.knows("/_akan/client/card.js")).toBe(true);
    expect(plan?.urlsOf(["/_akan/client/card.js"])).toEqual([
      "/_akan/client/rsc.js",
      "/_akan/vendor/ui.js",
      "/_akan/client/card.js",
    ]);
    expect(await planOf(prebuilt)).toBeUndefined();
  });

  test("fails a page whose route the production artifact lacks as artifactMissing, a 500", async () => {
    const failures: unknown[] = [];
    const errorPageResponse = WebRouteContext.prototype.errorPageResponse;
    WebRouteContext.prototype.errorPageResponse = async (_req, _scope, err) => {
      failures.push(err);
      return new Response(null, { status: 500 });
    };
    try {
      await withFullSsrCacheHarness(async ({ fullSsr }) => await fullSsr(new Request("https://example.test/docs")), {
        seedIndex: { entries: [{ routeId: "/docs", pattern: "/docs", seeds: [] }], globalLayoutFiles: [] },
      });
    } finally {
      WebRouteContext.prototype.errorPageResponse = errorPageResponse;
    }
    expect(AkanError.is(failures[0], "artifactMissing")).toBe(true);
    expect(failures[0]).toMatchObject({
      statusCode: 500,
      message: "[SSR] route /docs missing from production artifact — rebuild with `akan build` to include it",
    });
  });
});

describe("WebRouter full SSR cache orchestration", () => {
  test("treats client-aborted SSR renders as closed requests instead of fatal errors", async () => {
    const worker: FakeRscWorker = {
      ...createFakeRscWorker(),
      async renderWithMeta() {
        throw new Error("The connection was closed.");
      },
    };

    await withFullSsrCacheHarness(
      async ({ fullSsr }) => {
        const response = await fullSsr(new Request("https://example.test/docs"));

        expect(response.status).toBe(499);
        expect(await response.text()).toBe("");
      },
      { worker },
    );
  });

  test("injects the initial RSC route state into the client bootstrap", async () => {
    const encodedState = encodeAkanRouterState({
      version: 1,
      buildId: 1,
      href: "https://example.test/docs",
      routeId: "/docs",
      segments: [{ kind: "page", path: "/docs", key: "page:/docs:0" }],
    });
    const worker = createFakeRscWorker(() => ({ cacheState: { cacheable: true, revalidate: 5 } }));
    const originalRenderWithMeta = worker.renderWithMeta.bind(worker);
    worker.renderWithMeta = async (req) => {
      const result = await originalRenderWithMeta(req);
      if (result.type !== "stream") return result;
      return {
        ...result,
        trace: {
          pathname: new URL(req.url).pathname,
          routeId: "/docs",
          cache: "bypass",
          routeState: encodedState,
        },
      };
    };
    const routeStates: Array<string | undefined> = [];

    await withFullSsrCacheHarness(
      async ({ fullSsr }) => {
        await fullSsr(new Request("https://example.test/docs"));
      },
      {
        worker,
        onRenderInput: (input) => routeStates.push(input.bootstrapData?.routeState),
      },
    );

    expect(routeStates[0]).toBe(encodedState);
  });

  test("names whom a page is drawn for, unless it is a visitor's or its cookies name two", async () => {
    const tokenOf = (id: string) => `h.${Buffer.from(JSON.stringify({ self: { id } })).toString("base64url")}.s`;
    const cookiesOf = (jwt: string) => SessionCookie.issue(jwt).map((line) => line.split(";", 1)[0] ?? "");
    const [token = "", claims = ""] = cookiesOf(tokenOf("ann"));
    const drawnFor: Array<string | undefined> = [];
    await withFullSsrCacheHarness(
      async ({ fullSsr }) => {
        const cookies = [[token, claims], [token], [token, cookiesOf(tokenOf("bob"))[1]], [claims], ["theme=dark"], []];
        for (const pairs of cookies)
          await fullSsr(new Request("https://example.test/docs", { headers: { cookie: pairs.join("; ") } }));
      },
      { onRenderInput: (input) => drawnFor.push(input.bootstrapData?.drawnFor) },
    );

    const ann = signedInPeople(tokenOf("ann")) ?? undefined;
    expect(ann).toBeTruthy();
    expect(drawnFor).toEqual([ann, ann, undefined, undefined, undefined, undefined]);
  });

  test("repeats how often somebody signed out in the browser, a number alone, in a page drawn for somebody", async () => {
    const token = `h.${Buffer.from(JSON.stringify({ self: { id: "ann" } })).toString("base64url")}.s`;
    const session = SessionCookie.issue(token)[0]?.split(";", 1)[0];
    const count = `${signOutsKeyOf(getEnv().appName)}=`;
    const told: Array<number | undefined> = [];
    await withFullSsrCacheHarness(
      async ({ fullSsr }) => {
        for (const pairs of [[session, `${count}3`], [session], [session, `${count}<b>`], [`${count}3`]])
          await fullSsr(new Request("https://example.test/docs", { headers: { cookie: pairs.join("; ") } }));
      },
      { onRenderInput: (input) => told.push(input.bootstrapData?.signOuts) },
    );
    expect(told).toEqual([3, undefined, undefined, undefined]);
  });

  test("names nobody in a page that a shared cache may hand to the next visitor", async () => {
    const before = process.env.AKAN_HTML_CACHE_CONTROL;
    process.env.AKAN_HTML_CACHE_CONTROL = "off";
    const token = `h.${Buffer.from(JSON.stringify({ self: { id: "ann" } })).toString("base64url")}.s`;
    const cookie = SessionCookie.issue(token)
      .map((line) => line.split(";", 1)[0])
      .join("; ");
    const drawnFor: Array<string | undefined> = [];
    try {
      const cacheControl = await withFullSsrCacheHarness(
        async ({ fullSsr }) =>
          (await fullSsr(new Request("https://example.test/docs", { headers: { cookie } }))).headers.get(
            "cache-control",
          ),
        { onRenderInput: (input) => drawnFor.push(input.bootstrapData?.drawnFor) },
      );
      expect(cacheControl).toBeNull();
      expect(drawnFor).toEqual([undefined]);
    } finally {
      setEnv("AKAN_HTML_CACHE_CONTROL", before);
    }
  });

  test.each([
    ["public, max-age=60", false],
    ['private="set-cookie", max-age=60', false],
    ["no-cache", false],
    ["max-age=0, private", true],
    ["no-store", true],
  ])("asks who may keep a page of the header that a web proxy puts on it, as %s", async (cacheControl, isNamed) => {
    const token = `h.${Buffer.from(JSON.stringify({ self: { id: "ann" } })).toString("base64url")}.s`;
    const [cookie = ""] = SessionCookie.issue(token).map((line) => line.split(";", 1)[0]);
    const drawnFor: Array<string | undefined> = [];
    await withFullSsrCacheHarness(
      async ({ fullSsr }) => {
        const request = new Request("https://example.test/docs", { headers: { cookie } });
        ProxiedAnswer.announce(request, new Headers({ "Cache-Control": cacheControl }));
        await fullSsr(request);
      },
      { onRenderInput: (input) => drawnFor.push(input.bootstrapData?.drawnFor) },
    );
    expect(drawnFor).toEqual([isNamed ? (signedInPeople(token) ?? undefined) : undefined]);
  });

  test("renders worker not-found streams as full document 404 responses", async () => {
    const fakeWorker = createFakeRscWorker(() => ({
      status: 404,
      cacheState: { cacheable: false, reason: "render-not-found" },
    }));

    await withFullSsrCacheHarness(
      async ({ fullSsr }) => {
        const response = await fullSsr(new Request("https://example.test/docs/missing"));

        expect(response.status).toBe(404);
        expect(response.headers.get("X-Akan-Cache")).toBeNull();
        await expect(response.text()).resolves.toContain("/docs/missing:render-1");
      },
      { worker: fakeWorker },
    );
  });

  test("uses the host system page only when worker not-found fallback rendering is unavailable", async () => {
    const fakeWorker: FakeRscWorker = {
      ...createFakeRscWorker(),
      async renderWithMeta(req) {
        this.renderCalls.push(req);
        return { type: "not-found" };
      },
    };

    await withFullSsrCacheHarness(
      async ({ fullSsr, fakeWorker }) => {
        const response = await fullSsr(new Request("https://example.test/docs/missing"));

        expect(response.status).toBe(404);
        expect(response.headers.get("Cache-Control")).toContain("no-store");
        await expect(response.text()).resolves.toContain("Page not found");
        expect(fakeWorker.renderCalls).toHaveLength(1);
      },
      { worker: fakeWorker },
    );
  });

  test("marks production HTML private when the request carries a cookie or Authorization, revalidated otherwise", async () => {
    await withFullSsrCacheHarness(async ({ fullSsr }) => {
      const anonymous = await fullSsr(new Request("https://example.test/docs"));
      expect(anonymous.headers.get("Cache-Control")).toBe("no-cache");
      await anonymous.text();
      const cached = await fullSsr(new Request("https://example.test/docs"));
      expect(cached.headers.get("X-Akan-Cache")).toBe("HIT");
      expect(cached.headers.get("Cache-Control")).toBe("no-cache");
      await cached.text();
      const themed = await fullSsr(new Request("https://example.test/docs", { headers: { cookie: "theme=dark" } }));
      expect(themed.headers.get("Cache-Control")).toBe("no-cache");
      await themed.text();
      const withCookie = await fullSsr(new Request("https://example.test/docs", { headers: { cookie: "jwt=1" } }));
      expect(withCookie.headers.get("Cache-Control")).toBe("private, no-cache");
      await withCookie.text();
      const withAuth = await fullSsr(
        new Request("https://example.test/docs", { headers: { authorization: "Bearer 1" } }),
      );
      expect(withAuth.headers.get("Cache-Control")).toBe("private, no-cache");
      await withAuth.text();
    });
  });

  test("answers a visitor who carries only a tracking cookie from the pages anonymous visitors share", async () => {
    await withFullSsrCacheHarness(async ({ fullSsr, fakeWorker }) => {
      const ask = async (cookie?: string) => {
        const headers = cookie ? { cookie } : undefined;
        const response = await fullSsr(new Request("https://example.test/docs", { headers }));
        await response.text();
        return [response.headers.get("X-Akan-Cache"), response.headers.get("X-Akan-Cache-Reason")];
      };

      expect(await ask("_ga=GA1.1.1")).toEqual(["MISS", null]);
      expect(await ask()).toEqual(["HIT", null]);
      expect(await ask("_ga=GA1.1.2; akan-lang=ko")).toEqual(["HIT", null]);
      expect(await ask("_ga=GA1.1.2; jwt=1")).toEqual(["BYPASS", "request-not-public"]);
      expect(fakeWorker.renderCalls).toHaveLength(2);
    });
  });

  test("lets a signed-in visitor read the shared pages under AKAN_ROUTE_CACHE_SIGNED_IN, and never keeps their render", async () => {
    const previous = process.env.AKAN_ROUTE_CACHE_SIGNED_IN;
    process.env.AKAN_ROUTE_CACHE_SIGNED_IN = "1";
    try {
      await withFullSsrCacheHarness(async ({ fullSsr, fakeWorker }) => {
        const ask = async (headers?: Record<string, string>) => {
          const response = await fullSsr(new Request("https://example.test/docs", { headers }));
          await response.text();
          return {
            cache: response.headers.get("X-Akan-Cache"),
            reason: response.headers.get("X-Akan-Cache-Reason"),
            control: response.headers.get("Cache-Control"),
          };
        };
        const bypass = { cache: "BYPASS", reason: "request-not-public", control: "private, no-cache" };

        expect(await ask({ cookie: "jwt=1" })).toEqual(bypass);
        expect(await ask({ authorization: "Bearer 1" })).toEqual(bypass);
        expect((await ask()).cache).toBe("MISS");
        expect(await ask({ cookie: "jwt=1" })).toEqual({ cache: "HIT", reason: null, control: "private, no-cache" });
        expect(fakeWorker.renderCalls).toHaveLength(3);
      });
    } finally {
      setEnv("AKAN_ROUTE_CACHE_SIGNED_IN", previous);
    }
  });

  test("takes the anonymous HTML Cache-Control from the env, and sends none when it is off", async () => {
    const previous = process.env.AKAN_HTML_CACHE_CONTROL;
    try {
      process.env.AKAN_HTML_CACHE_CONTROL = "public, s-maxage=60";
      await withFullSsrCacheHarness(async ({ fullSsr }) => {
        const anonymous = await fullSsr(new Request("https://example.test/docs"));
        expect(anonymous.headers.get("Cache-Control")).toBe("public, s-maxage=60");
        await anonymous.text();
        const withCookie = await fullSsr(new Request("https://example.test/docs", { headers: { cookie: "jwt=1" } }));
        expect(withCookie.headers.get("Cache-Control")).toBe("private, no-cache");
        await withCookie.text();
      });
      process.env.AKAN_HTML_CACHE_CONTROL = "off";
      await withFullSsrCacheHarness(async ({ fullSsr }) => {
        const withCookie = await fullSsr(new Request("https://example.test/docs", { headers: { cookie: "jwt=1" } }));
        expect(withCookie.headers.get("Cache-Control")).toBeNull();
        await withCookie.text();
      });
    } finally {
      setEnv("AKAN_HTML_CACHE_CONTROL", previous);
    }
  });

  test("sends Strict-Transport-Security on an HTTPS production page only, unless the env turns it off", async () => {
    const previous = process.env.AKAN_HSTS;
    try {
      delete process.env.AKAN_HSTS;
      await withFullSsrCacheHarness(async ({ fullSsr }) => {
        const secure = await fullSsr(new Request("https://example.test/docs"));
        expect(secure.headers.get("Strict-Transport-Security")).toBe("max-age=31536000");
        expect(secure.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'self'");
        await secure.text();
        const plain = await fullSsr(new Request("http://example.test/docs"));
        expect(plain.headers.get("Strict-Transport-Security")).toBeNull();
        await plain.text();
        const forwarded = await fullSsr(
          new Request("http://akan-child/docs", { headers: { host: "example.test", "x-forwarded-proto": "https" } }),
        );
        expect(forwarded.headers.get("Strict-Transport-Security")).toBe("max-age=31536000");
        await forwarded.text();
      });
      const originalSend = process.send;
      process.send = ((): boolean => true) as typeof process.send;
      try {
        await withFullSsrCacheHarness(
          async ({ fullSsr }) => {
            const dev = await fullSsr(new Request("https://example.test/docs"));
            expect(dev.headers.get("Strict-Transport-Security")).toBeNull();
            await dev.text();
          },
          { nodeEnv: "development", commandType: "start" },
        );
      } finally {
        process.send = originalSend;
      }
      process.env.AKAN_HSTS = "off";
      await withFullSsrCacheHarness(async ({ fullSsr }) => {
        const secure = await fullSsr(new Request("https://example.test/docs"));
        expect(secure.headers.get("Strict-Transport-Security")).toBeNull();
        await secure.text();
      });
    } finally {
      setEnv("AKAN_HSTS", previous);
    }
  });

  test("serves the RSC client manifest only outside production unless the env exposes it", async () => {
    const previous = process.env.AKAN_EXPOSE_RSC_MANIFEST;
    try {
      delete process.env.AKAN_EXPOSE_RSC_MANIFEST;
      await withFullSsrCacheHarness(async ({ renderEnvRoutes }) => {
        expect(renderEnvRoutes["/__rsc/manifest"]).toBeUndefined();
      });
      process.env.AKAN_EXPOSE_RSC_MANIFEST = "1";
      await withFullSsrCacheHarness(async ({ renderEnvRoutes }) => {
        expect(renderEnvRoutes["/__rsc/manifest"]).toBeDefined();
      });
    } finally {
      setEnv("AKAN_EXPOSE_RSC_MANIFEST", previous);
    }
  });

  test("serves one stored page to requests that differ only in parameter order or a tracking parameter", async () => {
    const worker = createFakeRscWorker(() => ({
      cacheState: { cacheable: true, revalidate: 5, queryForm: "canonical" },
    }));
    await withFullSsrCacheHarness(
      async ({ fullSsr, fakeWorker }) => {
        const cacheOf = async (href: string) => {
          const response = await fullSsr(new Request(`https://example.test${href}`));
          await response.text();
          return response.headers.get("X-Akan-Cache");
        };

        expect(await cacheOf("/docs?b=2&a=1")).toBe("MISS");
        expect(await cacheOf("/docs?a=1&b=2")).toBe("HIT");
        expect(await cacheOf("/docs?utm_source=news&a=1&fbclid=x&b=2")).toBe("HIT");
        expect(await cacheOf("/docs?a=1&b=3")).toBe("MISS");
        expect(fakeWorker.renderCalls).toHaveLength(2);
      },
      { worker },
    );
  });

  test("keeps a stored page per query as requested for a route keyed on its exact query", async () => {
    const worker = createFakeRscWorker(() => ({ cacheState: { cacheable: true, revalidate: 5, queryForm: "exact" } }));
    await withFullSsrCacheHarness(
      async ({ fullSsr, fakeWorker }) => {
        const cacheOf = async (href: string) => {
          const response = await fullSsr(new Request(`https://example.test${href}`));
          await response.text();
          return response.headers.get("X-Akan-Cache");
        };

        expect(await cacheOf("/docs?b=2&a=1")).toBe("MISS");
        expect(await cacheOf("/docs?a=1&b=2")).toBe("MISS");
        expect(await cacheOf("/docs?utm_source=news&a=1&b=2")).toBe("MISS");
        expect(await cacheOf("/docs?b=2&a=1")).toBe("HIT");
        expect(await cacheOf("/docs?a=1&b=2")).toBe("HIT");
        expect(fakeWorker.renderCalls).toHaveLength(3);
      },
      { worker },
    );
  });

  test("tallies the HTML cache's hits and misses by how the route keyed the query and its bypasses by reason", async () => {
    const worker = createFakeRscWorker(() => ({
      cacheState: { cacheable: true, revalidate: 5, queryForm: "canonical" },
    }));
    await withFullSsrCacheHarness(
      async ({ fullSsr }) => {
        const before = RouteCacheTally.snapshot().html;
        for (const [href, headers] of [
          ["/docs?b=2&a=1", {}],
          ["/docs?a=1&b=2", {}],
          ["/docs?a=1&b=2&utm_source=news", {}],
          ["/docs?a=1&b=3", { cookie: "jwt=1" }],
        ] as const)
          await (await fullSsr(new Request(`https://example.test${href}`, { headers }))).text();
        const after = RouteCacheTally.snapshot().html;

        expect(after.miss["rewritten-query"] - before.miss["rewritten-query"]).toBe(1);
        expect(after.hit["requested-query"] - before.hit["requested-query"]).toBe(1);
        expect(after.hit["rewritten-query"] - before.hit["rewritten-query"]).toBe(1);
        expect(after.bypass["request-not-public"] - before.bypass["request-not-public"]).toBe(1);
      },
      { worker },
    );
  });

  test("exposes the HTML cache's hits, misses and bypasses in the server's scrape", async () => {
    const worker = createFakeRscWorker(() => ({
      cacheState: { cacheable: true, revalidate: 5, queryForm: "canonical" },
    }));
    await withFullSsrCacheHarness(
      async ({ fullSsr, router }) => {
        const scrape = new ServerMetrics(
          { logger: new Logger("test"), serverMode: "solo" } as unknown as ConstructorParameters<
            typeof ServerMetrics
          >[0],
          {} as unknown as ServerListener,
          () => router,
        );
        const lookups = () => {
          const family = scrape.families().find((each) => each.name === "akan_route_cache_lookups_total");
          const samples = family?.type === "counter" ? family.samples : [];
          const sum = (outcome: string) =>
            samples
              .filter(({ labels }) => labels.cache === "html" && labels.role === "solo" && labels.outcome === outcome)
              .reduce((total, sample) => total + sample.value, 0);
          return { hit: sum("hit"), miss: sum("miss"), bypass: sum("bypass") };
        };
        const before = lookups();
        await (await fullSsr(new Request("https://example.test/docs?b=2&a=1"))).text();
        const missed = lookups();
        await (await fullSsr(new Request("https://example.test/docs?a=1&b=2"))).text();
        const hit = lookups();
        await (
          await fullSsr(new Request("https://example.test/docs?a=1&b=3", { headers: { cookie: "jwt=1" } }))
        ).text();
        const bypassed = lookups();

        expect(missed).toEqual({ ...before, miss: before.miss + 1 });
        expect(hit).toEqual({ ...missed, hit: missed.hit + 1 });
        expect(bypassed).toEqual({ ...hit, bypass: hit.bypass + 1 });
      },
      { worker },
    );
  });

  test("tallies a route keyed on its exact query under the query as requested, whatever order it was asked in", async () => {
    const worker = createFakeRscWorker(() => ({ cacheState: { cacheable: true, revalidate: 5, queryForm: "exact" } }));
    await withFullSsrCacheHarness(
      async ({ fullSsr }) => {
        const before = RouteCacheTally.snapshot().html;
        for (const href of ["/docs?b=2&a=1", "/docs?a=1&b=2", "/docs?b=2&a=1"])
          await (await fullSsr(new Request(`https://example.test${href}`))).text();
        const after = RouteCacheTally.snapshot().html;

        expect(after.miss["requested-query"] - before.miss["requested-query"]).toBe(2);
        expect(after.hit["requested-query"] - before.hit["requested-query"]).toBe(1);
        expect(after.miss["rewritten-query"] - before.miss["rewritten-query"]).toBe(0);
        expect(after.hit["rewritten-query"] - before.hit["rewritten-query"]).toBe(0);
      },
      { worker },
    );
  });

  test("stores completed full SSR HTML and serves the next request from cache", async () => {
    await withFullSsrCacheHarness(async ({ fullSsr, fakeWorker }) => {
      const first = await fullSsr(new Request("https://example.test/docs"));
      expect(first.headers.get("X-Akan-Cache")).toBe("MISS");
      const firstHtml = await first.text();
      expect(firstHtml).toContain("/docs:render-1");
      expect(fakeWorker.renderCalls).toHaveLength(1);

      const second = await fullSsr(new Request("https://example.test/docs"));
      expect(second.headers.get("X-Akan-Cache")).toBe("HIT");
      await expect(second.text()).resolves.toBe(firstHtml);
      expect(fakeWorker.renderCalls).toHaveLength(1);
    });
  });

  test("asks for the page's own stylesheet in a header, ahead of whatever the document preloads", async () => {
    const styled = (cssUrl: string) => ({ cssUrl, cssRelPath: cssUrl.slice(1) });
    const artifact = {
      ...createTestArtifact(),
      cssAssets: { "": styled("/_akan/styles/main.css"), office: styled("/_akan/styles/office.css") },
      basePaths: ["office"],
    };
    await withFullSsrCacheHarness(
      async ({ fullSsr }) => {
        const linkOf = async (path: string, init?: RequestInit) => {
          const response = await fullSsr(new Request(`https://example.test${path}`, init));
          await response.text();
          return [response.headers.get("X-Akan-Cache"), response.headers.get("Link")];
        };
        const main = "</_akan/styles/main.css>; rel=preload; as=style";

        expect(await linkOf("/en/docs")).toEqual(["MISS", main]);
        expect(await linkOf("/en/docs")).toEqual(["HIT", main]);
        expect(await linkOf("/en/docs/head", { method: "HEAD" })).toEqual(["BYPASS", main]);
        expect((await linkOf("/en/office/docs"))[1]).toBe("</_akan/styles/office.css>; rel=preload; as=style");
      },
      { artifact },
    );
    await withFullSsrCacheHarness(async ({ fullSsr }) => {
      expect((await fullSsr(new Request("https://example.test/en/docs"))).headers.has("Link")).toBe(false);
    });
  });

  test("answers a cache hit with the stored encoding the client takes", async () => {
    await withFullSsrCacheHarness(
      async ({ fullSsr }) => {
        const first = await fullSsr(new Request("https://example.test/docs"));
        const firstHtml = await first.text();
        expect(Buffer.byteLength(firstHtml)).toBeGreaterThan(1024);
        await sleep(50);

        const hit = await fullSsr(new Request("https://example.test/docs", { headers: { "accept-encoding": "br" } }));
        expect(hit.headers.get("X-Akan-Cache")).toBe("HIT");
        expect(hit.headers.get("Content-Encoding")).toBe("br");
        expect(brotliDecompressSync(Buffer.from(await hit.arrayBuffer())).toString()).toBe(firstHtml);
      },
      { renderBody: () => "<p>section</p>".repeat(100) },
    );
  });

  test("answers a cache hit, in each encoding, with the bytes and headers the page's text encodes to", async () => {
    const html = `<html><body>${"<p>한글 문단 😀 &amp; more</p>".repeat(120)}</body></html>`;
    const streamed = encoder.encode(html);
    const chunks = Array.from({ length: Math.ceil(streamed.byteLength / 7) }, (_, index) =>
      streamed.subarray(index * 7, (index + 1) * 7),
    );
    await withFullSsrCacheHarness(
      async ({ fullSsr, router }) => {
        const first = await fullSsr(new Request("https://example.test/docs"));
        expect(Buffer.from(await first.arrayBuffer()).equals(Buffer.from(streamed))).toBe(true);
        const expected = await encodeBody(html);
        while (router.getMetrics().httpHtmlCacheEntries === 0) await sleep(5);

        expect(router.getMetrics().httpHtmlCacheBytes).toBe(expected.byteLength);
        for (const encoding of [null, "br", "gzip"] as const) {
          const headers: Record<string, string> = encoding ? { "accept-encoding": encoding } : {};
          const hit = await fullSsr(new Request("https://example.test/docs", { headers }));
          const body = encoding ? expected.encodings[encoding] : streamed;
          expect(hit.headers.get("X-Akan-Cache")).toBe("HIT");
          expect(hit.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
          expect(hit.headers.get("Content-Encoding")).toBe(encoding);
          expect(hit.headers.get("Content-Length")).toBe(encoding && body ? String(body.byteLength) : null);
          expect(hit.headers.get("Vary")).toBe("Accept-Encoding");
          expect(hit.headers.get("ETag")).toBeNull();
          expect(body && Buffer.from(await hit.arrayBuffer()).equals(Buffer.from(body))).toBe(true);
        }
      },
      {
        renderStream: () =>
          new ReadableStream<Uint8Array>({
            start(controller) {
              for (const chunk of chunks) controller.enqueue(chunk);
              controller.close();
            },
          }),
      },
    );
  });

  test("keeps production HTML cache on by default and allows explicit env opt-out", async () => {
    await withFullSsrCacheHarness(async ({ fullSsr, fakeWorker }) => {
      const first = await fullSsr(new Request("https://example.test/uncurated"));
      expect(first.headers.get("X-Akan-Cache")).toBe("MISS");
      await first.text();

      const second = await fullSsr(new Request("https://example.test/uncurated"));
      expect(second.headers.get("X-Akan-Cache")).toBe("HIT");
      await second.text();
      expect(fakeWorker.renderCalls).toHaveLength(1);
    });

    await withFullSsrCacheHarness(
      async ({ fullSsr, fakeWorker }) => {
        const first = await fullSsr(new Request("https://example.test/uncurated"));
        expect(first.headers.get("X-Akan-Cache")).toBe("BYPASS");
        expect(first.headers.get("X-Akan-Cache-Reason")).toBe("env-opt-out");
        await first.text();

        const second = await fullSsr(new Request("https://example.test/uncurated"));
        expect(second.headers.get("X-Akan-Cache")).toBe("BYPASS");
        await second.text();
        expect(fakeWorker.renderCalls).toHaveLength(2);
      },
      { htmlCacheEnabled: "0" },
    );
  });

  test("renders every boundary in place for a crawler and caches its HTML apart from a browser's", async () => {
    const googlebot = { "user-agent": "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)" };
    const inlineFlags: Array<boolean | undefined> = [];

    await withFullSsrCacheHarness(
      async ({ fullSsr, fakeWorker }) => {
        const browser = await fullSsr(new Request("https://example.test/docs/seo"));
        expect(browser.headers.get("X-Akan-Cache")).toBe("MISS");
        await expect(browser.text()).resolves.toContain("/docs/seo:render-1");

        const crawler = await fullSsr(new Request("https://example.test/docs/seo", { headers: googlebot }));
        expect(crawler.headers.get("X-Akan-Cache")).toBe("MISS");
        await expect(crawler.text()).resolves.toContain("/docs/seo:render-2");

        const crawlerAgain = await fullSsr(new Request("https://example.test/docs/seo", { headers: googlebot }));
        expect(crawlerAgain.headers.get("X-Akan-Cache")).toBe("HIT");
        await expect(crawlerAgain.text()).resolves.toContain("/docs/seo:render-2");

        const browserAgain = await fullSsr(new Request("https://example.test/docs/seo"));
        expect(browserAgain.headers.get("X-Akan-Cache")).toBe("HIT");
        await expect(browserAgain.text()).resolves.toContain("/docs/seo:render-1");
        expect(fakeWorker.renderCalls).toHaveLength(2);
      },
      { onRenderInput: (input) => inlineFlags.push(input.inlineBoundaries) },
    );

    expect(inlineFlags).toEqual([false, true]);
  });

  test("does not populate HTML cache from HEAD responses", async () => {
    await withFullSsrCacheHarness(async ({ fullSsr, fakeWorker }) => {
      const head = await fullSsr(new Request("https://example.test/docs/head", { method: "HEAD" }));
      expect(head.headers.get("X-Akan-Cache")).toBe("BYPASS");
      expect(head.headers.get("X-Akan-Cache-Reason")).toBe("request-not-public");
      await head.text();

      const get = await fullSsr(new Request("https://example.test/docs/head"));
      expect(get.headers.get("X-Akan-Cache")).toBe("MISS");
      await expect(get.text()).resolves.toContain("/docs/head:render-2");
      expect(fakeWorker.renderCalls).toHaveLength(2);
    });
  });

  test("does not store full SSR HTML when the body cap is exceeded, and says why from the next response", async () => {
    await withFullSsrCacheHarness(
      async ({ fullSsr, fakeWorker }) => {
        const first = await fullSsr(new Request("https://example.test/docs/large"));
        expect(first.headers.get("X-Akan-Cache")).toBe("MISS");
        await expect(first.text()).resolves.toContain("/docs/large:render-1");

        const second = await fullSsr(new Request("https://example.test/docs/large"));
        expect(second.headers.get("X-Akan-Cache")).toBe("BYPASS");
        expect(second.headers.get("X-Akan-Cache-Reason")).toBe("body-too-large");
        await expect(second.text()).resolves.toContain("/docs/large:render-2");
        expect(fakeWorker.renderCalls).toHaveLength(2);
      },
      { htmlCacheMaxBodyBytes: "4" },
    );
  });

  test("a page over the body cap that also reads the request says it reads the request", async () => {
    const fakeWorker = createFakeRscWorker(() => ({
      cacheState: { cacheable: false, reason: "dynamic-request-api" },
    }));

    await withFullSsrCacheHarness(
      async ({ fullSsr }) => {
        const first = await fullSsr(new Request("https://example.test/docs/large-dynamic"));
        await first.text();
        const second = await fullSsr(new Request("https://example.test/docs/large-dynamic"));
        await second.text();

        expect([second.headers.get("X-Akan-Cache"), second.headers.get("X-Akan-Cache-Reason")]).toEqual([
          "BYPASS",
          "dynamic-request-api",
        ]);
      },
      { worker: fakeWorker, htmlCacheMaxBodyBytes: "4" },
    );
  });

  test("a page that answered not-found or redirected after its stream began says so from the next response", async () => {
    const cases: { render: Parameters<typeof createFakeRscWorker>[0]; reason: string }[] = [
      { render: () => ({ cacheState: { cacheable: false, reason: "render-not-found" } }), reason: "render-not-found" },
      { render: () => ({ cacheState: { cacheable: false, reason: "late-redirect" } }), reason: "late-redirect" },
      {
        render: () => ({
          cacheState: { cacheable: true, revalidate: 5 },
          lateControl: { type: "not-found" },
          lateControlAfterMs: 5,
        }),
        reason: "render-not-found",
      },
    ];
    for (const { render, reason } of cases) {
      const fakeWorker = createFakeRscWorker(render);

      await withFullSsrCacheHarness(
        async ({ fullSsr }) => {
          const first = await fullSsr(new Request("https://example.test/docs/late"));
          expect([first.status, first.headers.get("X-Akan-Cache")]).toEqual([200, "MISS"]);
          await first.text();
          const second = await fullSsr(new Request("https://example.test/docs/late"));
          await second.text();

          expect([second.headers.get("X-Akan-Cache"), second.headers.get("X-Akan-Cache-Reason")]).toEqual([
            "BYPASS",
            reason,
          ]);
          expect(fakeWorker.renderCalls).toHaveLength(2);
        },
        { worker: fakeWorker },
      );
    }
  });

  test("a not-found is held for a minute, not for a long route TTL, and the page is cached once it exists", async () => {
    let found = false;
    const fakeWorker = createFakeRscWorker(() => ({
      cacheState: found ? { cacheable: true, revalidate: 3600 } : { cacheable: false, reason: "render-not-found" },
    }));
    const cacheOf = async (fullSsr: FullSsrHandler) => {
      const response = await fullSsr(new Request("https://example.test/docs/soon"));
      await response.text();
      return [response.headers.get("X-Akan-Cache"), response.headers.get("X-Akan-Cache-Reason")];
    };
    const startedAt = performance.now();
    const now = spyOn(performance, "now");
    try {
      await withFullSsrCacheHarness(
        async ({ fullSsr }) => {
          expect(await cacheOf(fullSsr)).toEqual(["MISS", null]);
          found = true;
          now.mockReturnValue(startedAt + 59_000);
          expect(await cacheOf(fullSsr)).toEqual(["BYPASS", "render-not-found"]);
          now.mockReturnValue(startedAt + 61_000);
          expect(await cacheOf(fullSsr)).toEqual(["MISS", null]);
          expect(await cacheOf(fullSsr)).toEqual(["HIT", null]);
          expect(fakeWorker.renderCalls).toHaveLength(3);
        },
        { worker: fakeWorker, htmlCacheTtl: "3600" },
      );
    } finally {
      now.mockRestore();
    }
  });

  test("does not store full SSR HTML when worker cache state is uncacheable, and says why from the next response", async () => {
    const fakeWorker = createFakeRscWorker(() => ({
      cacheState: { cacheable: false, reason: "dynamic-request-api" },
    }));

    await withFullSsrCacheHarness(
      async ({ fullSsr }) => {
        const first = await fullSsr(new Request("https://example.test/docs/dynamic"));
        expect(first.headers.get("X-Akan-Cache")).toBe("MISS");
        await expect(first.text()).resolves.toContain("/docs/dynamic:render-1");

        const second = await fullSsr(new Request("https://example.test/docs/dynamic"));
        expect(second.headers.get("X-Akan-Cache")).toBe("BYPASS");
        expect(second.headers.get("X-Akan-Cache-Reason")).toBe("dynamic-request-api");
        await expect(second.text()).resolves.toContain("/docs/dynamic:render-2");
        expect(fakeWorker.renderCalls).toHaveLength(2);
      },
      { worker: fakeWorker },
    );
  });

  test("a render that was cancelled or failed leaves the next request a plain miss", async () => {
    for (const reason of ["cancelled", "error", "missing-cache-state"]) {
      const fakeWorker = createFakeRscWorker(() => ({ cacheState: { cacheable: false, reason } }));

      await withFullSsrCacheHarness(
        async ({ fullSsr }) => {
          const first = await fullSsr(new Request("https://example.test/docs/transient"));
          await first.text();
          const second = await fullSsr(new Request("https://example.test/docs/transient"));
          await second.text();

          expect([second.headers.get("X-Akan-Cache"), second.headers.get("X-Akan-Cache-Reason")]).toEqual([
            "MISS",
            null,
          ]);
        },
        { worker: fakeWorker },
      );
    }
  });

  test("answers a redirect known before the response starts with a real one", async () => {
    const fakeWorker = createFakeRscWorker(() => ({
      lateControl: { type: "redirect", location: "/login", method: "replace", status: 307 },
    }));

    await withFullSsrCacheHarness(
      async ({ fullSsr }) => {
        const response = await fullSsr(new Request("https://example.test/docs/redirect"));
        expect(response.status).toBe(307);
        expect(response.headers.get("Location")).toBe("/login");
        expect(response.headers.get("Cache-Control")).toBe("no-store");
      },
      { worker: fakeWorker },
    );
  });

  test("answers HEAD as it answers GET and abandons the unread document as an abort", async () => {
    const fakeWorker = createFakeRscWorker((req) => ({
      lateControl: req.url.endsWith("/office")
        ? { type: "redirect", location: "/en", method: "replace", status: 308 }
        : null,
    }));
    const reasons: unknown[] = [];

    await withFullSsrCacheHarness(
      async ({ fullSsr }) => {
        const get = await fullSsr(new Request("https://example.test/en/office"));
        const head = await fullSsr(new Request("https://example.test/en/office", { method: "HEAD" }));
        expect(head.status).toBe(308);
        expect(head.status).toBe(get.status);
        expect(head.headers.get("Location")).toBe(get.headers.get("Location"));

        const page = await fullSsr(new Request("https://example.test/en", { method: "HEAD" }));
        expect(page.status).toBe(200);
        expect(await page.text()).toBe("");

        await sleep(0);
        expect(reasons).toHaveLength(3);
        for (const reason of reasons) expect(reason).toMatchObject({ name: "AbortError" });
      },
      {
        worker: fakeWorker,
        renderStream: () =>
          new ReadableStream<Uint8Array>({
            cancel(reason) {
              reasons.push(reason);
            },
          }),
      },
    );
  });

  test("sends a same-origin redirect relative and any other target absolute", async () => {
    const fakeWorker = createFakeRscWorker();
    const locations: Record<string, string> = {
      "/a": "/login?next=%2Fa#top",
      "/b": "http://localhost:4200/login",
      "/c": "https://other.test/login",
      "/d": "//other.test/login",
      "/e": "http://localhost:4200//other.test/login",
    };
    fakeWorker.renderWithMeta = async (req: Request) => ({
      type: "redirect",
      location: locations[new URL(req.url).pathname.replace("/docs", "")] ?? "/",
      method: "replace",
      status: 307,
    });

    await withFullSsrCacheHarness(
      async ({ fullSsr }) => {
        const locationOf = async (path: string) =>
          (await fullSsr(new Request(`http://localhost:4200/docs${path}`))).headers.get("Location");
        expect(await locationOf("/a")).toBe("/login?next=%2Fa#top");
        expect(await locationOf("/b")).toBe("/login");
        expect(await locationOf("/c")).toBe("https://other.test/login");
        expect(await locationOf("/d")).toBe("http://other.test/login");
        expect(await locationOf("/e")).toBe("http://localhost:4200//other.test/login");
      },
      { worker: fakeWorker },
    );
  });

  test("answers a redirect the render raised before streaming with one no cache keeps", async () => {
    const fakeWorker = createFakeRscWorker();
    fakeWorker.renderWithMeta = async () => ({ type: "redirect", location: "/login", method: "replace", status: 308 });

    await withFullSsrCacheHarness(
      async ({ fullSsr }) => {
        const response = await fullSsr(new Request("https://example.test/docs/members"));
        expect(response.status).toBe(308);
        expect(response.headers.get("Location")).toBe("/login");
        expect(response.headers.get("Cache-Control")).toBe("no-store");
      },
      { worker: fakeWorker },
    );
  });

  test("does not store full SSR HTML when a late redirect is observed", async () => {
    const fakeWorker = createFakeRscWorker(() => ({
      cacheState: { cacheable: true, revalidate: 5 },
      lateControl: { type: "redirect", location: "/login", method: "replace", status: 307 },
      lateControlAfterMs: 5,
    }));

    await withFullSsrCacheHarness(
      async ({ fullSsr }) => {
        const first = await fullSsr(new Request("https://example.test/docs/redirect"));
        expect(first.headers.get("X-Akan-Cache")).toBe("MISS");
        await expect(first.text()).resolves.toContain("/docs/redirect:render-1");

        const second = await fullSsr(new Request("https://example.test/docs/redirect"));
        expect(second.headers.get("X-Akan-Cache")).toBe("BYPASS");
        expect(second.headers.get("X-Akan-Cache-Reason")).toBe("render-redirect");
        await expect(second.text()).resolves.toContain("/docs/redirect:render-2");
        expect(fakeWorker.renderCalls).toHaveLength(2);
      },
      { worker: fakeWorker },
    );
  });

  test("clears host HTML cache and forwards worker invalidation through the internal hook", async () => {
    await withFullSsrCacheHarness(async ({ fullSsr, fakeWorker, router }) => {
      const first = await fullSsr(new Request("https://example.test/docs/invalidate"));
      expect(first.headers.get("X-Akan-Cache")).toBe("MISS");
      await first.text();

      const second = await fullSsr(new Request("https://example.test/docs/invalidate"));
      expect(second.headers.get("X-Akan-Cache")).toBe("HIT");
      await second.text();
      expect(fakeWorker.renderCalls).toHaveLength(1);

      router.invalidateRouteCaches("manual");
      expect(fakeWorker.invalidations).toEqual(["manual"]);

      const third = await fullSsr(new Request("https://example.test/docs/invalidate"));
      expect(third.headers.get("X-Akan-Cache")).toBe("MISS");
      await expect(third.text()).resolves.toContain("/docs/invalidate:render-2");
      expect(fakeWorker.renderCalls).toHaveLength(2);
    });
  });

  test("invalidates only matching HTML cache entries by tag", async () => {
    const fakeWorker = createFakeRscWorker((req) => {
      const pathname = new URL(req.url).pathname;
      return {
        cacheState: {
          cacheable: true,
          routeId: pathname,
          revalidate: 30,
          tags: pathname.startsWith("/docs") ? ["docs"] : ["blog"],
        },
      };
    });

    await withFullSsrCacheHarness(
      async ({ fullSsr, router }) => {
        const docsFirst = await fullSsr(new Request("https://example.test/docs/tagged"));
        expect(docsFirst.headers.get("X-Akan-Cache")).toBe("MISS");
        await expect(docsFirst.text()).resolves.toContain("/docs/tagged:render-1");

        const blogFirst = await fullSsr(new Request("https://example.test/blog/tagged"));
        expect(blogFirst.headers.get("X-Akan-Cache")).toBe("MISS");
        const blogHtml = await blogFirst.text();
        expect(blogHtml).toContain("/blog/tagged:render-2");

        const docsHit = await fullSsr(new Request("https://example.test/docs/tagged"));
        expect(docsHit.headers.get("X-Akan-Cache")).toBe("HIT");
        await docsHit.text();
        const blogHit = await fullSsr(new Request("https://example.test/blog/tagged"));
        expect(blogHit.headers.get("X-Akan-Cache")).toBe("HIT");
        await expect(blogHit.text()).resolves.toBe(blogHtml);

        router.invalidateRouteCaches({ tags: ["docs"], reason: "manual" });
        expect(fakeWorker.invalidations).toEqual([{ tags: ["docs"], reason: "manual" }]);

        const docsAfterInvalidate = await fullSsr(new Request("https://example.test/docs/tagged"));
        expect(docsAfterInvalidate.headers.get("X-Akan-Cache")).toBe("MISS");
        await expect(docsAfterInvalidate.text()).resolves.toContain("/docs/tagged:render-3");

        const blogAfterInvalidate = await fullSsr(new Request("https://example.test/blog/tagged"));
        expect(blogAfterInvalidate.headers.get("X-Akan-Cache")).toBe("HIT");
        await expect(blogAfterInvalidate.text()).resolves.toBe(blogHtml);
      },
      { worker: fakeWorker, htmlCachePaths: "/docs,/blog" },
    );
  });

  test("invalidates only matching HTML cache entries by path", async () => {
    const fakeWorker = createFakeRscWorker((req) => {
      const pathname = new URL(req.url).pathname;
      return {
        cacheState: {
          cacheable: true,
          routeId: pathname,
          revalidate: 30,
          tags: [pathname.startsWith("/docs") ? "docs" : "blog"],
        },
      };
    });

    await withFullSsrCacheHarness(
      async ({ fullSsr, router }) => {
        const docsFirst = await fullSsr(new Request("https://example.test/docs/path"));
        expect(docsFirst.headers.get("X-Akan-Cache")).toBe("MISS");
        await expect(docsFirst.text()).resolves.toContain("/docs/path:render-1");

        const blogFirst = await fullSsr(new Request("https://example.test/blog/path"));
        expect(blogFirst.headers.get("X-Akan-Cache")).toBe("MISS");
        const blogHtml = await blogFirst.text();
        expect(blogHtml).toContain("/blog/path:render-2");

        const docsHit = await fullSsr(new Request("https://example.test/docs/path"));
        expect(docsHit.headers.get("X-Akan-Cache")).toBe("HIT");
        await docsHit.text();
        const blogHit = await fullSsr(new Request("https://example.test/blog/path"));
        expect(blogHit.headers.get("X-Akan-Cache")).toBe("HIT");
        await expect(blogHit.text()).resolves.toBe(blogHtml);

        router.invalidateRouteCaches({ paths: ["/docs"], reason: "path" });
        expect(fakeWorker.invalidations).toEqual([{ paths: ["/docs"], reason: "path" }]);

        const docsAfterInvalidate = await fullSsr(new Request("https://example.test/docs/path"));
        expect(docsAfterInvalidate.headers.get("X-Akan-Cache")).toBe("MISS");
        await expect(docsAfterInvalidate.text()).resolves.toContain("/docs/path:render-3");

        const blogAfterInvalidate = await fullSsr(new Request("https://example.test/blog/path"));
        expect(blogAfterInvalidate.headers.get("X-Akan-Cache")).toBe("HIT");
        await expect(blogAfterInvalidate.text()).resolves.toBe(blogHtml);
      },
      { worker: fakeWorker, htmlCachePaths: "/docs,/blog" },
    );
  });
});
