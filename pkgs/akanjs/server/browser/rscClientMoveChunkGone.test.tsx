import "../../test/registerDom";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { TransformStream } from "node:stream/web";
import { act } from "react";
import { PendingNavigation } from "../../client/pendingNavigation";
import { until } from "../../test/until";

const origin = "http://localhost";
const htmlOf = (main: unknown) =>
  `0:["$","html",null,{"children":[["$","head","h",{}],["$","body","b",{"children":["$","main",null,{"children":${JSON.stringify(main)}}]}]]}]\n`;
const chunkOf = (name: string) => `/_akan/client/${name}-a1.js`;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const loads = new Map<string, (error: Error) => void>();
const reloadedAt: string[] = [];
const assigned: string[] = [];
const asked: (() => void)[] = [];
const restorers: (() => void)[] = [];
let status = 404;
let isTyped = true;

beforeAll(async () => {
  Object.assign(process.env, {
    AKAN_PUBLIC_APP_NAME: "test",
    AKAN_PUBLIC_REPO_NAME: "akanjs",
    AKAN_PUBLIC_SERVE_DOMAIN: "akanjs.com",
    AKAN_BUNDLE_COMMAND: "build",
  });
  (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL(`${origin}/writing`);
  Object.assign(globalThis, {
    TransformStream,
    __webpack_get_script_filename__: (chunkId: string) => chunkId,
    __webpack_chunk_load__: (chunkId: string) =>
      new Promise<void>((_resolve, reject) => void loads.set(chunkId, reject)),
    __webpack_require__: Object.assign(() => ({ Host: () => "host" }), { u: () => "" }),
    __RSC_CHUNKS__: [[1, htmlOf("/writing")]],
    __RSC_CLOSED__: true,
    fetch: async (input: string | URL, init?: RequestInit) => {
      if (init?.method === "HEAD") return new Response(null, { status });
      const { pathname } = new URL(new URL(String(input)).searchParams.get("url") ?? "/", origin);
      const chunk = chunkOf(pathname.slice(1));
      const page = pathname.startsWith("/gone")
        ? `1:I${JSON.stringify([chunk, [chunk, chunk], "Host", 1])}\n${htmlOf(["$", "$L1", null, {}])}`
        : htmlOf(pathname);
      return new Response(page, { headers: { "Content-Type": "text/x-component" } });
    },
  });
  document.documentElement.innerHTML = "<head></head><body><main>/writing</main></body>";
  await act(async () => {
    await import("./rscClient");
  });
  const spies = [
    spyOn(window.location, "reload").mockImplementation(() => void reloadedAt.push(window.location.href)),
    spyOn(window.location, "assign").mockImplementation((href) => void assigned.push(String(href))),
    ...[spyOn(globalThis, "reportError"), spyOn(console, "warn"), spyOn(console, "error")].map((spy) =>
      spy.mockImplementation(() => undefined),
    ),
  ];
  restorers.push(...spies.map((spy) => () => spy.mockRestore()));
});

beforeEach(() => {
  sessionStorage.clear();
  window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
  globalThis.__AKAN_ASK_RELOAD__ = (reload) => !!reload && isTyped && !!asked.push(reload);
});
afterEach(() => {
  for (const list of [reloadedAt, assigned, asked]) list.splice(0);
});
afterAll(() => {
  globalThis.__AKAN_ASK_RELOAD__ = undefined;
  Reflect.deleteProperty(process.env, "AKAN_BUNDLE_COMMAND");
  for (const restore of restorers) restore();
});

const shown = () => [document.querySelector("main")?.textContent, window.location.pathname];
const move = async (href: string) => {
  await act(async () => void (await globalThis.__AKAN_RSC_NAVIGATE__?.(href)));
};
const fail = (name: string) => {
  const chunk = chunkOf(name);
  loads.get(chunk)?.(new TypeError(`Failed to fetch dynamically imported module: ${origin}${chunk}`));
};
const lose = async (name: string) =>
  await act(async () => {
    fail(name);
    await sleep(20);
  });

describe("rscClient move to a page whose chunk is gone once its answer is in", () => {
  test("the page before it stays and is asked about, and later moves are drawn", async () => {
    await move("/gone-typed");
    expect(shown()).toEqual(["/writing", "/gone-typed"]);
    await lose("gone-typed");
    expect([shown(), asked.length, reloadedAt]).toEqual([["/writing", "/gone-typed"], 1, []]);
    expect(PendingNavigation.target()).toBeNull();

    asked[0]?.();
    expect(reloadedAt).toEqual([`${origin}/gone-typed`]);
    await move("/elsewhere");
    expect(shown()).toEqual(["/elsewhere", "/elsewhere"]);
  });

  test("with nothing typed its document is loaded at once, over the page before it", async () => {
    isTyped = false;
    await move("/writing");
    await move("/gone-free");
    await lose("gone-free");
    expect([shown(), reloadedAt, assigned]).toEqual([["/writing", "/gone-free"], [`${origin}/gone-free`], []]);
  });

  test("a chunk the server still has fails as it is, and the page is emptied until it loads", async () => {
    status = 200;
    await move("/writing");
    await move("/gone-served");
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
    fail("gone-served");
    await until(() => !!document.querySelector('body > [role="alert"]'));
    expect(asked).toEqual([]);
  });
});
