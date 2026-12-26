import "../../test/registerDom";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import path from "node:path";
import { TransformStream } from "node:stream/web";
import { DEFAULT_AKAN_I18N } from "akanjs/common";
import { act, type ReactNode, useEffect } from "react";
import { AkanError } from "../../base/akanError";
import { StaleReads } from "../../fetch/staleReads";
import { RouteLevelBoundary } from "../../webkit/RouteLevelBoundary";
import { RouteClientCache } from "../artifact";
import type { BaseBuildArtifact } from "../buildArtifact";
import { defaultAkanImageConfig } from "../imageConfig";
import {
  AKAN_RSC_CURRENT_ROUTE_HEADER,
  AKAN_RSC_CURRENT_STATE_HEADER,
  AKAN_RSC_PATCH_START_INDEX_HEADER,
  AKAN_RSC_RESPONSE_STATE_HEADER,
  decodeAkanRouterState,
} from "../shared/routeState";
import { RscWorker } from "../web/rscWorkerHost";
import { WebRouteContext } from "../web/webRouteContext";
import { WebRscRoute } from "../web/webRscRoute";
import { outletClientManifest } from "./rscOutletManifest.fixture";
import * as outletModule from "./rscSegmentOutlet";

const origin = "http://localhost";
const clientId = "kept-page/client";
const mounts: string[] = [];
interface MountedProps {
  name: string;
  shows?: string;
  draw?: number;
  children?: ReactNode;
}
const Mounted = ({ name, shows, draw, children }: MountedProps) => {
  useEffect(() => void mounts.push(name), [name]);
  return (
    <div data-name={name} data-shows={shows} data-draw={draw}>
      {children}
    </div>
  );
};
const modules: Record<string, object> = {
  [clientId]: { Mounted, RouteLevelBoundary },
  [Object.values(outletClientManifest)[0]?.id ?? ""]: outletModule,
};

const artifact: BaseBuildArtifact = {
  rscClientUrl: "/_akan/client/rsc.js",
  vendorMap: {},
  pagesBundlePath: path.join(import.meta.dir, "rscClientKeptPage.fixture.tsx"),
  pagesBundleBuildId: 1,
  rscRuntimeClientManifest: {
    ...outletClientManifest,
    [`${clientId}#Mounted`]: { id: clientId, chunks: [], name: "Mounted" },
    [`${clientId}#RouteLevelBoundary`]: { id: clientId, chunks: [], name: "RouteLevelBoundary" },
  },
  rscRuntimeSsrManifest: { moduleLoading: null, moduleMap: {} },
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
  AKAN_PUBLIC_APP_NAME: "keptpage",
  AKAN_PUBLIC_REPO_NAME: "akanjs",
  AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
};
const savedEnv = Object.fromEntries(Object.keys(workerEnv).map((key) => [key, process.env[key]]));

