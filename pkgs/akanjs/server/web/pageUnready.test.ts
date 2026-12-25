import "react-dom/server.browser";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import path from "node:path";
import { AkanError } from "akanjs/base";
import { DEFAULT_AKAN_I18N } from "akanjs/common";
import { DatabaseUnavailableError } from "akanjs/service";
import { SignalFailure } from "../../signal/SignalFailure";
import { RouteClientCache } from "../artifact";
import { outletClientManifest, outletSsrModuleMap } from "../browser/rscOutletManifest.fixture";
import type { BaseBuildArtifact } from "../buildArtifact";
import { defaultAkanImageConfig } from "../imageConfig";
import { HtmlResultCache } from "./htmlResultCache";
import { RscWorker } from "./rscWorkerHost";
import { WebDocumentRoute } from "./webDocumentRoute";
import { WebRouteContext } from "./webRouteContext";
import { WebRscRoute } from "./webRscRoute";

const artifact: BaseBuildArtifact = {
  rscClientUrl: "/_akan/client/rsc.js",
  vendorMap: { react: "/_akan/client/react.js" },
  pagesBundlePath: path.join(import.meta.dir, "pageUnready.fixture.tsx"),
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

/** The API of the app, as it answers while its database is away. */
const api = Bun.serve({
  port: 0,
  fetch: (req) => {
    const code = new URL(req.url).pathname.slice(1);
    const error =
      code === "databaseUnreachable" || code === "databaseUnanswered"
        ? new DatabaseUnavailableError(code, "connect ECONNREFUSED 10.0.0.7:5432")
        : new Error("row 42 had no price");
    return SignalFailure.response(error);
  },
});

const workerEnv: Record<string, string> = {
  AKAN_RSC_WORKER_PATH: path.join(import.meta.dir, "../worker/rscWorker.tsx"),
  AKAN_PUBLIC_APP_NAME: "pageunready",
  AKAN_PUBLIC_REPO_NAME: "akanjs",
  AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
  AKAN_HTML_RESULT_CACHE: "0",
  AKAN_TEST_UNREADY_API: api.url.origin,
};
const savedEnv = Object.fromEntries(Object.keys(workerEnv).map((key) => [key, process.env[key]]));

describe("a page whose data is away for now", () => {
  let rsc: RscWorker;
  let documents: WebDocumentRoute;
  let navigations: Record<string, (req: Request) => Promise<Response>>;

  const answerOf = async (response: Response) => ({
    status: response.status,
    wait: response.headers.get("Retry-After"),
    cache: response.headers.get("Cache-Control"),
    text: await response.text(),
  });
  const open = async (pathname: string, init?: RequestInit) => {
    const request = new Request(`http://localhost${pathname}`, init);
    return await answerOf(await documents.render(request, new URL(request.url)));
  };
  const navigate = async (pathname: string) => {
    const request = new Request(`http://localhost/__rsc?url=${encodeURIComponent(pathname)}`);
    return await answerOf((await navigations["/__rsc"]?.(request)) as Response);
  };

  beforeAll(async () => {
    Object.assign(process.env, workerEnv);
    rsc = new RscWorker(artifact);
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
    documents = new WebDocumentRoute(context, { rsc, importMapKey: "k1", htmlCache });
    navigations = new WebRscRoute(context, { rsc, importMapKey: "k1" }).routes() as typeof navigations;
  });

  afterAll(async () => {
    rsc.kill();
    await api.stop(true);
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  test("answers the 503 and the wait its call was answered with, for a load and for a navigation", async () => {
    const loaded = await open("/en/unreachable");
    expect(loaded).toMatchObject({ status: 503, wait: "1", cache: "no-store" });
    expect(loaded.text).toContain("503 - Temporarily unavailable");
    expect(loaded.text).not.toContain("ECONNREFUSED");
    expect((await open("/ko/unreachable")).text).toContain("잠시 이용할 수 없습니다");
    expect(await open("/en/unreachable", { method: "HEAD" })).toMatchObject({ status: 503, wait: "1", text: "" });
    expect(await navigate("/en/unreachable")).toEqual({
      status: 503,
      wait: "1",
      cache: "no-store",
      text: "Service Unavailable",
    });
  });

  test("shows its own .error() view under the same status", async () => {
    const loaded = await open("/en/own");
    expect(loaded).toMatchObject({ status: 503, wait: "1", cache: "no-store" });
    expect(loaded.text).toContain("own error view");
    expect(await navigate("/en/own")).toMatchObject({ status: 503, wait: "1", text: "Service Unavailable" });
  });

  test("names no wait where its call was given none", async () => {
    expect(await open("/en/unanswered")).toMatchObject({ status: 503, wait: null });
    expect(await navigate("/en/unanswered")).toMatchObject({ status: 503, wait: null });
  });

  test("is still a 500 for a fault of the app, and a 200 once a part of it was sent or it caught the error", async () => {
    const broken = await open("/en/broken");
    expect(broken).toMatchObject({ status: 500, wait: null });
    expect(broken.text).toContain("500 - Server error");
    expect(await navigate("/en/broken")).toMatchObject({ status: 500, wait: null, text: "Internal Server Error" });

    const streamed = await open("/en/streamed");
    expect(streamed).toMatchObject({ status: 200, wait: null });
    expect(streamed.text).toContain("page loading");

    const caught = await open("/en/caught");
    expect(caught).toMatchObject({ status: 200, wait: null });
    expect(caught.text).toContain("without the list");
  });
});
