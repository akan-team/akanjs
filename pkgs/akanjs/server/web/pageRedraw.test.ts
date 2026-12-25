import "react-dom/server.browser";
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AkanError } from "akanjs/base";
import { DEFAULT_AKAN_I18N } from "akanjs/common";
import { TestFolders } from "../../test/testFolders";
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
  pagesBundlePath: path.join(import.meta.dir, "pageRedraw.fixture.tsx"),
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

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "akan-page-redraw-"));
const workerEnv: Record<string, string> = {
  AKAN_RSC_WORKER_PATH: path.join(import.meta.dir, "../worker/rscWorker.tsx"),
  AKAN_PUBLIC_APP_NAME: "pageredraw",
  AKAN_PUBLIC_REPO_NAME: "akanjs",
  AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
  AKAN_HTML_RESULT_CACHE: "0",
  AKAN_TEST_REDRAW_DIR: dir,
};
const savedEnv = Object.fromEntries(Object.keys(workerEnv).map((key) => [key, process.env[key]]));

const isDrawing = (name: string) => fs.existsSync(path.join(dir, `${name}.drawing`));
const endWorkerOf = (name: string) => fs.writeFileSync(path.join(dir, `${name}.end`), "");
const drawn = (name: string) => (fs.existsSync(path.join(dir, name)) ? fs.statSync(path.join(dir, name)).size : 0);

/** What of the body arrived, whether it ended or was cut. */
const sentOf = async (response: Response, onPart?: (text: string) => void) => {
  const reader = response.body?.getReader();
  const decoder = new TextDecoder();
  let text = "";
  for (;;) {
    const chunk = await reader?.read().catch(() => undefined);
    if (!chunk || chunk.done) return text;
    text += decoder.decode(chunk.value, { stream: true });
    onPart?.(text);
  }
};

describe("a page whose worker ends while it draws", () => {
  let rsc: RscWorker;
  let documents: WebDocumentRoute;
  let navigations: Record<string, (req: Request) => Promise<Response>>;

  const open = async (pathname: string, init?: RequestInit, onPart?: (text: string) => void) => {
    const request = new Request(`http://localhost${pathname}`, init);
    const response = await documents.render(request, new URL(request.url));
    return { status: response.status, text: await sentOf(response, onPart) };
  };
  const navigate = async (pathname: string) => {
    const request = new Request(`http://localhost/__rsc?url=${encodeURIComponent(pathname)}`);
    const response = (await navigations["/__rsc"]?.(request)) as Response;
    return { status: response.status, text: await sentOf(response) };
  };
  const again = (name: string) => fs.rmSync(path.join(dir, name), { force: true });
  const spawned: Bun.Subprocess[] = [];
  const { spawn } = Bun;
  const spawns = spyOn(Bun, "spawn").mockImplementation(((...args: Parameters<typeof spawn>) => {
    const proc = spawn(...args);
    spawned.push(proc);
    return proc;
  }) as typeof spawn);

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

  afterAll(() => {
    rsc.kill();
    spawns.mockRestore();
    TestFolders.removeNow(dir);
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  test("is drawn by the next worker when none of it was sent, for a load and for a navigation", async () => {
    const loaded = await open("/en/unsent");
    expect(loaded.status).toBe(200);
    expect(loaded.text).toContain("whole page");
    expect(drawn("unsent")).toBe(2);
    const moved = await navigate("/en/unsent-move");
    expect(moved.status).toBe(200);
    expect(moved.text).toContain("whole page");
    expect(drawn("unsent-move")).toBe(2);
  });

  //? Stopped, the worker cannot exit, so its exit is heard of only once the page has met the closed channel.
  test.skipIf(process.platform === "win32")(
    "is drawn by the next worker when it is asked for between the end of the channel and the exit",
    async () => {
      const ending = spawned.at(-1);
      ending?.kill("SIGSTOP");
      ending?.disconnect();
      try {
        const loading = open("/en/plain");
        const moving = navigate("/en/plain");
        const answered = Promise.race([loading, moving]);
        while (rsc.status === "ready" && Bun.peek.status(answered) === "pending") await Bun.sleep(1);
        ending?.kill("SIGCONT");
        for (const { status, text } of await Promise.all([loading, moving])) {
          expect(status).toBe(200);
          expect(text).toContain("whole page");
        }
      } finally {
        ending?.kill("SIGCONT");
      }
      expect(spawned.at(-1)).not.toBe(ending);
    },
  );

  test("is drawn again for a load whose shell was not ready", async () => {
    const loaded = await open("/en/shell");
    expect(loaded.status).toBe(200);
    expect(loaded.text).toContain("whole page");
    expect(loaded.text.match(/<main>/g)).toHaveLength(1);
    expect(drawn("shell")).toBe(2);
  });

  test("takes the other pages of that worker with it, which are all drawn again", async () => {
    again("shell");
    const all = await Promise.all(Array.from({ length: 6 }, async () => open("/en/shell")));
    expect(all.map(({ status }) => status)).toEqual([200, 200, 200, 200, 200, 200]);
    expect(drawn("shell")).toBeGreaterThan(6);
  });

  test("is not drawn a third time", async () => {
    expect((await open("/en/always")).status).toBe(500);
    expect(drawn("always")).toBe(2);
  });

  test("is not drawn again once a part of it was sent", async () => {
    const { status, text } = await open("/en/streamed", undefined, (sent) => {
      if (sent.includes("page loading")) endWorkerOf("streamed");
    });
    expect(status).toBe(200);
    expect(text).toContain("page loading");
    expect(drawn("streamed")).toBe(1);
  });

  test("is not drawn again for a caller who has left, or for a request that is not a read", async () => {
    expect((await open("/en/unsent-post", { method: "POST" })).status).toBe(500);
    expect(drawn("unsent-post")).toBe(1);
    const left = new AbortController();
    const leaving = open("/en/left", { signal: left.signal });
    while (!isDrawing("left")) await Bun.sleep(5);
    left.abort();
    expect((await leaving).status).toBe(499);
    const restarts = () => rsc.getMetrics().rscWorkerRestartCount;
    const before = restarts();
    endWorkerOf("left");
    while (restarts() === before) await Bun.sleep(5);
    //? A page drawn again goes to the next worker ahead of one asked for later.
    expect((await open("/en/unsent")).status).toBe(200);
    expect(drawn("left")).toBe(1);
  });
});
