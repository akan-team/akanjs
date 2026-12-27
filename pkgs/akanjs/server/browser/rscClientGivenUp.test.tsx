import "../../test/registerDom";
import { afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { TransformStream } from "node:stream/web";
import { act } from "react";
import { NavigationGuards } from "../../client/navigationGuards";
import { PendingNavigation } from "../../client/pendingNavigation";
import { RouterHistory } from "../../client/routerHistory";
import { TabHistory } from "../../test/tabHistory.fixture";
import { AKAN_RSC_RESPONSE_STATE_HEADER, encodeAkanRouterState } from "../shared/routeState";
import { encodeAkanRedirectDigest } from "../shared/rscHttp";

const origin = "http://localhost";
const rowsOf = (text: string) => {
  const main = ["$", "main", null, { children: [text, ["$", "$2", text, { fallback: " waits", children: "$L1" }]] }];
  const page = [
    "$",
    "html",
    null,
    {
      children: [
        ["$", "head", "h", {}],
        ["$", "body", "b", { children: main }],
      ],
    },
  ];
  return `2:"$Sreact.suspense"\n0:${JSON.stringify(page)}\n`;
};
const headersOf = (href: string) => ({
  "Content-Type": "text/x-component",
  [AKAN_RSC_RESPONSE_STATE_HEADER]: encodeAkanRouterState({
    version: 1,
    href,
    routeId: href,
    segments: [
      { key: "root", path: "/", kind: "root-layout" },
      { key: `layout ${href}`, path: href, kind: "layout" },
      { key: href, path: href, kind: "page" },
    ],
  }),
});
const pageOf = (href: string) => new Response(`${rowsOf(href)}1:null\n`, { headers: headersOf(href) });
const encoder = new TextEncoder();
/** A page that is drawn first, and says that it redirects once `end` is called. */
const redirectingLater = (href: string, location: string) => {
  const gate = Promise.withResolvers<void>();
  const digest = encodeAkanRedirectDigest({ location, method: "replace", status: 307 });
  const body = () =>
    new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(encoder.encode(rowsOf(href)));
        await gate.promise;
        controller.enqueue(encoder.encode(`1:E${JSON.stringify({ digest })}\n`));
        controller.close();
      },
    });
  return { respond: () => new Response(body(), { headers: headersOf(href) }), end: () => gate.resolve() };
};
const held = (href: string) => {
  const gate = Promise.withResolvers<void>();
  return { respond: () => gate.promise.then(() => pageOf(href)), end: () => gate.resolve() };
};

const served = new Map<string, () => Response | Promise<Response>>();
const asked: string[] = [];
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const at = () => [window.location.pathname, document.querySelector("main")?.textContent];
const until = async (done: () => boolean) => {
  for (let turn = 0; !done(); turn += 1) {
    if (turn === 200) throw new Error(`still not so after ${turn} turns: ${done}, at ${at()}, asked ${asked}`);
    await act(async () => void (await sleep(5)));
  }
};
const untilAt = (path: string, text = path) => until(() => at().join() === `${path},${text}`);
const move = (href: string) => act(async () => await globalThis.__AKAN_RSC_NAVIGATE__?.(href));
/** Presses a link whose page is not answered yet. */
const press = async (href: string) => {
  const count = asked.length;
  act(() => void globalThis.__AKAN_RSC_NAVIGATE__?.(href)?.catch(() => undefined));
  await until(() => asked.length > count);
};
/** Back while a pressed page loads: the browser's, or the app's own button. */
const givenUpBy = {
  "the browser's Back": () => window.history.back(),
  "router.back()": () => PendingNavigation.entry()?.drop?.(),
};
const giveUp = async (by: keyof typeof givenUpBy) => {
  act(() => givenUpBy[by]());
  await until(() => PendingNavigation.entry()?.drop === undefined);
};

