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

const failures: { [pathname: string]: () => Response } = {
  "/breaks": () => new Response("no", { status: 500 }),
  "/refused": () => new Response("no", { status: 403 }),
  "/signed-out": () => new Response("<html></html>", { headers: { "Content-Type": "text/html" } }),
  "/other-build": () => new Response("Conflict", { status: 409 }),
  "/missing": () => new Response("0:null", { status: 404 }),
};
const loads = new Map<string, (error: Error) => void>();
const reloadedAt: string[] = [];
const assigned: string[] = [];
const asked: (() => void)[] = [];
const words: string[] = [];
const probed: string[] = [];
let takenBack = 0;
let rest: Promise<unknown> = Promise.resolve();
const restorers: (() => void)[] = [];
const go = window.history.go.bind(window.history);
const reactEnv = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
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
      if (init?.method === "HEAD") {
        probed.push(String(input));
        return new Response(null, { status });
      }
      const { pathname } = new URL(new URL(String(input)).searchParams.get("url") ?? "/", origin);
      const names = [pathname.slice(1), ...(pathname.startsWith("/gone-both") ? [`${pathname.slice(1)}-too`] : [])];
      const page = pathname.startsWith("/gone")
        ? `1:I${JSON.stringify([chunkOf(names[0]), names.flatMap((name) => [chunkOf(name), chunkOf(name)]), "Host", 1])}\n${htmlOf(["$", "$L1", null, {}])}`
        : htmlOf(pathname);
      const failed = failures[pathname];
      if (failed) return failed();
      const cut = pathname === "/slow" ? 0 : page.indexOf("\n") + 1;
      const body = new ReadableStream<Uint8Array>({
        start: async (controller) => {
          controller.enqueue(new TextEncoder().encode(page.slice(0, cut)));
          await rest;
          controller.enqueue(new TextEncoder().encode(page.slice(cut)));
          controller.close();
        },
      });
      return new Response(body, { headers: { "Content-Type": "text/x-component" } });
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
  isTyped = true;
  globalThis.__AKAN_ASK_RELOAD__ = (reload, _isUnsure, said) => {
    if (!reload) takenBack++;
    if (!reload || !isTyped) return false;
    words.push(said);
    return !!asked.push(reload);
  };
});
afterEach(() => {
  for (const list of [reloadedAt, assigned, asked, words]) list.splice(0);
  takenBack = 0;
});
afterAll(() => {
  globalThis.__AKAN_ASK_RELOAD__ = undefined;
  Reflect.deleteProperty(process.env, "AKAN_BUNDLE_COMMAND");
  for (const restore of restorers) restore();
});