let rsc: RscWorker;
let ask: (req: Request) => Promise<Response>;
const answers: { href: string; from: string | null; under?: string; drawn: "patch" | "whole" }[] = [];
const answerOf = async (href: string, headers?: HeadersInit) => {
  const request = new Request(`${origin}/__rsc?url=${encodeURIComponent(href)}`, { headers });
  const response = await ask(request);
  answers.push({
    href,
    from: request.headers.get(AKAN_RSC_CURRENT_ROUTE_HEADER),
    under: decodeAkanRouterState(request.headers.get(AKAN_RSC_CURRENT_STATE_HEADER))?.href,
    drawn: response.headers.has(AKAN_RSC_PATCH_START_INDEX_HEADER) ? "patch" : "whole",
  });
  return response;
};
const showsOf = (name: string) => document.querySelector(`[data-name="${name}"]`)?.getAttribute("data-shows");
const workDraw = () => Number(document.querySelector(`[data-name="work"]`)?.getAttribute("data-draw"));
const until = async (isDone: () => boolean, what: string) => {
  const deadline = Date.now() + 15_000;
  while (!isDone()) {
    if (Date.now() > deadline) throw new Error(`${what} never came: ${document.body.innerHTML}`);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
  }
};
const go = async (href: string, { lines, work }: { lines: string; work: string }) => {
  await act(async () => {
    await globalThis.__AKAN_RSC_NAVIGATE__?.(href);
  });
  await until(() => showsOf("lines") === `lines of ${lines}` && showsOf("work") === work, href);
  return answers.at(-1)?.drawn;
};
const firstHtml = [
  `<!--$--><div data-name="root">`,
  `<!--$--><div data-name="work" data-shows="shut" data-draw="1">`,
  `<!--$--><div data-name="room" data-shows="a -"><div data-name="lines" data-shows="lines of a -"></div></div><!--/$-->`,
  `</div><!--/$-->`,
  `</div><!--/$-->`,
].join("");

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
  ask = (new WebRscRoute(context, { rsc, importMapKey: "k1" }).routes() as Record<string, typeof ask>)[
    "/__rsc"
  ] as typeof ask;
  const first = await answerOf("/en/room/a");
  (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL(`${origin}/en/room/a`);
  Object.assign(globalThis, {
    TransformStream,
    __webpack_require__: Object.assign((id: string) => modules[id] ?? {}, { u: () => "" }),
    __webpack_chunk_load__: async () => undefined,
    __AKAN_RSC_INITIAL_STATE__: first.headers.get(AKAN_RSC_RESPONSE_STATE_HEADER),
    __RSC_CHUNKS__: [[1, await first.text()]],
    __RSC_CLOSED__: true,
    fetch: async (input: string | URL, init?: RequestInit) =>
      await answerOf(new URL(String(input), origin).searchParams.get("url") ?? "/", init?.headers),
  });
  document.documentElement.setAttribute("lang", "en");
  document.documentElement.innerHTML = `<head></head><body>${firstHtml}</body>`;
  await act(async () => {
    await import("./rscClient");
  });
  await until(() => ["root", "work", "room", "lines"].every((name) => mounts.includes(name)), "the first page");
}, 30_000);

afterAll(() => {
  rsc.kill();
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("a page drawn alone and the same page drawn whole", () => {
  test("are one place: going between them mounts nothing anew", async () => {
    mounts.length = 0;
    expect(await go("/en/room/a?file=1", { lines: "a 1", work: "shut" })).toBe("patch");
    expect(mounts).toEqual([]);
    expect(await go("/en/room/a?file=1&window=w", { lines: "a 1", work: "w" })).toBe("whole");
    expect(mounts).toEqual([]);
    expect(await go("/en/room/a?file=2&window=w", { lines: "a 2", work: "w" })).toBe("patch");
    expect(mounts).toEqual([]);
    expect(await go("/en/room/a?file=2", { lines: "a 2", work: "shut" })).toBe("whole");
    expect(mounts).toEqual([]);
  }, 30_000);

  test("are one place whatever the first word of the address: the layouts they share are kept", async () => {
    mounts.length = 0;
    const draw = workDraw();
    expect(await go("/en/hall", { lines: "the hall", work: "shut" })).toBe("patch");
    expect(await go("/en/room/b", { lines: "b -", work: "shut" })).toBe("patch");
    expect(mounts.filter((name) => name === "work" || name === "root")).toEqual([]);
    expect(workDraw()).toBe(draw);
  }, 30_000);
});

describe("a page shown from memory", () => {
  test("is read again alone, for the layouts drawn last, and goes under those", async () => {
    await go("/en/room/c?window=w", { lines: "c -", work: "w" });
    await go("/en/room/c", { lines: "c -", work: "shut" });
    await go("/en/room/c?window=w", { lines: "c -", work: "w" });
    await go("/en/room/d?window=w", { lines: "d -", work: "w" });
    expect(await go("/en/room/d", { lines: "d -", work: "shut" })).toBe("whole");
    const newest = workDraw();
    StaleReads.mark();
    mounts.length = 0;
    answers.length = 0;

    await go("/en/room/c", { lines: "c -", work: "shut" });
    await until(() => answers.length === 1 && workDraw() === newest, "the page asked for behind it");

    expect(answers).toEqual([
      { href: `${origin}/en/room/c`, from: null, under: `${origin}/en/room/d`, drawn: "patch" },
    ]);
    expect(mounts).toEqual(["lines", "room"]);

    await go("/en/room/d", { lines: "d -", work: "shut" });
    await until(() => answers.length === 2, "the other page asked for behind it");
    await go("/en/room/c", { lines: "c -", work: "shut" });
    expect(answers.map(({ drawn }) => drawn)).toEqual(["patch", "patch"]);
    expect(workDraw()).toBe(newest);
  }, 30_000);
});