beforeAll(async () => {
  Object.assign(process.env, {
    AKAN_PUBLIC_APP_NAME: "test",
    AKAN_PUBLIC_REPO_NAME: "akanjs",
    AKAN_PUBLIC_SERVE_DOMAIN: "akanjs.com",
  });
  new TabHistory(`${origin}/home`);
  Object.assign(globalThis, {
    TransformStream,
    __webpack_chunk_load__: async () => undefined,
    __webpack_require__: Object.assign(() => ({}), { u: () => "" }),
    __RSC_CHUNKS__: [[1, `${rowsOf("/home")}1:null\n`]],
    __RSC_CLOSED__: true,
    fetch: async (input: string | URL, init?: RequestInit) => {
      const { pathname, search } = new URL(new URL(String(input)).searchParams.get("url") ?? "/", origin);
      asked.push(`${pathname}${search}`);
      const answer = Promise.resolve(served.get(pathname)?.() ?? pageOf(pathname));
      const cut = new Promise<never>((_, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
      });
      return await Promise.race([answer, cut]);
    },
  });
  document.documentElement.innerHTML = "<head></head><body><main>/home<!--$--><!--/$--></main></body>";
  await act(async () => void (await import("./rscClient")));
  await until(() => !!globalThis.__AKAN_RSC_NAVIGATE__);
  const owner = {
    asks: () => false,
    routeShown: (href: string) => href,
    landedBack: () => undefined,
    guards: new NavigationGuards(),
  };
  new RouterHistory(owner).ensureState();
  spyOn(console, "warn").mockImplementation(() => undefined);
});
beforeEach(() => {
  asked.splice(0);
  window.dispatchEvent(new Event("pointerdown"));
});
afterEach(() => served.clear());

describe("a page left while its data streams", () => {
  test("sends the visitor on though its redirect comes in the moment they are back on it", async () => {
    const hall = redirectingLater("/hall", "/exit");
    served.set("/hall", hall.respond);
    await move("/lobby");
    await move("/hall");
    await untilAt("/hall", "/hall waits");
    await act(async () => window.history.back());
    await untilAt("/lobby");

    await act(async () => window.history.forward());
    await until(() => window.location.pathname === "/hall");
    expect(at()).toEqual(["/hall", "/lobby"]);
    hall.end();

    await untilAt("/exit");
  });
});

describe.each(["the browser's Back", "router.back()"] as const)("a pressed page given up by %s", (by) => {
  const name = by.replace(/\W/g, "");

  test("leaves the redirect it had cut to the page on screen", async () => {
    const hall = redirectingLater(`/${name}/hall`, `/${name}/exit`);
    const exit = held(`/${name}/exit`);
    served.set(`/${name}/hall`, hall.respond);
    served.set(`/${name}/exit`, exit.respond);
    served.set(`/${name}/slow`, held(`/${name}/slow`).respond);
    await move(`/${name}/lobby`);
    await move(`/${name}/hall`);
    hall.end();
    await until(() => asked.includes(`/${name}/exit`));
    await press(`/${name}/slow`);
    await giveUp(by);
    exit.end();

    await untilAt(`/${name}/exit`);
  });

  test("leaves the refresh it had cut to the page on screen, not to the one under it", async () => {
    served.set(`/${name}/slow`, held(`/${name}/slow`).respond);
    await move(`/${name}/under`);
    await move(`/${name}/shown`);
    served.set(`/${name}/shown`, held(`/${name}/shown`).respond);
    act(() => void globalThis.__AKAN_RSC_REFRESH__?.());
    await press(`/${name}/slow`);
    served.delete(`/${name}/shown`);
    asked.splice(0);
    await giveUp(by);
    await until(() => asked.length > 0 && !document.querySelector("main")?.textContent?.includes("waits"));

    expect(asked).toEqual([`/${name}/shown`]);
    await untilAt(`/${name}/shown`);
  });

  test("leaves the visitor on the way back it had cut", async () => {
    await move(`/${name}/first`);
    await move(`/${name}/second`);
    await move(`/${name}/third`);
    act(() => globalThis.__AKAN_RSC_CLEAR_CACHE__?.());
    served.set(`/${name}/second`, held(`/${name}/second`).respond);
    served.set(`/${name}/slow`, held(`/${name}/slow`).respond);
    await act(async () => window.history.back());
    await until(() => window.location.pathname === `/${name}/second`);
    await press(`/${name}/slow`);
    served.delete(`/${name}/second`);
    await giveUp(by);

    await untilAt(`/${name}/second`);
    await act(async () => window.history.back());
    await untilAt(`/${name}/first`);
  });
});

test("a link with no page, pressed over a Back still loading, leaves the visitor on that way back", async () => {
  await move("/open/first");
  await move("/open/second");
  act(() => globalThis.__AKAN_RSC_CLEAR_CACHE__?.());
  served.set("/open/first", held("/open/first").respond);
  served.set("/open/nowhere", () => new Response("0:null\n", { status: 404, headers: headersOf("/open/nowhere") }));
  await act(async () => window.history.back());
  await until(() => window.location.pathname === "/open/first");
  served.delete("/open/first");
  await press("/open/nowhere");

  await untilAt("/open/first");
});