const shown = () => [document.querySelector("main")?.textContent, window.location.pathname];
const move = async (href: string, replace = false) => {
  await act(async () => {
    await globalThis.__AKAN_RSC_NAVIGATE__?.(href, { replace });
    await sleep(20);
  });
};
const fail = (name: string) => {
  const chunk = chunkOf(name);
  loads.get(chunk)?.(new TypeError(`Failed to fetch dynamically imported module: ${origin}${chunk}`));
};
//? A browser goes back in its history a task later, and React draws by itself meanwhile.
const asBrowser = async (run: () => Promise<void>) => {
  const goes = spyOn(window.history, "go").mockImplementation((delta) => void setTimeout(() => go(delta), 40));
  reactEnv.IS_REACT_ACT_ENVIRONMENT = false;
  try {
    await run();
  } finally {
    reactEnv.IS_REACT_ACT_ENVIRONMENT = true;
    goes.mockRestore();
  }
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
    expect([shown(), asked.length, reloadedAt]).toEqual([["/writing", "/writing"], 1, []]);
    expect(PendingNavigation.target()).toBeNull();

    asked[0]?.();
    expect([assigned, reloadedAt]).toEqual([[`${origin}/gone-typed`], []]);
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    await move("/elsewhere");
    expect(shown()).toEqual(["/elsewhere", "/elsewhere"]);
  });

  test("the same link pressed again asks again, and loads the document once nothing is typed", async () => {
    await move("/writing");
    await move("/gone-twice");
    await lose("gone-twice");
    expect([shown(), asked.length]).toEqual([["/writing", "/writing"], 1]);
    await move("/gone-twice");
    expect([shown(), asked.length, assigned]).toEqual([["/writing", "/writing"], 2, []]);
    expect(PendingNavigation.target()).toBeNull();

    isTyped = false;
    await move("/elsewhere");
    await move("/gone-twice");
    expect([shown()[0], asked.length, assigned]).toEqual(["/elsewhere", 2, [`${origin}/gone-twice`]]);
  });

  test("one gone before the page's last row is in leaves the page before it alone as well, however often it is pressed", async () => {
    await move("/writing");
    for (const times of [1, 2]) {
      let arrive = () => {};
      rest = new Promise<void>((resolve) => void (arrive = resolve));
      const moving = move("/gone-early");
      await until(() => loads.has(chunkOf("gone-early")));
      if (times === 1) await lose("gone-early");
      arrive();
      await moving;
      expect([shown(), asked.length, PendingNavigation.target()]).toEqual([["/writing", "/writing"], times, null]);
    }
  });

  test("two files of a page that are gone ask once and leave the page before it alone, together or one after the other", async () => {
    await move("/writing");
    for (const [index, name] of ["gone-both-at-once", "gone-both-in-turn"].entries()) {
      asked.splice(0);
      await move(`/${name}`);
      await asBrowser(async () => {
        fail(name);
        if (index) await until(() => asked.length > 0);
        fail(`${name}-too`);
        await until(() => window.location.pathname === "/writing");
        await sleep(20);
      });
      expect([name, shown(), asked.length]).toEqual([name, ["/writing", "/writing"], 1]);
      await move(`/${name}`);
      expect([name, shown(), asked.length]).toEqual([name, ["/writing", "/writing"], 2]);
    }
  });

  test("a file that is gone after another link was pressed leaves that one alone, and its own link asks later", async () => {
    await move("/writing");
    await move("/gone-left");
    await asBrowser(async () => {
      let arrive = () => {};
      rest = new Promise<void>((resolve) => void (arrive = resolve));
      const moving = globalThis.__AKAN_RSC_NAVIGATE__?.("/slow");
      await until(() => PendingNavigation.target()?.endsWith("/slow") === true);
      fail("gone-left");
      await until(() => probed.some((url) => url.endsWith(chunkOf("gone-left"))));
      await sleep(20);
      arrive();
      await moving;
      await until(() => shown()[0] === "/slow");
    });
    expect(asked.length).toBe(0);
    await move("/gone-left");
    expect([shown(), asked.length]).toEqual([["/slow", "/slow"], 1]);
    await move("/writing");
  });

  test("a move that took the place of its entry gives the address back too", async () => {
    await move("/writing");
    await move("/gone-replacing", true);
    await lose("gone-replacing");
    await until(() => window.location.pathname === "/writing");
    expect([shown(), asked.length, takenBack]).toEqual([["/writing", "/writing"], 1, 0]);
  });

  test("a page brought back after its refresh, whose one reload is spent, still asks about the link", async () => {
    await move("/writing");
    await move("/gone-back");
    await lose("gone-back");
    asked[0]?.();
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    await move("/gone-back");
    expect([shown(), asked.length, PendingNavigation.target()]).toEqual([["/writing", "/writing"], 2, null]);
  });

  test("a chunk whose one reload is spent is asked about where something is typed", async () => {
    sessionStorage.setItem("akan.rsc.chunkReloads", JSON.stringify([chunkOf("gone-spent")]));
    await move("/writing");
    await move("/gone-spent");
    await lose("gone-spent");
    expect([shown(), asked.length, assigned, reloadedAt]).toEqual([["/writing", "/writing"], 1, [], []]);
  });

  test("the question goes once another page is drawn, and stays while the page it was put on does", async () => {
    await move("/writing");
    await move("/gone-asked");
    await lose("gone-asked");
    await until(() => window.location.pathname === "/writing" && PendingNavigation.target() === null);
    expect([shown(), asked.length, takenBack]).toEqual([["/writing", "/writing"], 1, 0]);
    await move("/elsewhere");
    await move("/writing");
    expect(takenBack).toBe(1);
  });

  test("with nothing typed its document is loaded at once, over the page before it", async () => {
    isTyped = false;
    await move("/writing");
    await move("/gone-free");
    await lose("gone-free");
    expect([shown(), reloadedAt, assigned]).toEqual([["/writing", "/gone-free"], [`${origin}/gone-free`], []]);
  });
});

describe("rscClient move to a page that fails, with something typed on the page before it", () => {
  test("says that the page could not be loaded, and of a newer version only where another build answers", async () => {
    for (const [href, said] of [
      ["/breaks", "base.pageLoadFailed"],
      ["/refused", "base.pageLoadFailed"],
      ["/signed-out", "base.pageLoadFailed"],
      ["/other-build", "base.newVersion"],
    ] as const) {
      await move("/writing");
      words.splice(0);
      await move(href);
      expect([href, shown(), words, assigned]).toEqual([href, ["/writing", "/writing"], [said], []]);
    }
  });

  test("says the same of a page that Back leads to and that is no longer there", async () => {
    await move("/writing");
    await act(async () => {
      window.history.pushState(null, "", "/missing");
      window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
      await until(() => words.length > 0);
    });
    expect([document.querySelector("main")?.textContent, words, assigned]).toEqual([
      "/writing",
      ["base.pageLoadFailed"],
      [],
    ]);
  });
});

describe("rscClient move to a page whose chunk is served, and failed all the same", () => {
  test("the page is emptied until it loads", async () => {
    status = 200;
    await move("/writing");
    await move("/gone-served");
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
    fail("gone-served");
    await until(() => !!document.querySelector('body > [role="alert"]'));
    expect(asked).toEqual([]);
  });
});
