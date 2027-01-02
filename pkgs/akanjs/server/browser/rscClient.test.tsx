import "../../test/registerDom";
import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { TransformStream } from "node:stream/web";
import { act } from "react";
import { DictionaryAsset } from "../../client/dictionaryAsset";
import { lateTextsGlobal } from "../../client/dictionaryTextGroup";
import { NavigationGuards } from "../../client/navigationGuards";
import { PendingNavigation } from "../../client/pendingNavigation";
import { RedirectCircle } from "../../client/redirectCircle";
import { router } from "../../client/router";
import { RouterHistory } from "../../client/routerHistory";
import { navigateRsc } from "../../client/rscNavigation";
import { readRscShallowQuery } from "../../client/rscShallowQuery";
import { Translator } from "../../client/translator";
import { TranslatorState } from "../../client/translatorState";
import { VisitorMove } from "../../client/visitorMove";
import { StaleReads } from "../../fetch/staleReads";
import {
  AKAN_RSC_CURRENT_ROUTE_HEADER,
  AKAN_RSC_CURRENT_STATE_HEADER,
  AKAN_RSC_DICTIONARY_HEADER,
  AKAN_RSC_NOT_FOUND_HEADER,
  AKAN_RSC_PATCH_HEAD_SAFE_HEADER,
  AKAN_RSC_PATCH_HEAD_SNAPSHOT_HEADER,
  AKAN_RSC_PATCH_SEGMENT_PATH_HEADER,
  AKAN_RSC_PATCH_START_INDEX_HEADER,
  AKAN_RSC_PATCH_START_SEGMENT_HEADER,
  AKAN_RSC_PREFETCH_HEADER,
  AKAN_RSC_RESPONSE_STATE_HEADER,
  type AkanRouterStateV1,
  decodeAkanRouterState,
  encodeAkanHeadSnapshot,
  encodeAkanRouterState,
  encodeAkanRscPatchSegmentPath,
} from "../shared/routeState";
import * as outletModule from "./rscSegmentOutlet";

const origin = "http://localhost";
const OUTLET_MODULE_ID = "akan-outlet";
//? A Flight row for the whole document, so the root that hydrates `document` gets a tree it can own.
const rowOf = (text: string) =>
  `0:["$","html",null,{"children":[["$","head","h",{}],["$","body","b",{"children":["$","main",null,{"children":${JSON.stringify(text)}}]}]]}]\n`;
const responseOf = (text: string) => new Response(rowOf(text), { headers: { "Content-Type": "text/x-component" } });
const shown = () => document.querySelector("main")?.textContent;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const waitFor = async (done: () => boolean) => {
  for (let turn = 0; !done(); turn += 1) {
    if (turn === 100) throw new Error(`still not so after ${turn} turns: ${done}`);
    await act(async () => {
      await sleep(5);
    });
  }
};
type NavigateOptions = NonNullable<Parameters<NonNullable<typeof globalThis.__AKAN_RSC_NAVIGATE__>>[1]>;
const navigate = async (href: string, options?: NavigateOptions) => {
  await act(async () => {
    await globalThis.__AKAN_RSC_NAVIGATE__?.(href, options);
  });
};
const refresh = async () => {
  await act(async () => {
    await globalThis.__AKAN_RSC_REFRESH__?.();
  });
};
const later = async (ms: number, run: () => Promise<void>) => {
  const now = Date.now();
  const clock = spyOn(Date, "now").mockImplementation(() => now + ms);
  try {
    await run();
  } finally {
    clock.mockRestore();
  }
};
const back = async (expected: string) => {
  await act(async () => window.history.back());
  await waitFor(() => shown() === expected);
};
const served = new Map<string, (headers: Headers) => Response | Promise<Response>>();
const fetched: { pathname: string; sentRouterState: boolean; prefetch: boolean; signal?: AbortSignal }[] = [];
const fetchCountOf = (pathname: string) => fetched.filter((request) => request.pathname === pathname).length;
const signalOf = (pathname: string) => fetched.findLast((request) => request.pathname === pathname)?.signal;
const sentRouterStateFor = (pathname: string) =>
  fetched.findLast((request) => request.pathname === pathname)?.sentRouterState;
const routedResponseOf = (text: string) =>
  new Response(rowOf(text), {
    headers: {
      "Content-Type": "text/x-component",
      [AKAN_RSC_RESPONSE_STATE_HEADER]: encodeAkanRouterState({
        version: 1,
        href: text,
        routeId: text,
        segments: [
          { key: "root", path: "/", kind: "root-layout" },
          { key: text, path: text, kind: "page" },
        ],
      }),
    },
  });
const preStreamRedirectTo = (location: string) => () =>
  new Response(JSON.stringify({ type: "redirect", location, method: "replace", status: 307 }), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "X-Akan-Redirect": location,
      "X-Akan-Redirect-Method": "replace",
      "X-Akan-Redirect-Status": "307",
    },
  });
const lateRedirectTo = (location: string) => () => {
  const encoder = new TextEncoder();
  const digest = `AKAN_REDIRECT;replace;307;${encodeURIComponent(location)}`;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(encoder.encode(rowOf("$L1")));
      await sleep(20);
      controller.enqueue(encoder.encode(`1:E${JSON.stringify({ digest, message: `Redirect to ${location}` })}\n`));
      controller.close();
    },
  });
  return new Response(stream, { headers: { "Content-Type": "text/x-component" } });
};
const heldRedirectTo = (location: string) => {
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const serve = () => {
    const encoder = new TextEncoder();
    const digest = `AKAN_REDIRECT;replace;307;${encodeURIComponent(location)}`;
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(encoder.encode(rowOf("$L1")));
        await held;
        controller.enqueue(encoder.encode(`1:E${JSON.stringify({ digest, message: `Redirect to ${location}` })}\n`));
        controller.close();
      },
    });
    return new Response(stream, { headers: { "Content-Type": "text/x-component" } });
  };
  return { serve, release: () => release() };
};
const redirectInFirstChunkTo = (location: string) => () => {
  const digest = `AKAN_REDIRECT;replace;307;${encodeURIComponent(location)}`;
  const rows = `${rowOf("$L1")}1:E${JSON.stringify({ digest, message: `Redirect to ${location}` })}\n`;
  return new Response(rows, { headers: { "Content-Type": "text/x-component" } });
};
const notFoundViewOf = (text: string) => () =>
  new Response(rowOf(text), {
    status: 404,
    headers: { "Content-Type": "text/x-component", [AKAN_RSC_NOT_FOUND_HEADER]: "view" },
  });
const bareNotFound = () => new Response("0:null\n", { status: 404, headers: { "Content-Type": "text/x-component" } });
const writeCookie = (entry: string) => {
  // eslint-disable-next-line unicorn/no-document-cookie -- setAuth signs a page in through the jar, the one `/__rsc` carries.
  document.cookie = entry;
};
const signIn = (account: string) => writeCookie(`jwt:test=${account}; path=/`);
const signOut = () => writeCookie("jwt:test=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/");

beforeAll(async () => {
  process.env.AKAN_PUBLIC_APP_NAME = "test";
  process.env.AKAN_PUBLIC_REPO_NAME = "akanjs";
  process.env.AKAN_PUBLIC_SERVE_DOMAIN = "akanjs.com";
  (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL(`${origin}/list`);
  Object.assign(globalThis, {
    //? happy-dom swaps in a TransformStream of its own, which the runtime's ReadableStream refuses to pipe through.
    TransformStream,
    __webpack_require__: Object.assign((id: string) => (id === OUTLET_MODULE_ID ? outletModule : {}), { u: () => "" }),
    __webpack_chunk_load__: async () => undefined,
    __RSC_CHUNKS__: [[1, rowOf("/list")]],
    __RSC_CLOSED__: true,
    fetch: async (input: string | URL, init?: RequestInit) => {
      const target = new URL(new URL(String(input)).searchParams.get("url") ?? "/", origin);
      const headers = new Headers(init?.headers);
      const sentRouterState = headers.has(AKAN_RSC_CURRENT_ROUTE_HEADER);
      const prefetch = headers.get(AKAN_RSC_PREFETCH_HEADER) === "1";
      const signal = init?.signal ?? undefined;
      fetched.push({ pathname: target.pathname, sentRouterState, prefetch, signal });
      const response = served.get(target.pathname)?.(headers) ?? responseOf(`${target.pathname}${target.search}`);
      if (!signal) return response;
      signal.throwIfAborted();
      return new Promise<Response>((resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        void Promise.resolve(response).then(resolve, reject);
      });
    },
  });
  document.documentElement.innerHTML = "<head></head><body><main>/list</main></body>";
  await act(async () => {
    await import("./rscClient");
  });
  await waitFor(() => !!globalThis.__AKAN_RSC_NAVIGATE__);
  const guards = new NavigationGuards();
  new RouterHistory({
    guards,
    asks: () => false,
    routeShown: (href) => href,
    landedBack: () => undefined,
  }).ensureState();
});

//? The visitor's own press, which ends any round of redirects counted so far.
beforeEach(() => void window.dispatchEvent(new Event("pointerdown")));

describe("rscClient history", () => {
  test("a shallow entry whose render a same-path push replaced shows that render again when history returns to it", async () => {
    await navigate("/list?peek=a", { shallow: true });
    expect(shown()).toBe("/list");
    await navigate("/list?page=2");
    expect(shown()).toBe("/list?page=2");

    await back("/list");

    expect(window.location.search).toBe("?peek=a");
    expect(shown()).toBe("/list");
    expect(readRscShallowQuery()).toEqual({ peek: "a" });
  });

  test("a page whose query changed in place is shown again by Back from the page over it, without asking", async () => {
    await navigate("/kiosk");
    await navigate("/kiosk?pane=files", { shallow: true });
    await navigate("/kiosk-window");
    expect(shown()).toBe("/kiosk-window");

    await back("/kiosk");

    expect(shown()).toBe("/kiosk");
    expect(window.location.search).toBe("?pane=files");
    expect(readRscShallowQuery()).toEqual({ pane: "files" });
    expect(fetchCountOf("/kiosk")).toBe(1);
  });

  test("a refresh on a shallow entry renders for its href, so the entry before it renders again on back", async () => {
    await navigate("/feed");
    await navigate("/feed?peek=b", { shallow: true });
    expect(shown()).toBe("/feed");
    await refresh();
    expect(shown()).toBe("/feed?peek=b");

    await back("/feed");

    expect(window.location.search).toBe("");
    expect(shown()).toBe("/feed");
  });
});

describe("rscClient overtaken navigation", () => {
  const heldUntilReleased = (text: string) => {
    const held = { release: () => {} };
    const respond = () =>
      new Promise<Response>((resolve) => {
        held.release = () => resolve(responseOf(text));
      });
    return { held, respond };
  };

  test("a move forward that keeps the page drops the move back still loading", async () => {
    await navigate("/thread/1");
    await navigate("/thread/2");
    await refresh();
    const { held, respond } = heldUntilReleased("/thread/1");
    served.set("/thread/1", respond);
    await act(async () => window.history.back());
    await act(async () => {
      await sleep(10);
    });
    await act(async () => window.history.forward());
    await act(async () => {
      await sleep(10);
    });

    await act(async () => {
      held.release();
      await sleep(30);
    });

    expect(window.location.pathname).toBe("/thread/2");
    expect(shown()).toBe("/thread/2");
  });

  test("Back before a pushed page has come drops the push and leaves the page it was pressed on where it stands", async () => {
    await navigate("/quay/1");
    await navigate("/quay/2");
    const entries = window.history.length;
    const { held, respond } = heldUntilReleased("/quay/3");
    served.set("/quay/3", respond);
    await act(async () => {
      void globalThis.__AKAN_RSC_NAVIGATE__?.("/quay/3");
      await sleep(10);
    });
    const fetchedBefore = fetched.length;

    await act(async () => {
      window.history.back();
      await sleep(30);
    });
    expect(window.location.pathname).toBe("/quay/2");
    expect(PendingNavigation.target()).toBeNull();
    await act(async () => {
      held.release();
      await sleep(30);
    });
    expect(signalOf("/quay/3")?.aborted).toBe(true);

    expect([window.location.pathname, shown()]).toEqual(["/quay/2", "/quay/2"]);
    expect(window.history.length).toBe(entries);
    expect(fetched).toHaveLength(fetchedBefore);
    await back("/quay/1");
    expect(window.location.pathname).toBe("/quay/1");
  });

  test("Back while a replace or another Back loads still goes back", async () => {
    await navigate("/lane/1");
    await navigate("/lane/2");
    await navigate("/lane/3");
    const { held, respond } = heldUntilReleased("/lane/other");
    served.set("/lane/other", respond);
    await act(async () => {
      void globalThis.__AKAN_RSC_NAVIGATE__?.("/lane/other", { replace: true });
      await sleep(10);
    });

    await back("/lane/2");
    held.release();
    expect([window.location.pathname, shown()]).toEqual(["/lane/2", "/lane/2"]);
  });

  test("a navigation overtaken before its page commits has its request cut once its headers are in", async () => {
    await navigate("/street");
    const { held, respond } = heldUntilReleased("/street/slow");
    served.set("/street/slow", respond);
    let pending: Promise<void> | undefined;
    await act(async () => {
      pending = globalThis.__AKAN_RSC_NAVIGATE__?.("/street/slow");
      await sleep(10);
    });
    await navigate("/street/fast");

    expect(signalOf("/street/slow")?.aborted).toBe(false);
    await act(async () => {
      held.release();
      await pending;
    });
    expect(signalOf("/street/slow")?.aborted).toBe(true);
    expect(window.location.pathname).toBe("/street/fast");
    expect(shown()).toBe("/street/fast");
  });

  test("a refresh asked for while a navigation loads leaves it alone and then renders the page it led to", async () => {
    await navigate("/desk");
    const { held, respond } = heldUntilReleased("/desk/next");
    served.set("/desk/next", respond);
    let settled: Promise<unknown> | undefined;
    await act(async () => {
      const pending = globalThis.__AKAN_RSC_NAVIGATE__?.("/desk/next");
      await sleep(10);
      settled = Promise.all([pending, globalThis.__AKAN_RSC_REFRESH__?.(), globalThis.__AKAN_RSC_REFRESH__?.()]);
      await sleep(10);
    });
    expect(signalOf("/desk/next")?.aborted).toBe(false);

    served.set("/desk/next", () => responseOf("/desk/next again"));
    await act(async () => {
      held.release();
      await settled;
    });
    expect(window.location.pathname).toBe("/desk/next");
    expect(shown()).toBe("/desk/next again");
    expect(fetchCountOf("/desk/next")).toBe(2);
    expect(fetchCountOf("/desk")).toBe(1);
  });

  test("a refresh a navigation holds back runs for the page kept once a shallow change ends that navigation", async () => {
    await navigate("/bench");
    const { held, respond } = heldUntilReleased("/bench/next");
    served.set("/bench/next", respond);
    let settled: Promise<unknown> | undefined;
    await act(async () => {
      const pending = globalThis.__AKAN_RSC_NAVIGATE__?.("/bench/next");
      await sleep(10);
      settled = Promise.all([pending, globalThis.__AKAN_RSC_REFRESH__?.()]);
    });
    served.set("/bench", () => responseOf("/bench again"));
    await navigate("/bench?tab=2", { shallow: true });
    await waitFor(() => shown() === "/bench again");
    await act(async () => {
      held.release();
      await settled;
    });

    expect(shown()).toBe("/bench again");
    expect(window.location.pathname).toBe("/bench");
    expect(fetchCountOf("/bench")).toBe(2);
  });

  test("a committed page still streaming is not cut by the navigation after it", async () => {
    const encoder = new TextEncoder();
    const rest = { send: () => {} };
    served.set(
      "/live",
      () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(encoder.encode(rowOf("$L1")));
              rest.send = () => {
                controller.enqueue(encoder.encode('1:"late"\n'));
                controller.close();
              };
            },
          }),
          { headers: { "Content-Type": "text/x-component" } },
        ),
    );
    await navigate("/live");
    const { held, respond } = heldUntilReleased("/live/next");
    served.set("/live/next", respond);
    let pending: Promise<void> | undefined;
    await act(async () => {
      pending = globalThis.__AKAN_RSC_NAVIGATE__?.("/live/next");
      await sleep(10);
    });

    expect(signalOf("/live")?.aborted).toBe(false);
    await act(async () => {
      rest.send();
      held.release();
      await pending;
    });
    expect(shown()).toBe("/live/next");
  });

  test("a shallow push made while a navigation is loading is not overtaken by it", async () => {
    await navigate("/catalog");
    const { held, respond } = heldUntilReleased("/catalog/next");
    served.set("/catalog/next", respond);
    let pending: Promise<void> | undefined;
    await act(async () => {
      pending = globalThis.__AKAN_RSC_NAVIGATE__?.("/catalog/next");
      await sleep(10);
    });
    await navigate("/catalog?peek=1", { shallow: true });

    await act(async () => {
      held.release();
      await pending;
    });
    expect(signalOf("/catalog/next")?.aborted).toBe(true);

    expect(`${window.location.pathname}${window.location.search}`).toBe("/catalog?peek=1");
    expect(shown()).toBe("/catalog");
  });

  test("a shallow replace writes the address of the page on screen and lets the page pressed before it open over it", async () => {
    await navigate("/porch?from=push");
    const { held, respond } = heldUntilReleased("/porch/next");
    served.set("/porch/next", respond);
    let pending: Promise<void> | undefined;
    await act(async () => {
      pending = globalThis.__AKAN_RSC_NAVIGATE__?.("/porch/next");
      await sleep(10);
    });
    const entries = window.history.length;
    await navigate("/porch", { shallow: true, replace: true });
    expect(`${window.location.pathname}${window.location.search}`).toBe("/porch");
    expect(PendingNavigation.target()).toBe(`${origin}/porch/next`);

    await act(async () => {
      held.release();
      await pending;
    });
    await waitFor(() => shown() === "/porch/next");
    expect(window.location.pathname).toBe("/porch/next");
    expect(window.history.length).toBe(entries + 1);
    await act(async () => {
      window.history.back();
      await sleep(30);
    });
    expect(`${window.location.pathname}${window.location.search}`).toBe("/porch");
  });

  test("a shallow replace the visitor pressed after a page calls that page off, on the address on screen as well", async () => {
    await navigate("/panel");
    await navigate("/panel/one");
    const entries = window.history.length;
    const { held, respond } = heldUntilReleased("/panel/two");
    served.set("/panel/two", respond);
    const turnTo = (href: string) =>
      act(async () => {
        void VisitorMove.make(() => navigateRsc(href, { shallow: true, replace: true }));
        await sleep(10);
      });
    for (const back of ["/panel/one", "/panel/one?tab=2"]) {
      await turnTo("/panel/two");
      expect(PendingNavigation.target()).toBe(`${origin}/panel/two`);
      await turnTo(back);
      expect(PendingNavigation.target()).toBeNull();
      await act(async () => {
        held.release();
        await sleep(30);
      });
      expect([shown(), `${window.location.pathname}${window.location.search}`]).toEqual(["/panel/one", back]);
    }
    expect(window.history.length).toBe(entries);
    served.delete("/panel/two");
  });

  test("a shallow replace made in the very press that asked for a page lets that page open", async () => {
    await navigate("/sheet?view=1");
    const { held, respond } = heldUntilReleased("/sheet/next");
    served.set("/sheet/next", respond);
    await act(async () => {
      VisitorMove.make(() => {
        void navigateRsc("/sheet/next");
        void navigateRsc("/sheet", { shallow: true, replace: true });
      });
      await sleep(10);
    });
    expect(PendingNavigation.target()).toBe(`${origin}/sheet/next`);
    await act(async () => held.release());
    await waitFor(() => shown() === "/sheet/next");
    expect(window.location.pathname).toBe("/sheet/next");
  });

  test("a shallow replace made while a Back loads ends that Back, which has moved the address already", async () => {
    await navigate("/hall");
    await navigate("/hall/next");
    await refresh();
    const { held, respond } = heldUntilReleased("/hall");
    served.set("/hall", respond);
    await act(async () => {
      window.history.back();
      await sleep(30);
    });
    expect(PendingNavigation.target()).toBe(`${origin}/hall`);
    await navigate("/hall/next?tab=2", { shallow: true, replace: true });
    expect(PendingNavigation.target()).toBeNull();
    await act(async () => {
      held.release();
      await sleep(30);
    });
    served.delete("/hall");
    expect(shown()).toBe("/hall/next");
  });

  const replacedWhileLoading = async (pushed: string, replacement: string) => {
    const { held, respond } = heldUntilReleased(pushed);
    served.set(new URL(pushed, origin).pathname, respond);
    let pending: Promise<void> | undefined;
    await act(async () => {
      pending = globalThis.__AKAN_RSC_NAVIGATE__?.(pushed);
      await sleep(10);
    });
    served.delete(new URL(pushed, origin).pathname);
    await navigate(replacement, { replace: true });
    await act(async () => {
      held.release();
      await pending;
    });
  };

  test("a replace over a push still loading takes that push's entry, not the page's it was made from", async () => {
    await navigate("/folder");
    await navigate("/folder/list");
    await replacedWhileLoading("/folder/one", "/folder/two");
    expect(window.location.pathname).toBe("/folder/two");
    await back("/folder/list");
    expect(window.location.pathname).toBe("/folder/list");

    await replacedWhileLoading("/folder/list?open=1", "/folder/list?open=2");
    expect(window.location.search).toBe("?open=2");
    await navigate("/folder/three", { replace: true });
    await act(async () => window.history.back());
    await waitFor(() => window.location.pathname === "/folder/list" && !window.location.search);
    expect(shown()).toBe("/folder/list");
  });

  test("a replace that rewrites the address of the page on screen stacks nothing over it", async () => {
    await navigate("/cabinet");
    await navigate("/cabinet/list");
    await replacedWhileLoading("/cabinet/one", "/cabinet/list?sort=name");
    await replacedWhileLoading("/cabinet/list?open=1", "/cabinet/list?sort=name");
    expect(`${window.location.pathname}${window.location.search}`).toBe("/cabinet/list?sort=name");
    await back("/cabinet");
    expect(window.location.pathname).toBe("/cabinet");
  });
});

describe("rscClient scroll restoration", () => {
  test("a move back restores the offset its entry was left at, and a push starts at the top", async () => {
    await navigate("/blog");
    window.scrollTo(0, 600);
    await navigate("/blog/post");
    expect(window.scrollY).toBe(0);
    window.scrollTo(0, 3000);

    await back("/blog");

    expect(window.scrollY).toBe(600);
    expect(window.history.scrollRestoration).toBe("manual");
  });

  test("an entry left by a push keeps its offset in its state for a document loaded back into it", async () => {
    await navigate("/docs");
    window.scrollTo(0, 420);
    await navigate("/docs/next");

    await back("/docs");

    expect((window.history.state as { __akanRouter?: { scrollY?: number } }).__akanRouter?.scrollY).toBe(420);
  });

  test("the page in another language stays where it was, and its entry too", async () => {
    await navigate("/en/story");
    window.scrollTo(0, 700);
    await navigate("/ko/story", { replace: true, scrollToTop: false, staysInPlace: true });
    expect([shown(), window.scrollY]).toEqual(["/ko/story", 700]);

    await navigate("/ko/next");
    await back("/ko/story");
    expect(window.scrollY).toBe(700);
  });

  test("the page a Back still loads is where it was left, in the language chosen meanwhile", async () => {
    const inPlace = { replace: true, scrollToTop: false, staysInPlace: true };
    await navigate("/en/shelf");
    window.scrollTo(0, 500);
    await navigate("/en/shelf/book");
    window.scrollTo(0, 2_000);
    globalThis.__AKAN_RSC_CLEAR_CACHE__?.();
    const { promise: never } = Promise.withResolvers<Response>();
    served.set("/en/shelf", () => never);
    served.set("/ko/shelf", () => never);
    await act(async () => window.history.back());
    await waitFor(() => window.location.pathname === "/en/shelf");

    void globalThis.__AKAN_RSC_NAVIGATE__?.("/ko/shelf", inPlace);
    await navigate("/ja/shelf", inPlace);
    expect([shown(), window.scrollY]).toEqual(["/ja/shelf", 500]);
    served.delete("/en/shelf");
    served.delete("/ko/shelf");
  });

  test("a shallow entry restores its offset without rendering the page again", async () => {
    await navigate("/shop");
    window.scrollTo(0, 250);
    await navigate("/shop?peek=c", { shallow: true });
    window.scrollTo(0, 900);

    await act(async () => window.history.back());

    expect(shown()).toBe("/shop");
    expect(window.scrollY).toBe(250);
  });
});

describe("rscClient fragment navigation", () => {
  const idxOfEntry = () => (window.history.state as { __akanRouter?: { idx?: unknown } } | null)?.__akanRouter?.idx;

  test("a fragment link keeps the page, asks the server nothing, and counts one step past the entry it left", async () => {
    await navigate("/guide");
    const idx = idxOfEntry() as number;
    const requests = fetchCountOf("/guide");

    window.history.pushState(null, "", "#install");
    await act(async () => {
      window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
    });
    await act(async () => {
      await sleep(20);
    });

    expect(idxOfEntry()).toBe(idx + 1);
    expect(shown()).toBe("/guide");
    expect(fetchCountOf("/guide")).toBe(requests);

    await act(async () => window.history.back());
    await act(async () => {
      await sleep(20);
    });

    expect(window.location.hash).toBe("");
    expect(idxOfEntry()).toBe(idx);
    expect(fetchCountOf("/guide")).toBe(requests);
  });

  test("a push to another page's fragment lands on its target, not the top", async () => {
    const page = '[["$","p","p",{"children":"/manual"}],["$","h2","h",{"id":"faq","children":"FAQ"}]]';
    served.set(
      "/manual",
      () =>
        new Response(
          `0:["$","html",null,{"children":[["$","head","h",{}],["$","body","b",{"children":["$","main",null,{"children":${page}}]}]]}]\n`,
          { headers: { "Content-Type": "text/x-component" } },
        ),
    );
    const scrolledTo: string[] = [];
    const scrollIntoView = spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
      scrolledTo.push(this.id);
    });
    try {
      window.scrollTo(0, 500);
      await navigate("/manual#faq");

      expect(document.getElementById("faq")?.textContent).toBe("FAQ");
      expect(scrolledTo).toEqual(["faq"]);
    } finally {
      scrollIntoView.mockRestore();
    }
  });

  test("a move back from a fragment keeps the index the router stamped on the entry a document opened on", async () => {
    const asOpened = () => window.history.replaceState({ __akanRouter: { idx: 0 } }, "");
    asOpened();
    await navigate("/guide", { replace: true });
    asOpened();

    window.history.pushState(null, "", "#install");
    await act(async () => {
      window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
    });
    expect(idxOfEntry()).toBe(1);

    await act(async () => window.history.back());
    await act(async () => {
      await sleep(20);
    });

    expect(window.location.hash).toBe("");
    expect(idxOfEntry()).toBe(0);
  });
});

describe("rscClient redirect", () => {
  test("a push the server answers with a redirect keeps the page it left one step back", async () => {
    await navigate("/porch");
    const entries = window.history.length;
    served.set("/members", preStreamRedirectTo("/door"));

    await navigate("/members");
    await waitFor(() => shown() === "/door");

    expect(window.location.pathname).toBe("/door");
    expect(window.history.length).toBe(entries + 1);
    await back("/porch");
    expect(window.location.pathname).toBe("/porch");
  });

  test("pages that redirect to each other for ever end in one document load, and inside their streams in a notice", async () => {
    const loads: string[] = [];
    const spies = [
      spyOn(window.location, "replace").mockImplementation((href) => void loads.push(String(href))),
      spyOn(window.location, "assign").mockImplementation((href) => void loads.push(String(href))),
      spyOn(console, "warn").mockImplementation(() => undefined),
    ];
    const restored = () => window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    await navigate("/terrace");
    served.set("/round-a", preStreamRedirectTo("/round-b"));
    served.set("/round-b", preStreamRedirectTo("/round-a"));
    await navigate("/round-a");
    await waitFor(() => loads.length > 0);
    expect(loads).toHaveLength(1);
    expect(fetchCountOf("/round-a") + fetchCountOf("/round-b")).toBe(RedirectCircle.limit);
    restored();
    expect(shown()).toBe("/terrace");

    window.dispatchEvent(new Event("pointerdown"));
    served.set("/ring-a", redirectInFirstChunkTo("/ring-b"));
    served.set("/ring-b", redirectInFirstChunkTo("/ring-a"));
    await navigate("/ring-a");
    await waitFor(() => loads.length > 1);
    expect(loads).toHaveLength(2);
    expect(fetchCountOf("/ring-a") + fetchCountOf("/ring-b")).toBe(RedirectCircle.limit);
    restored();
    for (const spy of spies) spy.mockRestore();
  });

  test("a push redirected in its stream before its page commits keeps the page it left one step back", async () => {
    await navigate("/atrium");
    const entries = window.history.length;
    served.set("/annex", redirectInFirstChunkTo("/gate"));

    await navigate("/annex");
    await waitFor(() => shown() === "/gate");

    expect(window.location.pathname).toBe("/gate");
    expect(window.history.length).toBe(entries + 1);
    await back("/atrium");
  });

  test("a redirect raised after the pushed page committed replaces that page", async () => {
    await navigate("/foyer");
    const entries = window.history.length;
    served.set("/wing", lateRedirectTo("/exit"));

    await navigate("/wing");
    await waitFor(() => shown() === "/exit");

    expect(window.history.length).toBe(entries + 1);
    await back("/foyer");
  });

  const heldPage = (text: string) => {
    let release = () => undefined as unknown;
    const respond = () =>
      new Promise<Response>((resolve) => {
        release = () => resolve(responseOf(text));
      });
    return { respond, release: () => release() };
  };

  test("a redirect the page being left raises while the next page loads leaves that navigation alone", async () => {
    const leaving = heldRedirectTo("/exit");
    served.set("/probe", leaving.serve);
    await navigate("/probe");
    const next = heldPage("/probeother");
    served.set("/probeother", next.respond);
    let pending: Promise<void> | undefined;
    await act(async () => {
      pending = globalThis.__AKAN_RSC_NAVIGATE__?.("/probeother");
      await sleep(10);
    });

    await act(async () => {
      leaving.release();
      await sleep(30);
    });
    await act(async () => {
      next.release();
      await pending;
    });
    served.delete("/probeother");

    expect(signalOf("/probeother")?.aborted).toBe(false);
    expect(window.location.pathname).toBe("/probeother");
    expect(shown()).toBe("/probeother");
  });

  test("a redirect the page left by Back raises while the entry it returned to loads keeps that entry", async () => {
    await navigate("/vestibule");
    const leaving = heldRedirectTo("/exit");
    served.set("/sideroom", leaving.serve);
    await navigate("/sideroom");
    await act(async () => {
      globalThis.__AKAN_RSC_CLEAR_CACHE__?.();
    });
    const vestibule = heldPage("/vestibule");
    served.set("/vestibule", vestibule.respond);
    await act(async () => window.history.back());
    await act(async () => {
      await sleep(10);
    });

    await act(async () => {
      leaving.release();
      await sleep(30);
    });
    await act(async () => {
      vestibule.release();
      await sleep(30);
    });
    served.delete("/vestibule");

    expect(signalOf("/vestibule")?.aborted).toBe(false);
    expect(window.location.pathname).toBe("/vestibule");
    expect(shown()).toBe("/vestibule");
  });

  const heldNotFound = () => {
    let release = () => undefined as unknown;
    const respond = () =>
      new Promise<Response>((resolve) => {
        release = () => resolve(bareNotFound());
      });
    return { respond, release: () => release() };
  };

  test("a redirect the page on screen raises while the next navigation loads runs once that one is refused as a bare 404", async () => {
    const leaving = heldRedirectTo("/exit");
    served.set("/probe2", leaving.serve);
    await navigate("/probe2");
    const entries = window.history.length;
    const refused = heldNotFound();
    served.set("/nowhere2", refused.respond);
    let refusal: unknown;
    let pending: Promise<void> | undefined;
    await act(async () => {
      pending = globalThis.__AKAN_RSC_NAVIGATE__?.("/nowhere2")?.catch((error: unknown) => {
        refusal = error;
      });
      await sleep(10);
    });
    await act(async () => {
      leaving.release();
      await sleep(30);
    });
    expect(window.location.pathname).toBe("/probe2");

    await act(async () => {
      refused.release();
      await pending;
    });
    await waitFor(() => shown() === "/exit");
    served.delete("/nowhere2");

    expect((refusal as Error | undefined)?.name).toBe("RscRouteNotFound");
    expect(window.location.pathname).toBe("/exit");
    expect(window.history.length).toBe(entries);
  });

  test("a redirect the page on screen raises while its refresh loads runs once the refresh finds no page", async () => {
    const leaving = heldRedirectTo("/exit");
    served.set("/lantern", leaving.serve);
    await navigate("/lantern");
    const refused = heldNotFound();
    served.set("/lantern", refused.respond);
    let pending: Promise<void> | undefined;
    await act(async () => {
      pending = globalThis.__AKAN_RSC_REFRESH__?.();
      await sleep(10);
    });
    await act(async () => {
      leaving.release();
      await sleep(30);
    });
    expect(window.location.pathname).toBe("/lantern");

    await act(async () => {
      refused.release();
      await pending;
    });
    await waitFor(() => shown() === "/exit");
    served.delete("/lantern");

    expect(window.location.pathname).toBe("/exit");
  });

  const startNavigation = async (href: string) => {
    let pending: Promise<void> | undefined;
    await act(async () => {
      pending = globalThis.__AKAN_RSC_NAVIGATE__?.(href)?.catch(() => undefined);
      await sleep(10);
    });
    return () => pending;
  };

  test("a parked redirect runs on a bare 404 after a shallow change of the page's query", async () => {
    const leaving = heldRedirectTo("/exit");
    served.set("/terrace", leaving.serve);
    await navigate("/terrace");
    await navigate("/terrace?tab=2", { shallow: true });
    const refused = heldNotFound();
    served.set("/nowhere3", refused.respond);
    const pending = await startNavigation("/nowhere3");
    await act(async () => {
      leaving.release();
      await sleep(30);
    });

    await act(async () => {
      refused.release();
      await pending();
    });
    await waitFor(() => shown() === "/exit");
    served.delete("/nowhere3");

    expect(window.location.pathname).toBe("/exit");
  });

  test("a parked redirect runs once a shallow change cancels the navigation it waited for", async () => {
    const leaving = heldRedirectTo("/exit");
    served.set("/balcony", leaving.serve);
    await navigate("/balcony");
    const refused = heldNotFound();
    served.set("/nowhere4", refused.respond);
    const pending = await startNavigation("/nowhere4");
    await act(async () => {
      leaving.release();
      await sleep(30);
    });

    await navigate("/balcony?tab=3", { shallow: true });
    await waitFor(() => shown() === "/exit");
    await act(async () => {
      refused.release();
      await pending();
    });
    served.delete("/nowhere4");

    expect(window.location.pathname).toBe("/exit");
  });

  test("a parked redirect runs once Back between the page's shallow entries cancels the navigation it waited for", async () => {
    const leaving = heldRedirectTo("/exit");
    served.set("/atelier", leaving.serve);
    await navigate("/atelier");
    await navigate("/atelier?tab=1", { shallow: true });
    const refused = heldNotFound();
    served.set("/nowhere5", refused.respond);
    const pending = await startNavigation("/nowhere5");
    await act(async () => {
      leaving.release();
      await sleep(30);
    });

    await back("/exit");
    await act(async () => {
      refused.release();
      await pending();
    });
    served.delete("/nowhere5");

    expect(window.location.pathname).toBe("/exit");
  });
});

describe("rscClient account change", () => {
  test("a redirect answered while signed out is not replayed after sign-in", async () => {
    signOut();
    served.set("/private", preStreamRedirectTo("/signin"));
    await navigate("/private");
    await waitFor(() => shown() === "/signin");
    expect(window.location.pathname).toBe("/signin");

    signIn("member");
    served.delete("/private");
    await navigate("/private");
    await waitFor(() => shown() === "/private");

    expect(fetchCountOf("/private")).toBe(2);
    expect(shown()).toBe("/private");
  });

  test("a redirect raised mid-stream while signed out is not replayed after sign-in", async () => {
    signOut();
    served.set("/vault", lateRedirectTo("/signin"));
    await navigate("/vault");
    await waitFor(() => window.location.pathname === "/signin");
    expect(window.location.pathname).toBe("/signin");

    signIn("member");
    served.delete("/vault");
    await navigate("/vault");
    await waitFor(() => shown() === "/vault");

    expect(fetchCountOf("/vault")).toBe(2);
    expect(shown()).toBe("/vault");
  });

  test("a page rendered while signed out is asked for again after sign-in", async () => {
    signOut();
    served.set("/dashboard", () => responseOf("guest"));
    await navigate("/dashboard");
    expect(shown()).toBe("guest");
    await navigate("/home");

    signIn("member");
    served.set("/dashboard", () => responseOf("member"));
    await navigate("/dashboard");

    expect(fetchCountOf("/dashboard")).toBe(2);
    expect(shown()).toBe("member");
  });

  test("a page rendered for an account is not replayed after sign-out", async () => {
    signIn("owner");
    served.set("/account", () => responseOf("secret"));
    await navigate("/account");
    expect(shown()).toBe("secret");
    await navigate("/home2");

    signOut();
    served.set("/account", preStreamRedirectTo("/signin"));
    await navigate("/account");
    await waitFor(() => window.location.pathname === "/signin");

    expect(fetchCountOf("/account")).toBe(2);
    expect(window.location.pathname).toBe("/signin");
  });

  test("going back after sign-out asks the server again instead of showing the account's page", async () => {
    signIn("owner");
    served.set("/inbox", () => responseOf("mail"));
    await navigate("/inbox");
    expect(shown()).toBe("mail");
    await navigate("/settings");

    signOut();
    served.set("/inbox", preStreamRedirectTo("/signin"));
    await act(async () => window.history.back());
    await waitFor(() => window.location.pathname === "/signin");

    expect(fetchCountOf("/inbox")).toBe(2);
    expect(shown()).toBe("/signin");
  });

  test("a cookie that names no account leaves the cached pages in place", async () => {
    signIn("owner");
    served.set("/gallery", () => responseOf("pictures"));
    await navigate("/gallery");
    await navigate("/lobby");

    writeCookie("theme=dark; path=/");
    await navigate("/gallery");

    expect(fetchCountOf("/gallery")).toBe(1);
    expect(shown()).toBe("pictures");
  });

  test("the first page after an account change is rendered whole, not patched onto the old layouts", async () => {
    signIn("owner");
    served.set("/club", () => routedResponseOf("/club"));
    await navigate("/club");
    await navigate("/club/plan");
    expect(sentRouterStateFor("/club/plan")).toBe(true);

    served.set("/team", () => routedResponseOf("/team"));
    await navigate("/team");
    signIn("lead");
    await navigate("/team/plan");

    expect(sentRouterStateFor("/team/plan")).toBe(false);
  });
});

describe("rscClient page shown again", () => {
  const answering = (pathname: string, texts: string[]) =>
    served.set(pathname, () => responseOf((texts.length > 1 ? texts.shift() : texts[0]) ?? ""));

  test("a page left before this tab's own write shows at once and is read again behind it", async () => {
    answering("/notebook", ["one note", "two notes"]);
    await navigate("/notebook");
    await navigate("/notebook/new");
    StaleReads.mark();

    let first: string | null | undefined;
    await act(async () => {
      await globalThis.__AKAN_RSC_NAVIGATE__?.("/notebook");
      await Promise.resolve();
      first = shown();
    });
    await waitFor(() => shown() === "two notes");

    expect(first).not.toBe("two notes");
    expect(shown()).toBe("two notes");
    expect(fetchCountOf("/notebook")).toBe(2);
    expect(window.location.pathname).toBe("/notebook");
    expect(globalThis.__AKAN_RSC_IS_FROM_CACHE__?.()).toBe(false);
  });

  test("a page rendered a while ago is read again on a link and on Back, a recent one is not", async () => {
    answering("/pinboard", ["morning", "noon", "evening"]);
    await navigate("/pinboard");
    await navigate("/pinboard/card");
    await navigate("/pinboard");
    expect(fetchCountOf("/pinboard")).toBe(1);

    await later(16_000, async () => {
      await navigate("/pinboard/card");
      await navigate("/pinboard");
      await waitFor(() => shown() === "noon");
    });
    expect(shown()).toBe("noon");
    await navigate("/pinboard/card");
    await later(40_000, () => back("evening"));
    expect(shown()).toBe("evening");
  });

  test("reading one page again keeps the others for the next visit", async () => {
    await navigate("/museum");
    await navigate("/museum/a");
    await navigate("/museum/b");
    await later(16_000, async () => {
      await navigate("/museum");
      await waitFor(() => fetchCountOf("/museum") === 2);
      await navigate("/museum/a");
      expect(shown()).toBe("/museum/a");
    });
    expect(globalThis.__AKAN_RSC_IS_FROM_CACHE__?.()).toBe(false);
    expect(fetchCountOf("/museum/a")).toBe(2);
  });

  test("a page that cannot be read again stays on screen", async () => {
    await navigate("/cottage");
    await navigate("/cottage/door");
    served.set("/cottage", () => Promise.reject(new TypeError("Failed to fetch")));
    const reload = spyOn(window.location, "reload").mockImplementation(() => undefined);
    const warn = spyOn(console, "warn").mockImplementation(() => undefined);
    await later(16_000, async () => {
      await navigate("/cottage");
      await waitFor(() => warn.mock.calls.length > 0);
    });
    expect(shown()).toBe("/cottage");
    expect(reload).not.toHaveBeenCalled();
    expect(warn.mock.calls.join(" ")).toContain("/cottage stays as it was last rendered");
    warn.mockRestore();
    reload.mockRestore();
    await navigate("/cottage/door");
    expect(shown()).toBe("/cottage/door");
  });

  test("a click made while a page is read again is not held up by it, nor undone once it lands", async () => {
    await navigate("/veranda");
    await navigate("/veranda/step");
    let land: (response: Response) => void = () => undefined;
    served.set("/veranda", () => new Promise<Response>((resolve) => (land = resolve)));
    await later(16_000, async () => {
      await navigate("/veranda");
      await waitFor(() => fetchCountOf("/veranda") === 2);
      await navigate("/orchard");
    });
    expect(shown()).toBe("/orchard");
    await act(async () => {
      land(responseOf("veranda again"));
      await sleep(10);
    });
    expect(shown()).toBe("/orchard");
    expect(window.location.pathname).toBe("/orchard");
  });
});

describe("rscClient refresh cut short", () => {
  test("a refresh still loading as the page's query changes in place is asked for at the new address", async () => {
    await navigate("/attic");
    served.set("/attic", () => new Promise<Response>(() => undefined));
    await act(async () => {
      void globalThis.__AKAN_RSC_REFRESH__?.();
      await sleep(5);
    });
    served.set("/attic", () => responseOf("attic anew"));
    await navigate("/attic?box=2", { shallow: true });
    await waitFor(() => shown() === "attic anew");

    expect(shown()).toBe("attic anew");
    expect(window.location.search).toBe("?box=2");
    expect(fetchCountOf("/attic")).toBe(3);
  });

  test("a move ends though a refresh laid its page anew before it was drawn", async () => {
    await navigate("/cellar");
    await navigate("/cellar/window");
    StaleReads.mark();
    await act(async () => {
      window.history.back();
      await sleep(30);
    });

    expect(shown()).toBe("/cellar");
    expect(fetchCountOf("/cellar")).toBe(2);
    expect(PendingNavigation.entry()).toBeNull();
  });
});

describe("rscClient page below", () => {
  const leftShallow = async (pathname: string) => {
    await navigate(pathname);
    await navigate(`${pathname}?pane=files`, { shallow: true });
    await navigate(`${pathname}/window`);
    expect(shown()).toBe(`${pathname}/window`);
  };
  const landBack = async () => {
    let first: string | null | undefined;
    await act(async () => {
      window.history.back();
      await sleep(5);
      first = shown();
    });
    return first;
  };

  test("a page written to since is drawn at once, and asked for again behind it at the address it was left at", async () => {
    let answer: (response: Response) => void = () => undefined;
    await leftShallow("/villa");
    served.set("/villa", () => new Promise<Response>((resolve) => (answer = resolve)));
    StaleReads.mark();

    await act(async () => window.history.back());
    await waitFor(() => fetchCountOf("/villa") === 2);
    expect(shown()).toBe("/villa");
    expect(readRscShallowQuery()).toEqual({ pane: "files" });

    await act(async () => answer(responseOf("villa anew")));
    await waitFor(() => shown() === "villa anew");
    expect(window.location.search).toBe("?pane=files");
    expect(readRscShallowQuery()).toBeNull();
  });

  test("a page whose address a refresh rendered since is drawn as the refresh left it", async () => {
    await navigate("/cabin");
    await navigate("/cabin?pane=files", { shallow: true });
    await refresh();
    expect(shown()).toBe("/cabin?pane=files");
    await navigate("/cabin/window");

    await back("/cabin?pane=files");

    expect(shown()).toBe("/cabin?pane=files");
    expect(readRscShallowQuery()).toBeNull();
    expect(fetchCountOf("/cabin")).toBe(2);
  });

  test("it is asked for after a sign-out, never drawn from what was kept", async () => {
    signIn("owner");
    await leftShallow("/estate");
    signOut();
    served.set("/estate", preStreamRedirectTo("/signin"));

    const first = await landBack();
    await waitFor(() => window.location.pathname === "/signin");

    expect(first).not.toBe("/estate");
    expect(shown()).toBe("/signin");
  });

  test.each([
    ["/clinic", false],
    ["/ward", true],
  ])(
    "%s, refused behind what was kept, is not drawn again, nor any other page kept before",
    async (path, isShallow) => {
      await navigate(`${path}/room`);
      await navigate(path);
      if (isShallow) await navigate(`${path}?pane=files`, { shallow: true });
      await navigate(`${path}/window`);
      served.set(path, preStreamRedirectTo(`${path}/closed`));
      StaleReads.mark();
      await act(async () => window.history.back());
      await waitFor(() => shown() === `${path}/closed`);

      served.set(path, () => new Promise<Response>(() => undefined));
      await act(async () => {
        void globalThis.__AKAN_RSC_NAVIGATE__?.(path)?.catch(() => undefined);
        await sleep(20);
      });
      expect(shown()).toBe(`${path}/closed`);
      await navigate(`${path}/room`);

      expect(fetchCountOf(`${path}/room`)).toBe(2);
    },
  );

  test("a link that redirects, by its query, from a page that was let in leaves what was kept", async () => {
    await navigate("/market");
    await navigate("/market/stall");
    served.set("/market", preStreamRedirectTo("/market/shoes"));
    await navigate("/market?find=shoes");
    await waitFor(() => shown() === "/market/shoes");
    await navigate("/market");

    expect(shown()).toBe("/market");
    expect(fetchCountOf("/market")).toBe(2);
  });

  test("a page that is gone behind what was kept gives way to the document's own not-found", async () => {
    const reload = spyOn(window.location, "reload").mockImplementation(() => undefined);
    const replaced = spyOn(window.location, "replace").mockImplementation(() => undefined);
    await navigate("/shack");
    await navigate("/shack/window");
    served.set("/shack", bareNotFound);
    StaleReads.mark();
    await act(async () => window.history.back());
    await waitFor(() => reload.mock.calls.length + replaced.mock.calls.length > 0);

    expect(reload.mock.calls.length + replaced.mock.calls.length).toBe(1);
    reload.mockRestore();
    replaced.mockRestore();
  });

  test("what was typed since the return stays as the fresh answer lands", async () => {
    const field = (text: string) =>
      new Response(
        `0:["$","html",null,{"children":[["$","head","h",{}],["$","body","b",{"children":[["$","main","m",{"children":"${text}"}],["$","input","i",{}]]}]]}]\n`,
        { headers: { "Content-Type": "text/x-component" } },
      );
    let answer: (response: Response) => void = () => undefined;
    served.set("/form", () => field("form"));
    await leftShallow("/form");
    served.set("/form", () => new Promise<Response>((resolve) => (answer = resolve)));
    StaleReads.mark();
    await act(async () => window.history.back());
    await waitFor(() => shown() === "form");
    const input = document.querySelector("input");
    if (input) input.value = "half a sentence";

    await act(async () => answer(field("form anew")));
    await waitFor(() => shown() === "form anew");

    expect(document.querySelector("input")?.value).toBe("half a sentence");
  });
});

describe("rscClient prefetch", () => {
  const prefetch = async (href: string) => {
    await act(async () => {
      globalThis.__AKAN_RSC_PREFETCH__?.(href);
      await sleep(10);
    });
  };
  test("a page prefetched moments before the click commits as current, without asking the server again", async () => {
    await navigate("/store");
    await prefetch("/store/item");
    expect(fetched.findLast((request) => request.pathname === "/store/item")?.prefetch).toBe(true);

    await navigate("/store/item");

    expect(fetchCountOf("/store/item")).toBe(1);
    expect(shown()).toBe("/store/item");
    expect(globalThis.__AKAN_RSC_IS_FROM_CACHE__?.()).toBe(false);
  });

  test("a page prefetched a while before the click commits as a replay its data readers refetch", async () => {
    await navigate("/shelf");
    await prefetch("/shelf/item");

    await later(6_000, () => navigate("/shelf/item"));

    expect(fetchCountOf("/shelf/item")).toBe(1);
    expect(shown()).toBe("/shelf/item");
    expect(globalThis.__AKAN_RSC_IS_FROM_CACHE__?.()).toBe(true);
  });

  test("a page prefetched past its lifetime is asked for again", async () => {
    await navigate("/attic");
    await prefetch("/attic/item");

    await later(16_000, () => navigate("/attic/item"));

    expect(fetchCountOf("/attic/item")).toBe(2);
    expect(fetched.findLast((request) => request.pathname === "/attic/item")?.prefetch).toBe(false);
  });

  test("a prefetch the server turned away is asked for again on the click", async () => {
    await navigate("/gate");
    served.set("/gate/busy", () => new Response("Too Many Requests", { status: 429 }));
    await prefetch("/gate/busy");
    served.set("/gate/busy", () => responseOf("/gate/busy"));

    await navigate("/gate/busy");

    expect(fetchCountOf("/gate/busy")).toBe(2);
    expect(shown()).toBe("/gate/busy");
  });

  test("a page the navigation in flight is loading is not prefetched beside it", async () => {
    await navigate("/dock");
    let release = () => {};
    served.set(
      "/dock/ship",
      () => new Promise<Response>((resolve) => (release = () => resolve(responseOf("/dock/ship")))),
    );
    let pending: Promise<void> | undefined;
    await act(async () => {
      pending = globalThis.__AKAN_RSC_NAVIGATE__?.("/dock/ship");
      await sleep(10);
    });

    await prefetch("/dock/ship#deck");
    await act(async () => {
      release();
      await pending;
    });

    expect(fetchCountOf("/dock/ship")).toBe(1);
    expect(shown()).toBe("/dock/ship");
  });

  test("a click overtaken while it waits on its prefetch sends no request of its own", async () => {
    await navigate("/yard");
    let release = () => {};
    served.set(
      "/yard/slow",
      () => new Promise<Response>((resolve) => (release = () => resolve(responseOf("/yard/slow")))),
    );
    await prefetch("/yard/slow");
    let pending: Promise<void> | undefined;
    await act(async () => {
      pending = globalThis.__AKAN_RSC_NAVIGATE__?.("/yard/slow");
      await sleep(10);
    });
    await navigate("/yard/fast");

    await act(async () => {
      release();
      await pending;
    });

    expect(fetchCountOf("/yard/slow")).toBe(1);
    expect(shown()).toBe("/yard/fast");
  });

  test("a prefetch of one fragment serves a click on another of the same page", async () => {
    await navigate("/manual");
    await prefetch("/manual/ch1#intro");

    await navigate("/manual/ch1#usage");

    expect(fetchCountOf("/manual/ch1")).toBe(1);
    expect(shown()).toBe("/manual/ch1");
  });

  test("a click while the prefetch is loading waits on it instead of asking twice", async () => {
    await navigate("/menu");
    let release = () => {};
    served.set(
      "/menu/dish",
      () => new Promise<Response>((resolve) => (release = () => resolve(responseOf("/menu/dish")))),
    );
    await prefetch("/menu/dish");
    let pending: Promise<void> | undefined;
    await act(async () => {
      pending = globalThis.__AKAN_RSC_NAVIGATE__?.("/menu/dish");
      await sleep(10);
    });

    await act(async () => {
      release();
      await pending;
    });

    expect(fetchCountOf("/menu/dish")).toBe(1);
    expect(shown()).toBe("/menu/dish");
  });

  test("a page prefetched for one account is asked for again after the account changes", async () => {
    signIn("owner");
    await navigate("/hall");
    served.set("/notes", () => responseOf("owner notes"));
    await prefetch("/notes");

    signIn("visitor");
    served.set("/notes", () => responseOf("visitor notes"));
    await navigate("/notes");

    expect(fetchCountOf("/notes")).toBe(2);
    expect(shown()).toBe("visitor notes");
  });

  test("a hover after the account changes leaves the old account's page in flight uncached for the new one", async () => {
    signIn("owner");
    await navigate("/hall");
    let release = () => {};
    served.set(
      "/secret",
      () => new Promise<Response>((resolve) => (release = () => resolve(responseOf("owner secret")))),
    );
    let pending: Promise<void> | undefined;
    await act(async () => {
      pending = globalThis.__AKAN_RSC_NAVIGATE__?.("/secret");
      await sleep(10);
    });

    signIn("visitor");
    served.set("/elsewhere", () => responseOf("elsewhere"));
    await prefetch("/elsewhere");
    await act(async () => {
      release();
      await pending;
    });

    served.set("/secret", () => responseOf("visitor secret"));
    await navigate("/secret");

    expect(fetchCountOf("/secret")).toBe(2);
    expect(shown()).toBe("visitor secret");
  });

  test("a page prefetched before this tab's own write is asked for again on the click", async () => {
    await navigate("/cart");
    await prefetch("/cart/total");

    StaleReads.mark();
    await navigate("/cart/total");

    expect(fetchCountOf("/cart/total")).toBe(2);
    expect(fetched.findLast((request) => request.pathname === "/cart/total")?.prefetch).toBe(false);
  });

  test("a page that opts out of prefetching is asked once ahead of the click, then rendered on it", async () => {
    await navigate("/stats");
    served.set("/stats/views", () =>
      fetched.at(-1)?.prefetch ? new Response(null, { status: 204 }) : responseOf("/stats/views"),
    );
    await prefetch("/stats/views");
    await prefetch("/stats/views");

    await navigate("/stats/views");

    expect(fetched.filter((request) => request.pathname === "/stats/views").map((request) => request.prefetch)).toEqual(
      [true, false],
    );
    expect(shown()).toBe("/stats/views");
    expect(globalThis.__AKAN_RSC_IS_FROM_CACHE__?.()).toBe(false);
  });

  test("a page the navigation cache holds under another fragment is not prefetched, and serves the click", async () => {
    await navigate("/atlas");
    await navigate("/atlas/next");

    await prefetch("/atlas#legend");
    await navigate("/atlas#legend");

    expect(fetchCountOf("/atlas")).toBe(1);
    expect(shown()).toBe("/atlas");
  });

  test("a redirect the page raises after a push to its own fragment still moves it, and is not replayed", async () => {
    const ledger = heldRedirectTo("/exit");
    served.set("/ledger", ledger.serve);
    await navigate("/ledger");
    await navigate("/ledger#total");
    expect(fetchCountOf("/ledger")).toBe(1);

    ledger.release();
    await waitFor(() => shown() === "/exit");
    expect(shown()).toBe("/exit");

    served.delete("/ledger");
    await navigate("/ledger#total");
    expect(fetchCountOf("/ledger")).toBe(2);
    expect(shown()).toBe("/ledger");
  });

  test("a cache clear on a page replayed under another fragment keeps that page for the next visit", async () => {
    served.set("/chart", () => routedResponseOf("/chart"));
    served.set("/chart/next", () => routedResponseOf("/chart/next"));
    await navigate("/chart");
    await navigate("/chart/next");
    await navigate("/chart#legend");
    expect(fetchCountOf("/chart")).toBe(1);

    await act(async () => {
      globalThis.__AKAN_RSC_CLEAR_CACHE__?.();
    });
    await navigate("/chart/next");
    await navigate("/chart");

    expect(fetchCountOf("/chart/next")).toBe(2);
    expect(fetchCountOf("/chart")).toBe(1);
    expect(shown()).toBe("/chart");
  });

  test("a page the navigation cache holds is not prefetched", async () => {
    await navigate("/rack");
    await navigate("/rack/next");

    await prefetch("/rack");

    expect(fetchCountOf("/rack")).toBe(1);
  });

  test("a visitor saving data is sent nothing ahead of the click", async () => {
    Object.defineProperty(navigator, "connection", { value: { saveData: true }, configurable: true });
    try {
      await prefetch("/heavy");
    } finally {
      Reflect.deleteProperty(navigator, "connection");
    }

    expect(fetchCountOf("/heavy")).toBe(0);
  });

  test("a refresh drops what was prefetched", async () => {
    await navigate("/board");
    await prefetch("/board/2");
    await refresh();

    await navigate("/board/2");

    expect(fetchCountOf("/board/2")).toBe(2);
  });

  test("a prefetch answered with a redirect moves nothing until the click", async () => {
    await navigate("/porch2");
    served.set("/members2", preStreamRedirectTo("/door2"));
    await prefetch("/members2");
    expect(window.location.pathname).toBe("/porch2");

    await navigate("/members2");
    await waitFor(() => shown() === "/door2");

    expect(window.location.pathname).toBe("/door2");
    expect(fetchCountOf("/members2")).toBe(1);
  });
});

describe("rscClient not-found", () => {
  test("a page answered with its not-found view shows the view at the URL it was asked for", async () => {
    served.set("/vault/7", notFoundViewOf("vault missing"));
    await navigate("/vaults");
    const entries = window.history.length;

    await navigate("/vault/7");

    expect(shown()).toBe("vault missing");
    expect(window.location.pathname).toBe("/vault/7");
    expect(window.history.length).toBe(entries + 1);
  });

  test("a not-found view is asked for again, and the page after it is rendered whole", async () => {
    served.set("/shelf", () => routedResponseOf("/shelf"));
    await navigate("/shelf");
    served.set("/shelf/9", notFoundViewOf("book missing"));
    await navigate("/shelf/9");
    await navigate("/shelf/1");
    expect(sentRouterStateFor("/shelf/1")).toBe(false);

    served.set("/shelf/9", () => responseOf("book found"));
    await navigate("/shelf/9");

    expect(fetchCountOf("/shelf/9")).toBe(2);
    expect(shown()).toBe("book found");
  });

  test("a bare not-found leaves the page where it was and rejects", async () => {
    served.set("/nowhere", bareNotFound);
    await navigate("/here");
    let refusal: unknown;
    await act(async () => {
      await globalThis.__AKAN_RSC_NAVIGATE__?.("/nowhere")?.catch((error: unknown) => {
        refusal = error;
      });
    });

    expect((refusal as Error | undefined)?.name).toBe("RscRouteNotFound");
    expect(shown()).toBe("/here");
    expect(window.location.pathname).toBe("/here");
  });

  test("reads as the not-found view while one is shown, and not once a page or a bare not-found keeps another", async () => {
    const isNotFound = () => globalThis.__AKAN_NOT_FOUND_VIEW__?.();
    served.set("/desk/3", notFoundViewOf("desk missing"));
    served.set("/gone", bareNotFound);
    await navigate("/desks");
    expect(isNotFound()).toBe(false);

    await navigate("/desk/3");
    expect(isNotFound()).toBe(true);

    await navigate("/desks");
    expect(isNotFound()).toBe(false);
    await act(async () => {
      await globalThis.__AKAN_RSC_NAVIGATE__?.("/gone")?.catch(() => undefined);
    });
    expect(isNotFound()).toBe(false);
  });

  test("a refresh answered with a not-found view shows it, while a bare one keeps the page", async () => {
    await navigate("/report");
    served.set("/report", bareNotFound);
    await refresh();
    expect(shown()).toBe("/report");

    served.set("/report", notFoundViewOf("report removed"));
    await refresh();

    expect(shown()).toBe("report removed");
    expect(window.location.pathname).toBe("/report");
  });
});

describe("rscClient dictionary", () => {
  const dictionaryDir = fs.mkdtempSync(path.join(os.tmpdir(), "akan-rsc-client-dict-"));
  afterAll(() => fs.rmSync(dictionaryDir, { recursive: true, force: true }));
  //? The module waits on a gate the test opens, so a commit made before the dictionary is in would show.
  const gatedDictionaryOf = (lang: string, title: string) => {
    const file = path.join(dictionaryDir, `${lang}-${title.length}.js`);
    fs.writeFileSync(
      file,
      `await globalThis.__dictGate;
export const lang = ${JSON.stringify(lang)};
export default { page: { title: { t: ${JSON.stringify(title)} } } };`,
    );
    return file;
  };
  const withDictionary = (text: string, url: string) => () =>
    new Response(rowOf(text), { headers: { "Content-Type": "text/x-component", [AKAN_RSC_DICTIONARY_HEADER]: url } });

  test("a navigation into another locale commits only once that locale's dictionary is in", async () => {
    let openGate = () => {};
    Object.assign(globalThis, { __dictGate: new Promise<void>((resolve) => (openGate = resolve)) });
    served.set("/ko/guide", withDictionary("/ko/guide", gatedDictionaryOf("ko", "안내")));
    await navigate("/en/guide");

    let navigation: Promise<void> | undefined;
    await act(async () => {
      navigation = globalThis.__AKAN_RSC_NAVIGATE__?.("/ko/guide");
      await sleep(30);
    });
    expect(shown()).toBe("/en/guide");
    expect(Translator.hasLocale("ko")).toBe(false);

    await act(async () => {
      openGate();
      await navigation;
    });
    expect(Translator.translateByLocale("ko", "page.title")).toBe("안내");
    expect(shown()).toBe("/ko/guide");
  });

  test("the texts of a move left for another page do not go in under it", async () => {
    let openGate = () => {};
    Object.assign(globalThis, { __dictGate: new Promise<void>((resolve) => (openGate = resolve)) });
    const ownDictionaryOf = (build: string) => {
      const file = path.join(dictionaryDir, `fr-${build}.js`);
      const head = `export const lang = "fr"; export const table = "fr-${build}"; export const groups = ["page"];`;
      const gate = build === "new" ? "await globalThis.__dictGate;" : "";
      fs.writeFileSync(file, `${gate} ${head} export default { page: { title: { t: "${build}" } } };`);
      return file;
    };
    served.set("/fr/own", withDictionary("/fr/own", ownDictionaryOf("own")));
    served.set("/fr/next", withDictionary("/fr/next", ownDictionaryOf("new")));
    served.set("/fr/other", withDictionary("/fr/other", ownDictionaryOf("own")));
    await navigate("/fr/own");

    await act(async () => {
      const left = globalThis.__AKAN_RSC_NAVIGATE__?.("/fr/next");
      await sleep(30);
      await globalThis.__AKAN_RSC_NAVIGATE__?.("/fr/other");
      openGate();
      await left;
      await sleep(30);
    });

    expect(shown()).toBe("/fr/other");
    expect(Translator.translateByLocale("fr", "page.title")).toBe("own");
  });

  test("a refresh after a dictionary edit takes the new build's text", async () => {
    Object.assign(globalThis, { __dictGate: Promise.resolve() });
    served.set("/ko/notice", withDictionary("/ko/notice", gatedDictionaryOf("ko", "공지 사항")));
    await navigate("/ko/notice");
    served.set("/ko/notice", withDictionary("/ko/notice", gatedDictionaryOf("ko", "새 공지 사항입니다")));

    await refresh();

    expect(Translator.translateByLocale("ko", "page.title")).toBe("새 공지 사항입니다");
  });

  test("the errors a page's files name for later load without being asked for, once it has been drawn", async () => {
    const fileOf = (name: string) => path.join(dictionaryDir, name);
    const head = `export const lang = "ja"; export const table = ${JSON.stringify(fileOf("table.js"))};`;
    fs.writeFileSync(
      fileOf("page.js"),
      `${head} export const groups = ["page"]; export const later = [${JSON.stringify(fileOf("errors.js"))}]; export default { page: { title: { t: "題" } } };`,
    );
    fs.writeFileSync(
      fileOf("errors.js"),
      `${head} export const groups = ["page#error"]; export default { page: { error: { gone: { t: "なし" } } } };`,
    );
    served.set("/ja/later", withDictionary("/ja/later", fileOf("page.js")));

    await navigate("/ja/later");
    expect(shown()).toBe("/ja/later");
    expect(DictionaryAsset.holdsGroup("ja", "page#error")).toBe(false);
    await act(async () => sleep(2200));
    expect(DictionaryAsset.holdsGroup("ja", "page#error")).toBe(true);
  });
});

describe("rscClient route head key", () => {
  test("a navigation names the layouts head of the page it leaves from, never one still mounted before it", async () => {
    const keyed = (response: Response, headKey: string) => {
      const state = decodeAkanRouterState(response.headers.get(AKAN_RSC_RESPONSE_STATE_HEADER));
      if (state) response.headers.set(AKAN_RSC_RESPONSE_STATE_HEADER, encodeAkanRouterState({ ...state, headKey }));
      return response;
    };
    const sent = new Map<string, AkanRouterStateV1 | null>();
    const fetchOf = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
      const target = new URL(new URL(String(input)).searchParams.get("url") ?? "/", origin);
      sent.set(target.pathname, decodeAkanRouterState(new Headers(init?.headers).get(AKAN_RSC_CURRENT_STATE_HEADER)));
      return fetchOf(input, init);
    }) as typeof fetch;
    served.set("/atlas", () => keyed(routedResponseOf("/atlas"), "atlas layouts"));
    served.set("/atlas/map", () => routedResponseOf("/atlas/map"));
    try {
      await navigate("/atlas");
      await navigate("/atlas/map");
      await navigate("/atlas/legend");
    } finally {
      globalThis.fetch = fetchOf;
    }

    expect(sent.get("/atlas/map")).toMatchObject({ routeId: "/atlas", headKey: "atlas layouts" });
    expect(sent.get("/atlas/legend")).toMatchObject({ routeId: "/atlas/map" });
    expect(sent.get("/atlas/legend")?.headKey).toBeUndefined();
  });
});

describe("rscClient patch cache", () => {
  const frameShown = () => document.querySelector("nav")?.textContent;
  const stateOf = (pathname: string, headKey: string, layouts: string[] = []): AkanRouterStateV1 => ({
    version: 1,
    href: `${origin}${pathname}`,
    routeId: pathname,
    segments: [
      { key: "root", path: "/", kind: "root-layout" },
      ...layouts.map((layout) => ({ key: `layout:${layout}`, path: layout, kind: "layout" as const })),
      { key: `page:${pathname}`, path: pathname, kind: "page" },
    ],
    headKey,
  });
  const flight = (value: unknown) => `0:${JSON.stringify(value)}\n`;
  const wholeResponseOf = (
    pathname: string,
    frame: string,
    state: AkanRouterStateV1,
    page: unknown = pathname,
    { hasRouteHead = true }: { hasRouteHead?: boolean } = {},
  ) => {
    const head = {
      layouts: { version: 1, nodes: [] },
      page: { version: 1, nodes: [{ tag: "title", text: pathname }] },
    };
    const outlet = ["$", "$L1", null, { segmentKey: "slot:root:1", children: page }];
    const body = {
      children: [
        ["$", "nav", "n", { children: frame }],
        ["$", "main", "m", { children: outlet }],
      ],
    };
    const html = {
      children: [
        ["$", "head", "h", { children: hasRouteHead ? ["$", "$L2", null, head] : null }],
        ["$", "body", "b", body],
      ],
    };
    const rows = `1:I${JSON.stringify([OUTLET_MODULE_ID, [], "AkanSegmentOutlet"])}\n2:I${JSON.stringify([OUTLET_MODULE_ID, [], "AkanRouteHead"])}\n${flight(["$", "html", null, html])}`;
    return new Response(rows, {
      headers: { "Content-Type": "text/x-component", [AKAN_RSC_RESPONSE_STATE_HEADER]: encodeAkanRouterState(state) },
    });
  };
  const patchResponseOf = (pathname: string, state: AkanRouterStateV1, text = `${pathname} patched`) =>
    new Response(flight(text), {
      headers: {
        "Content-Type": "text/x-component",
        "X-Akan-Rsc-Partial": "patch",
        [AKAN_RSC_PATCH_START_INDEX_HEADER]: String(state.segments.length - 1),
        [AKAN_RSC_PATCH_START_SEGMENT_HEADER]: `page:${pathname}`,
        [AKAN_RSC_PATCH_SEGMENT_PATH_HEADER]: encodeAkanRscPatchSegmentPath(state.segments.map(({ key }) => key)),
        [AKAN_RSC_PATCH_HEAD_SAFE_HEADER]: "1",
        [AKAN_RSC_PATCH_HEAD_SNAPSHOT_HEADER]:
          encodeAkanHeadSnapshot({ version: 1, nodes: [{ tag: "title", text }] }) ?? "",
        [AKAN_RSC_RESPONSE_STATE_HEADER]: encodeAkanRouterState(state),
      },
    });
  //? The worker's planner in small: a patch only from a page of the same frame (route group, locale) and layouts head.
  const frames = new Map<string, { frame: string; headKey: string }>();
  const framed = (pathname: string, frame: string, headKey = `${frame} layouts`) => {
    frames.set(pathname, { frame, headKey });
    served.set(pathname, (headers) => {
      const from = decodeAkanRouterState(headers.get(AKAN_RSC_CURRENT_STATE_HEADER));
      const target = frames.get(pathname) ?? { frame, headKey };
      const state = stateOf(pathname, target.headKey);
      const fromFrame = from ? frames.get(new URL(from.href, origin).pathname)?.frame : undefined;
      return fromFrame === target.frame && from?.headKey === target.headKey
        ? patchResponseOf(pathname, state)
        : wholeResponseOf(pathname, target.frame, state);
    });
  };

  test("a navigation's stream and a patch's each go through one Flight row pass", async () => {
    framed("/pass/a", "pass");
    framed("/pass/b", "pass");
    const passesOf = async (href: string) => {
      let passes = 0;
      Object.assign(globalThis, {
        TransformStream: class extends TransformStream {
          constructor(...args: ConstructorParameters<typeof TransformStream>) {
            super(...args);
            passes += 1;
          }
        },
      });
      try {
        await navigate(href);
      } finally {
        Object.assign(globalThis, { TransformStream });
      }
      return passes;
    };

    expect(await passesOf("/pass/a")).toBe(1);
    expect(shown()).toBe("/pass/a");
    expect(await passesOf("/pass/b")).toBe(1);
    expect(shown()).toBe("/pass/b patched");
  });

  test.each([
    ["a redirect", "redirect", { digest: "AKAN_REDIRECT;push;307;%2Flogin", name: "Error" }],
    ["an error", "error", { digest: "AKAN_RENDER_ERROR", name: "Error", message: "Boom" }],
  ])("a patch whose stream carries %s row is fetched again whole, not laid", async (_, kind, error) => {
    const base = `/ctl-${kind}`;
    framed(`${base}/a`, base);
    framed(`${base}/b`, base);
    const framedB = served.get(`${base}/b`);
    served.set(`${base}/b`, async (headers) => {
      const response = (await framedB?.(headers)) ?? responseOf(base);
      if (response.headers.get("X-Akan-Rsc-Partial") !== "patch") return response;
      return new Response(`${await response.text()}1:E${JSON.stringify(error)}\n`, { headers: response.headers });
    });
    await navigate(`${base}/a`);

    await navigate(`${base}/b`);

    const requests = fetched.filter(({ pathname }) => pathname === `${base}/b`);
    expect(requests.map(({ sentRouterState }) => sentRouterState)).toEqual([true, false]);
    expect(shown()).toBe(`${base}/b`);
  });

  test("a patch whose redirect row comes while its dictionary loads is fetched again whole, not laid", async () => {
    const dictionaryDir = fs.mkdtempSync(path.join(os.tmpdir(), "akan-rsc-patch-dict-"));
    const dictionary = path.join(dictionaryDir, "fr.js");
    fs.writeFileSync(dictionary, 'await globalThis.__patchDictGate;\nexport const lang = "fr";\nexport default {};');
    let openDictionary = () => {};
    Object.assign(globalThis, { __patchDictGate: new Promise<void>((resolve) => (openDictionary = resolve)) });
    let sendRedirect = () => {};
    framed("/held/a", "held");
    framed("/held/b", "held");
    const framedB = served.get("/held/b");
    served.set("/held/b", async (headers) => {
      const response = (await framedB?.(headers)) ?? responseOf("/held");
      if (response.headers.get("X-Akan-Rsc-Partial") !== "patch") return response;
      const encoder = new TextEncoder();
      const [root, redirect] = [await response.text(), '1:E{"digest":"AKAN_REDIRECT;push;307;%2Flogin"}\n'];
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(root));
          sendRedirect = () => {
            controller.enqueue(encoder.encode(redirect));
            controller.close();
          };
        },
      });
      response.headers.set(AKAN_RSC_DICTIONARY_HEADER, dictionary);
      return new Response(body, { headers: response.headers });
    });
    await navigate("/held/a");
    let navigation: Promise<void> | undefined;
    await act(async () => {
      navigation = globalThis.__AKAN_RSC_NAVIGATE__?.("/held/b");
      await sleep(30);
    });
    expect(shown()).toBe("/held/a");

    await act(async () => {
      sendRedirect();
      await sleep(10);
      openDictionary();
      await navigation;
    });

    fs.rmSync(dictionaryDir, { recursive: true, force: true });
    const requests = fetched.filter(({ pathname }) => pathname === "/held/b");
    expect(requests.map(({ sentRouterState }) => sentRouterState)).toEqual([true, false]);
    expect(shown()).toBe("/held/b");
  });

  test("a patch, fetched or replayed, is in flight until the page it lays is drawn", async () => {
    framed("/hold/a", "hold");
    framed("/hold/b", "hold");
    framed("/hold-off", "holdoff");
    await navigate("/hold/a");
    const ends: (string | null | undefined)[] = [];
    const unsubscribe = PendingNavigation.subscribe(() => {
      if (!PendingNavigation.entry()) ends.push(shown());
    });

    await navigate("/hold/b");
    await waitFor(() => shown() === "/hold/b patched");
    expect(ends).toEqual(["/hold/b patched"]);
    await navigate("/hold-off");
    await navigate("/hold/a");
    ends.length = 0;
    await navigate("/hold/b");
    await waitFor(() => shown() === "/hold/b patched");
    await navigate("/hold/b");
    unsubscribe();

    expect(fetchCountOf("/hold/b")).toBe(1);
    expect(ends).toEqual(["/hold/b patched", "/hold/b patched"]);
    expect(PendingNavigation.entry()).toBeNull();
  });

  test("a patch is replayed once a full commit brings back the page it went under, with its own title", async () => {
    framed("/deck/a", "deck");
    framed("/deck/b", "deck");
    framed("/stage", "stage");
    await navigate("/deck/a");
    await navigate("/deck/b");
    expect(shown()).toBe("/deck/b patched");

    await navigate("/stage");
    await navigate("/deck/a");
    expect(document.title).toBe("/deck/a");
    await navigate("/deck/b");

    expect(fetchCountOf("/deck/b")).toBe(1);
    expect(fetchCountOf("/deck/a")).toBe(1);
    expect(shown()).toBe("/deck/b patched");
    expect(frameShown()).toBe("deck");
    expect(document.title).toBe("/deck/b patched");
    expect(document.head.querySelectorAll("title").length).toBe(1);
    expect(window.location.pathname).toBe("/deck/b");
    expect(globalThis.__AKAN_RSC_IS_FROM_CACHE__?.()).toBe(true);
  });

  test("a move back to the page a patch lies over ends with the address of that page", async () => {
    framed("/shelf/a", "shelf");
    framed("/shelf/b", "shelf");
    await navigate("/shelf/a");
    await navigate("/shelf/b");
    expect(shown()).toBe("/shelf/b patched");
    const ends: string[] = [];
    const unsubscribe = PendingNavigation.subscribe(() => {
      if (!PendingNavigation.entry()) ends.push(window.location.pathname);
    });

    await navigate("/shelf/a");
    await waitFor(() => shown() === "/shelf/a");
    unsubscribe();

    expect(shown()).toBe("/shelf/a");
    expect(fetchCountOf("/shelf/a")).toBe(1);
    expect(ends).toEqual(["/shelf/a"]);
  });

  test("a page laid as a patch is read again alone when it is shown again a while later", async () => {
    framed("/drawer/a", "drawer");
    framed("/drawer/b", "drawer");
    framed("/drawer/c", "drawer");
    await navigate("/drawer/a");
    await navigate("/drawer/b");
    await navigate("/drawer/c");
    served.set("/drawer/b", (headers) => {
      const from = decodeAkanRouterState(headers.get(AKAN_RSC_CURRENT_STATE_HEADER));
      expect(from?.routeId).toBe("/drawer/c");
      return patchResponseOf("/drawer/b", stateOf("/drawer/b", "drawer layouts"), "/drawer/b anew");
    });
    await later(16_000, async () => {
      await navigate("/drawer/b");
      await waitFor(() => shown() === "/drawer/b anew");
    });
    expect(shown()).toBe("/drawer/b anew");
    expect(document.title).toBe("/drawer/b anew");
    expect(fetchCountOf("/drawer/b")).toBe(2);
    await navigate("/drawer/a");
    await navigate("/drawer/b");
    expect(shown()).toBe("/drawer/b anew");
    expect(fetchCountOf("/drawer/b")).toBe(2);
  });

  test.each<[string, (later: () => Promise<void>) => Promise<unknown>]>([
    ["read again alone", async (shownAgain) => await later(16_000, shownAgain)],
    ["asked for as a patch", async (moved) => await moved()],
  ])("a page %s as somebody else signs in is asked for as them, and not laid before", async (kind, ask) => {
    const at = `/${kind.replaceAll(" ", "-")}`;
    let who = "mina";
    for (const page of ["a", "b"]) framed(`${at}/${page}`, at);
    if (kind === "read again alone") await navigate(`${at}/b`);
    await navigate(`${at}/a`);
    const before = fetchCountOf(`${at}/b`);
    const answer = Promise.withResolvers<void>();
    served.set(`${at}/b`, async (headers) => {
      const text = `${who} at ${at}/b`;
      if (who === "mina") await answer.promise;
      const isPartial = headers.has(AKAN_RSC_CURRENT_STATE_HEADER);
      const state = stateOf(`${at}/b`, `${at} layouts`);
      return isPartial ? patchResponseOf(`${at}/b`, state, text) : wholeResponseOf(`${at}/b`, at, state, text);
    });
    globalThis.__AKAN_PAGE_ASKED__ = () => {
      const asker = who;
      return { people: asker, signOuts: 0, isFormers: () => who !== asker };
    };
    const drawn: (string | null | undefined)[] = [];
    try {
      await ask(async () => {
        let moving: Promise<void> | undefined;
        await act(async () => {
          moving = globalThis.__AKAN_RSC_NAVIGATE__?.(`${at}/b`);
          await sleep(30);
        });
        who = "joon";
        answer.resolve();
        await waitFor(() => drawn[drawn.push(shown()) - 1] === `joon at ${at}/b`);
        await act(async () => await moving);
      });
    } finally {
      globalThis.__AKAN_PAGE_ASKED__ = undefined;
    }
    expect(drawn.join()).not.toContain("mina");
    expect(fetchCountOf(`${at}/b`) - before).toBe(2);
    expect(window.location.pathname).toBe(`${at}/b`);
  });

  //? A document whose head holds a script has no route head, and is drawn from memory before the answer comes.
  test("a page read again alone needs no route head on screen: it brings the page it goes under", async () => {
    const state = stateOf("/porch/a", "porch layouts");
    served.set("/porch/a", () => wholeResponseOf("/porch/a", "porch", state, "/porch/a", { hasRouteHead: false }));
    framed("/porch/b", "porch", "other layouts");
    await navigate("/porch/a");
    await navigate("/porch/b");
    const answer = Promise.withResolvers<void>();
    served.set("/porch/a", async (headers) => {
      await answer.promise;
      return headers.has(AKAN_RSC_CURRENT_STATE_HEADER)
        ? patchResponseOf("/porch/a", stateOf("/porch/a", "other layouts"), "/porch/a anew")
        : wholeResponseOf("/porch/a", "porch", state, "/porch/a whole");
    });
    await later(16_000, async () => {
      await navigate("/porch/a");
      await waitFor(() => shown() === "/porch/a");
      await act(async () => answer.resolve());
      await waitFor(() => shown() !== "/porch/a");
    });
    expect(shown()).toBe("/porch/a anew");
    expect(fetchCountOf("/porch/a")).toBe(2);
  });

  test("a page read again alone by a newer build is laid once the texts of the parts already open are in", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "akan-rsc-client-late-"));
    const buildOf = (build: string, gate = "") => {
      const fileOf = (name: string) => path.join(dir, `lk-${build}-${name}.js`);
      const head = `export const lang = "lk"; export const table = ${JSON.stringify(fileOf("groups"))};`;
      const textsOf = (group: string) => JSON.stringify({ [group]: { title: { t: `${group} ${build}` } } });
      fs.writeFileSync(fileOf("base"), `${head} export const groups = ["base"]; export default ${textsOf("base")};`);
      fs.writeFileSync(
        fileOf("memo"),
        `${gate} ${head} export const groups = ["memo"]; export default ${textsOf("memo")};`,
      );
      fs.writeFileSync(
        fileOf("list"),
        `${head} export const late = ${JSON.stringify({ memoPart: [fileOf("memo")] })};`,
      );
      return `${fileOf("base")},${fileOf("list")}`;
    };
    const withTexts = (response: Response, url: string) => {
      response.headers.set(AKAN_RSC_DICTIONARY_HEADER, url);
      return response;
    };
    const titleOf = (group: string) => Translator.translateByLocale("lk", `${group}.title`);
    const [gate, asked] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    Object.assign(globalThis, { __lateGate: { asked: asked.resolve, opened: gate.promise } });
    const [first, second] = [buildOf("1"), buildOf("2", "__lateGate.asked(); await __lateGate.opened;")];
    const state = stateOf("/garret/a", "garret layouts");
    served.set("/garret/a", () => withTexts(wholeResponseOf("/garret/a", "garret", state), first));
    framed("/garret/b", "garret");
    TranslatorState.get().activeLocale = "lk";
    try {
      await navigate("/garret/a");
      const open = (globalThis as unknown as Record<string, (part: string) => Promise<void>>)[lateTextsGlobal];
      await open?.("memoPart");
      expect(titleOf("memo")).toBe("memo 1");
      await navigate("/garret/b");

      served.set("/garret/a", () => withTexts(patchResponseOf("/garret/a", state, "/garret/a anew"), second));
      await later(16_000, async () => {
        await navigate("/garret/a");
        await asked.promise;
        expect([shown(), titleOf("base")]).toEqual(["/garret/a", "base 1"]);
        await act(async () => gate.resolve());
        await waitFor(() => shown() === "/garret/a anew");
      });
      expect(shown()).toBe("/garret/a anew");
      expect([titleOf("base"), titleOf("memo")]).toEqual(["base 2", "memo 2"]);
      expect(fetchCountOf("/garret/a")).toBe(2);
    } finally {
      delete TranslatorState.get().activeLocale;
      Reflect.deleteProperty(globalThis, "__lateGate");
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a page read again behind itself is laid whole where the layouts do not hold for it any more", async () => {
    framed("/chest/a", "chest");
    framed("/chest/b", "chest");
    await navigate("/chest/a");
    await navigate("/chest/b");
    await navigate("/chest/a");
    framed("/chest/b", "chest", "other layouts");
    await later(16_000, async () => {
      await navigate("/chest/b");
      await waitFor(() => shown() === "/chest/b");
    });
    expect(shown()).toBe("/chest/b");
    expect(document.title).toBe("/chest/b");
  });

  test("a page is read again whole where a part of the layouts drawn last had failed", async () => {
    framed("/attic/a", "attic");
    await navigate("/attic/a");
    const failed = `9:E${JSON.stringify({ digest: "AKAN_RENDER_ERROR", name: "Error", message: "Boom" })}\n`;
    const broken = wholeResponseOf("/attic/b", "a broken attic", stateOf("/attic/b", "other layouts"));
    served.set("/attic/b", async () => new Response(`${await broken.text()}${failed}`, { headers: broken.headers }));
    await navigate("/attic/b");
    served.set("/attic/a", (headers) =>
      headers.has(AKAN_RSC_CURRENT_STATE_HEADER)
        ? patchResponseOf("/attic/a", stateOf("/attic/a", "other layouts"))
        : wholeResponseOf("/attic/a", "a mended attic", stateOf("/attic/a", "attic layouts")),
    );
    await later(16_000, async () => {
      await navigate("/attic/a");
      await waitFor(() => frameShown() !== "attic");
    });
    expect(frameShown()).toBe("a mended attic");
  });

  test("a page whose line breaks as it is read again behind itself stays as it was", async () => {
    framed("/safe/a", "safe");
    framed("/safe/b", "safe");
    await navigate("/safe/a");
    await navigate("/safe/b");
    await navigate("/safe/a");
    served.set("/safe/b", () => Promise.reject(new TypeError("Failed to fetch")));
    const warn = spyOn(console, "warn").mockImplementation(() => undefined);
    await later(16_000, async () => {
      await navigate("/safe/b");
      await waitFor(() => warn.mock.calls.length > 0);
    });
    warn.mockRestore();
    expect(shown()).toBe("/safe/b patched");
    expect(sentRouterStateFor("/safe/b")).toBe(false);
  });

  test("a patch cached under one fragment of a page is replayed for another fragment of it", async () => {
    framed("/sec/a", "sec");
    framed("/sec/b", "sec");
    framed("/sec-off", "secoff");
    await navigate("/sec/a");
    await navigate("/sec/b#one");
    expect(shown()).toBe("/sec/b patched");
    await navigate("/sec-off");
    await navigate("/sec/a");

    await navigate("/sec/b#two");

    expect(fetchCountOf("/sec/b")).toBe(1);
    expect(shown()).toBe("/sec/b patched");
    expect(document.title).toBe("/sec/b patched");
    expect(window.location.hash).toBe("#two");
    expect(globalThis.__AKAN_RSC_IS_FROM_CACHE__?.()).toBe(true);
  });

  const lateRow = (digest: string) => ({
    digest,
    name: "Error",
    message: "late",
    stack: [],
    env: "Server",
    owner: null,
  });
  const servedWithLateRows = (base: string, rows: object[], whole?: () => Response) => {
    let release = () => {};
    framed(`/${base}/a`, base);
    framed(`/${base}/off`, `${base}off`);
    served.set(`/${base}/b`, (headers) => {
      const state = stateOf(`/${base}/b`, `${base} layouts`);
      if (!headers.has(AKAN_RSC_CURRENT_ROUTE_HEADER)) return whole?.() ?? wholeResponseOf(`/${base}/b`, base, state);
      if (fetchCountOf(`/${base}/b`) > 1) return patchResponseOf(`/${base}/b`, state);
      const encoder = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(encoder.encode(flight(`/${base}/b patched`)));
          await new Promise<void>((resolve) => (release = resolve));
          controller.enqueue(encoder.encode(rows.map((row, i) => `${i + 1}:E${JSON.stringify(row)}\n`).join("")));
          controller.close();
        },
      });
      return new Response(body, { headers: patchResponseOf(`/${base}/b`, state).headers });
    });
    return () => release();
  };
  const requestsOf = (pathname: string) =>
    fetched.filter((request) => request.pathname === pathname).map(({ sentRouterState }) => sentRouterState);

  test("a redirect a patch's stream carries after it was laid is followed, through the whole page's render", async () => {
    const redirect = lateRow("AKAN_REDIRECT;replace;307;%2Flrd%2Flogin");
    const release = servedWithLateRows("lrd", [redirect], preStreamRedirectTo("/lrd/login"));
    await navigate("/lrd/a");
    await navigate("/lrd/b");
    expect(shown()).toBe("/lrd/b patched");

    await act(async () => release());
    await waitFor(() => shown() === "/lrd/login");

    expect(window.location.pathname).toBe("/lrd/login");
    expect(requestsOf("/lrd/b")).toEqual([true, false]);
  });

  test("errors a patch's stream carries after it was laid load the whole page once", async () => {
    const release = servedWithLateRows("ler", [lateRow("5c6d7e8f"), lateRow("6d7e8f90")]);
    await navigate("/ler/a");
    await navigate("/ler/b");
    expect(shown()).toBe("/ler/b patched");

    await act(async () => release());
    await waitFor(() => shown() === "/ler/b");

    expect(window.location.pathname).toBe("/ler/b");
    expect(requestsOf("/ler/b")).toEqual([true, false]);
  });

  test("a redirect a patch's stream carries after a shallow change of its query is still followed", async () => {
    const redirect = lateRow("AKAN_REDIRECT;replace;307;%2Flsh%2Flogin");
    const release = servedWithLateRows("lsh", [redirect], preStreamRedirectTo("/lsh/login"));
    await navigate("/lsh/a");
    await navigate("/lsh/b");
    await navigate("/lsh/b?tab=2", { shallow: true });

    await act(async () => release());
    await waitFor(() => shown() === "/lsh/login");

    expect(window.location.pathname).toBe("/lsh/login");
    expect(requestsOf("/lsh/b")).toEqual([true, false]);
  });

  test("a redirect a patch's stream carries while a pressed page loads is followed once that page is given up", async () => {
    const redirect = lateRow("AKAN_REDIRECT;replace;307;%2Flgu%2Flogin");
    const release = servedWithLateRows("lgu", [redirect], preStreamRedirectTo("/lgu/login"));
    await navigate("/lgu/a");
    await navigate("/lgu/b");
    served.set("/lgu/slow", () => new Promise<Response>(() => undefined));
    await act(async () => {
      void globalThis.__AKAN_RSC_NAVIGATE__?.("/lgu/slow");
      release();
      await sleep(20);
    });
    expect([shown(), requestsOf("/lgu/b")]).toEqual(["/lgu/b patched", [true]]);

    await act(async () => PendingNavigation.entry()?.drop?.());
    await waitFor(() => shown() === "/lgu/login");

    expect(window.location.pathname).toBe("/lgu/login");
  });

  test("a redirect a patch's stream carries after it was laid moves nothing while a document load takes over", async () => {
    const redirect = lateRow("AKAN_REDIRECT;replace;307;%2Fldf%2Flogin");
    const release = servedWithLateRows("ldf", [redirect], preStreamRedirectTo("/ldf/login"));
    served.set("/ldf/broken", () => new Response("down", { status: 500 }));
    const assign = spyOn(window.location, "assign").mockImplementation(() => undefined);
    const warn = spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      await navigate("/ldf/a");
      await navigate("/ldf/b");
      await navigate("/ldf/broken");
      expect(assign).toHaveBeenCalledWith(`${origin}/ldf/broken`);

      await act(async () => {
        release();
        await sleep(10);
      });

      expect(requestsOf("/ldf/b")).toEqual([true]);
      expect(window.location.pathname).toBe("/ldf/b");
    } finally {
      assign.mockRestore();
      warn.mockRestore();
    }
  });

  test("React's dev-only error row a patch's stream carries after it was laid reloads nothing", async () => {
    const release = servedWithLateRows("ldb", [lateRow("")]);
    await navigate("/ldb/a");
    await navigate("/ldb/b");

    await act(async () => {
      release();
      await sleep(10);
    });

    expect(requestsOf("/ldb/b")).toEqual([true]);
    expect(shown()).toBe("/ldb/b patched");
  });

  test("a redirect a replayed patch's stream carries after it was laid again is followed", async () => {
    const redirect = lateRow("AKAN_REDIRECT;replace;307;%2Flrp%2Flogin");
    const release = servedWithLateRows("lrp", [redirect], preStreamRedirectTo("/lrp/login"));
    await navigate("/lrp/a");
    await navigate("/lrp/b");
    await navigate("/lrp/off");
    await navigate("/lrp/a");
    await navigate("/lrp/b");
    expect(requestsOf("/lrp/b")).toEqual([true]);

    await act(async () => release());
    await waitFor(() => shown() === "/lrp/login");

    expect(window.location.pathname).toBe("/lrp/login");
  });

  test.each([
    ["a server error", "lse", "5c6d7e8f"],
    ["a redirect", "lsr", "AKAN_REDIRECT;replace;307;%2Flogin"],
  ])(
    "a patch whose stream carried %s after a newer page replaced it moves nothing, and is not replayed",
    async (_, base, digest) => {
      const release = servedWithLateRows(base, [lateRow(digest)]);
      await navigate(`/${base}/a`);
      await navigate(`/${base}/b`);
      await navigate(`/${base}/off`);

      await act(async () => {
        release();
        await sleep(10);
      });
      expect(window.location.pathname).toBe(`/${base}/off`);
      expect(fetchCountOf(`/${base}/off`)).toBe(1);
      await navigate(`/${base}/a`);
      await navigate(`/${base}/b`);

      expect(requestsOf(`/${base}/b`)).toEqual([true, true]);
      expect(shown()).toBe(`/${base}/b patched`);
    },
  );

  test("a patch laid on a patch is replayed straight under its base, and the next request names it", async () => {
    framed("/ch/a", "ch");
    framed("/ch/b", "ch");
    framed("/ch/c", "ch");
    framed("/ch/d", "ch");
    framed("/cho", "cho");
    await navigate("/ch/a");
    await navigate("/ch/b");
    await navigate("/ch/c");
    await navigate("/cho");
    await navigate("/ch/a");
    await navigate("/ch/c");
    expect(fetchCountOf("/ch/c")).toBe(1);
    expect(shown()).toBe("/ch/c patched");
    expect(frameShown()).toBe("ch");
    let sentFrom: AkanRouterStateV1 | null = null;
    const inner = served.get("/ch/d");
    served.set("/ch/d", (headers) => {
      sentFrom = decodeAkanRouterState(headers.get(AKAN_RSC_CURRENT_STATE_HEADER));
      return inner?.(headers) ?? responseOf("x");
    });

    await navigate("/ch/d");

    expect((sentFrom as AkanRouterStateV1 | null)?.href).toBe(`${origin}/ch/c`);
    expect((sentFrom as AkanRouterStateV1 | null)?.headKey).toBe("ch layouts");
    expect(shown()).toBe("/ch/d patched");
    expect(document.head.querySelectorAll("title").length).toBe(1);
  });

  test("a page laid as a patch is shown again by Back from a page with other layouts, without asking", async () => {
    framed("/suite/a", "suite");
    framed("/suite/b", "suite");
    framed("/pane", "pane");
    await navigate("/suite/a");
    await navigate("/suite/b");
    await navigate("/pane");
    expect(frameShown()).toBe("pane");

    await back("/suite/b patched");

    expect(shown()).toBe("/suite/b patched");
    expect(frameShown()).toBe("suite");
    expect(document.title).toBe("/suite/b patched");
    expect(document.head.querySelectorAll("title").length).toBe(1);
    expect(fetchCountOf("/suite/b")).toBe(1);
    expect(fetchCountOf("/suite/a")).toBe(1);
  });

  test("a not-found view in between keeps the patches of the page before it", async () => {
    framed("/shed/a", "shed");
    framed("/shed/b", "shed");
    served.set("/shed/gone", notFoundViewOf("shed missing"));
    await navigate("/shed/a");
    await navigate("/shed/b");
    await navigate("/shed/gone");
    expect(shown()).toBe("shed missing");

    await navigate("/shed/a");
    await navigate("/shed/b");

    expect(fetchCountOf("/shed/b")).toBe(1);
    expect(shown()).toBe("/shed/b patched");
  });

  test.each([
    ["route group", "/account/login", "/account/signup", "guest", "/account/settings", "member"],
    ["locale", "/en/guide/a", "/en/guide/b", "en", "/ko/guide/a", "ko"],
  ])(
    "a patch is never laid under another %s's layouts at the same segment keys",
    async (_, base, sibling, frame, other, otherFrame) => {
      framed(base, frame);
      framed(sibling, frame);
      framed(other, otherFrame);
      await navigate(base);
      await navigate(sibling);
      await navigate(other);
      expect(frameShown()).toBe(otherFrame);
      await navigate(base);
      await navigate(sibling);
      expect(fetchCountOf(sibling)).toBe(1);

      await navigate(other);
      await navigate(sibling);

      expect(fetchCountOf(sibling)).toBe(2);
      expect(shown()).toBe(sibling);
      expect(frameShown()).toBe(frame);
      expect(document.title).toBe(sibling);
    },
  );

  test("a page rendered again with other layouts after it left the full cache takes none of the patches laid under it", async () => {
    framed("/hall/a", "hall", "hall v1");
    framed("/hall/b", "hall", "hall v1");
    framed("/porch", "porch");
    await navigate("/hall/a");
    await navigate("/hall/b");
    await navigate("/porch");
    await navigate("/hall/a");
    await navigate("/hall/b");
    expect(fetchCountOf("/hall/b")).toBe(1);

    for (let index = 0; index < 16; index += 1) await navigate(`/corridor/${index}`);
    framed("/hall/a", "hall", "hall v2");
    framed("/hall/b", "hall", "hall v2");
    await navigate("/hall/a");
    expect(fetchCountOf("/hall/a")).toBe(2);
    await navigate("/hall/b");

    expect(fetchCountOf("/hall/b")).toBe(2);
    expect(sentRouterStateFor("/hall/b")).toBe(true);
    expect(shown()).toBe("/hall/b patched");
  });

  test("an HMR refresh drops the patches cached before it", async () => {
    framed("/loft/a", "loft");
    framed("/loft/b", "loft");
    framed("/roof", "roof");
    await navigate("/loft/a");
    await navigate("/loft/b");
    await navigate("/roof");
    await navigate("/loft/a");
    await navigate("/loft/b");
    expect(fetchCountOf("/loft/b")).toBe(1);
    await navigate("/roof");

    await act(async () => {
      globalThis.__AKAN_RSC_CLEAR_CACHE__?.();
      await globalThis.__AKAN_RSC_REFRESH__?.({ buildId: 4 });
    });
    await navigate("/loft/a");
    await navigate("/loft/b");

    expect(fetchCountOf("/loft/a")).toBe(2);
    expect(fetchCountOf("/loft/b")).toBe(2);
    expect(shown()).toBe("/loft/b patched");
  });

  test("clearing the navigation cache with the base on screen drops the patches laid under it", async () => {
    framed("/p1/a", "p1");
    framed("/p1/b", "p1");
    framed("/p1o", "p1o");
    await navigate("/p1/a");
    await navigate("/p1/b");
    await navigate("/p1o");
    await navigate("/p1/a");

    await act(async () => {
      globalThis.__AKAN_RSC_CLEAR_CACHE__?.();
    });
    await navigate("/p1/b");

    expect(fetchCountOf("/p1/b")).toBe(2);
  });

  test("a patch reached through a redirect is replayed for the page it landed on, and the redirect asked again", async () => {
    framed("/mill/a", "mill");
    framed("/mill/new", "mill");
    framed("/yard", "yard");
    served.set("/mill/old", preStreamRedirectTo("/mill/new"));
    await navigate("/mill/a");
    await navigate("/mill/old");
    await waitFor(() => window.location.pathname === "/mill/new");
    expect(shown()).toBe("/mill/new patched");
    await navigate("/yard");
    await navigate("/mill/a");

    await navigate("/mill/old");
    await waitFor(() => window.location.pathname === "/mill/new");

    expect(fetchCountOf("/mill/old")).toBe(2);
    expect(fetchCountOf("/mill/new")).toBe(1);
    expect(shown()).toBe("/mill/new patched");
    expect(document.title).toBe("/mill/new patched");
  });

  test("a page the server now redirects is asked again, never replayed from the patch it had", async () => {
    framed("/rv/a", "rv");
    framed("/rv/b", "rv");
    framed("/rvo", "rvo");
    framed("/rv/login", "rvo");
    await navigate("/rv/a");
    await navigate("/rv/b");
    await navigate("/rvo");
    served.set("/rv/b", preStreamRedirectTo("/rv/login"));
    await navigate("/rv/b");
    await waitFor(() => window.location.pathname === "/rv/login");
    await navigate("/rv/a");

    await navigate("/rv/b");

    expect(fetchCountOf("/rv/b")).toBe(3);
  });

  test("a page the server now answers not-found is asked again, never replayed from the patch it had", async () => {
    framed("/nf/a", "nf");
    framed("/nf/b", "nf");
    framed("/nfo", "nfo");
    await navigate("/nf/a");
    await navigate("/nf/b");
    await navigate("/nfo");
    served.set("/nf/b", notFoundViewOf("nf gone"));
    await navigate("/nf/b");
    await navigate("/nf/a");

    await navigate("/nf/b");

    expect(fetchCountOf("/nf/b")).toBe(3);
    expect(shown()).toBe("nf gone");
  });

  test("a page committed without router state names none for the next request, which renders whole at once", async () => {
    framed("/bare/a", "bare");
    framed("/bare/b", "bare");
    served.set("/plain", () => responseOf("plain"));
    await navigate("/bare/a");
    await navigate("/plain");

    await navigate("/bare/b");

    expect(fetchCountOf("/bare/b")).toBe(1);
    expect(sentRouterStateFor("/bare/b")).toBe(false);
    expect(shown()).toBe("/bare/b");
    expect(frameShown()).toBe("bare");
  });

  describe("with a prefetch", () => {
    const prefetch = async (href: string) => {
      await act(async () => {
        globalThis.__AKAN_RSC_PREFETCH__?.(href);
        await sleep(10);
      });
    };
    const prefetchCountOf = (pathname: string) =>
      fetched.filter((request) => request.pathname === pathname && request.prefetch).length;
    const navigationCountOf = (pathname: string) =>
      fetched.filter((request) => request.pathname === pathname && !request.prefetch).length;

    test("a sibling prefetched under the page on screen commits as a patch, asking nothing more", async () => {
      framed("/den/a", "den");
      framed("/den/b", "den");
      await navigate("/den/a");
      await prefetch("/den/b");

      await navigate("/den/b");

      expect(prefetchCountOf("/den/b")).toBe(1);
      expect(navigationCountOf("/den/b")).toBe(0);
      expect(shown()).toBe("/den/b patched");
      expect(frameShown()).toBe("den");
      expect(document.title).toBe("/den/b patched");
      expect(globalThis.__AKAN_RSC_IS_FROM_CACHE__?.()).toBe(false);
    });

    test("a sibling prefetched a while before the click commits as a replay its data readers refetch", async () => {
      framed("/frs/a", "frs");
      framed("/frs/b", "frs");
      await navigate("/frs/a");
      await prefetch("/frs/b");

      const now = Date.now();
      const clock = spyOn(Date, "now").mockImplementation(() => now + 6_000);
      try {
        await navigate("/frs/b");
      } finally {
        clock.mockRestore();
      }

      expect(navigationCountOf("/frs/b")).toBe(0);
      expect(shown()).toBe("/frs/b patched");
      expect(globalThis.__AKAN_RSC_IS_FROM_CACHE__?.()).toBe(true);
    });

    test("a prefetched patch is never laid under the page a full navigation put on screen since", async () => {
      framed("/inn/en/a", "en");
      framed("/inn/en/b", "en");
      framed("/inn/ko/a", "ko");
      await navigate("/inn/en/a");
      await prefetch("/inn/en/b");
      await navigate("/inn/ko/a");

      await navigate("/inn/en/b");

      expect(navigationCountOf("/inn/en/b")).toBe(1);
      expect(shown()).toBe("/inn/en/b");
      expect(frameShown()).toBe("en");
    });

    test("a whole page prefetched before a full navigation is still taken by the click", async () => {
      framed("/hw/a", "hw");
      framed("/hw/b", "hwb");
      framed("/hw/x", "hwx");
      await navigate("/hw/a");
      await prefetch("/hw/b");
      await navigate("/hw/x");

      await navigate("/hw/b");

      expect(prefetchCountOf("/hw/b")).toBe(1);
      expect(navigationCountOf("/hw/b")).toBe(0);
      expect(shown()).toBe("/hw/b");
      expect(frameShown()).toBe("hwb");
    });

    test("a patch still loading when a full navigation changes the page under it is cut, and the click asks again", async () => {
      framed("/fl/a", "fl");
      framed("/fl/x", "flx");
      frames.set("/fl/b", { frame: "fl", headKey: "fl layouts" });
      let release = () => {};
      served.set("/fl/b", (headers) => {
        const state = stateOf("/fl/b", "fl layouts");
        if (headers.get(AKAN_RSC_PREFETCH_HEADER) !== "1") return wholeResponseOf("/fl/b", "fl", state);
        const body = new ReadableStream<Uint8Array>({
          async start(controller) {
            controller.enqueue(new TextEncoder().encode(flight("/fl/b patched")));
            await new Promise<void>((resolve) => (release = resolve));
            controller.close();
          },
        });
        return new Response(body, { headers: patchResponseOf("/fl/b", state).headers });
      });
      await navigate("/fl/a");
      await prefetch("/fl/b");
      await navigate("/fl/x");

      await navigate("/fl/b");

      const prefetchSignal = fetched.find((request) => request.pathname === "/fl/b" && request.prefetch)?.signal;
      expect(prefetchSignal?.aborted).toBe(true);
      expect(navigationCountOf("/fl/b")).toBe(1);
      expect(shown()).toBe("/fl/b");
      release();
    });

    test("a sibling prefetched again after a full navigation is asked for under the page now on screen", async () => {
      framed("/pub/a", "pub");
      framed("/pub/b", "pub");
      framed("/pier", "pier");
      await navigate("/pub/a");
      await prefetch("/pub/b");
      await navigate("/pier");
      await prefetch("/pub/b");

      await navigate("/pub/b");

      expect(prefetchCountOf("/pub/b")).toBe(2);
      expect(navigationCountOf("/pub/b")).toBe(0);
      expect(shown()).toBe("/pub/b");
      expect(frameShown()).toBe("pub");
    });

    test("a page the patch cache would replay is not prefetched", async () => {
      framed("/cab/a", "cab");
      framed("/cab/b", "cab");
      framed("/lot", "lot");
      await navigate("/cab/a");
      await navigate("/cab/b");
      await navigate("/lot");
      await navigate("/cab/a");
      await prefetch("/cab/b");

      await navigate("/cab/b");

      expect(prefetchCountOf("/cab/b")).toBe(0);
      expect(navigationCountOf("/cab/b")).toBe(1);
      expect(shown()).toBe("/cab/b patched");
    });

    test("a page whose patch was cached under another fragment is not prefetched", async () => {
      framed("/frg/a", "frg");
      framed("/frg/b", "frg");
      framed("/frg-off", "frgoff");
      await navigate("/frg/a");
      await navigate("/frg/b#one");
      await navigate("/frg-off");
      await navigate("/frg/a");

      await prefetch("/frg/b#two");

      expect(prefetchCountOf("/frg/b")).toBe(0);
    });

    test("a page that opts out of prefetching is asked once, not again under each page put on screen", async () => {
      framed("/opt/a", "opt");
      framed("/opt/x", "optx");
      served.set("/opt/stats", (headers) =>
        headers.get(AKAN_RSC_PREFETCH_HEADER) === "1"
          ? new Response(null, { status: 204 })
          : wholeResponseOf("/opt/stats", "opt", stateOf("/opt/stats", "opt layouts")),
      );
      await navigate("/opt/a");
      await prefetch("/opt/stats");
      await navigate("/opt/x");
      await prefetch("/opt/stats");

      await navigate("/opt/stats");

      expect(prefetchCountOf("/opt/stats")).toBe(1);
      expect(navigationCountOf("/opt/stats")).toBe(1);
      expect(shown()).toBe("/opt/stats");
    });

    test("a page whose cached patch went under another full commit is still prefetched", async () => {
      framed("/oth/a", "oth");
      framed("/oth/b", "oth");
      framed("/oth/x", "othx");
      await navigate("/oth/a");
      await navigate("/oth/b");
      await navigate("/oth/x");

      await prefetch("/oth/b");

      expect(prefetchCountOf("/oth/b")).toBe(1);
    });

    test("a page whose cached patch keeps a layout the page on screen lacks is still prefetched", async () => {
      const deep = (pathname: string) => stateOf(pathname, "gd layouts", ["/gd"]);
      const nested = (pathname: string) => ["$", "$L1", null, { segmentKey: "slot:layout:/gd:2", children: pathname }];
      const fromGuide = (headers: Headers) =>
        decodeAkanRouterState(headers.get(AKAN_RSC_CURRENT_STATE_HEADER))?.segments[1]?.key === "layout:/gd";
      served.set("/gd/x", () => wholeResponseOf("/gd/x", "gd", deep("/gd/x"), nested("/gd/x")));
      served.set("/gd/y", (headers) =>
        fromGuide(headers)
          ? patchResponseOf("/gd/y", deep("/gd/y"))
          : wholeResponseOf("/gd/y", "gd", deep("/gd/y"), nested("/gd/y")),
      );
      served.set("/gd-other", () => patchResponseOf("/gd-other", stateOf("/gd-other", "gd layouts")));
      await navigate("/gd/x");
      await navigate("/gd/y");
      expect(shown()).toBe("/gd/y patched");
      await navigate("/gd-other");
      expect(shown()).toBe("/gd-other patched");

      await prefetch("/gd/y");
      await navigate("/gd/y");

      expect(prefetchCountOf("/gd/y")).toBe(1);
      expect(navigationCountOf("/gd/y")).toBe(1);
      expect(shown()).toBe("/gd/y");
    });
  });
});

describe("rscClient newly mounted route level", () => {
  const encoder = new TextEncoder();
  const stateOf = (pathname: string, layout: string): AkanRouterStateV1 => ({
    version: 1,
    href: `${origin}${pathname}`,
    routeId: pathname,
    segments: [
      { key: "root", path: "/", kind: "root-layout" },
      { key: `layout:${layout}`, path: layout, kind: "layout" },
      { key: `page:${pathname}`, path: pathname, kind: "page" },
    ],
  });
  const headersOf = (state: AkanRouterStateV1) => ({
    "Content-Type": "text/x-component",
    [AKAN_RSC_RESPONSE_STATE_HEADER]: encodeAkanRouterState(state),
  });
  const documentRowOf = (main: unknown) =>
    `0:${JSON.stringify([
      "$",
      "html",
      null,
      {
        children: [
          ["$", "head", "h", {}],
          ["$", "body", "b", { children: ["$", "main", null, { children: main }] }],
        ],
      },
    ])}\n`;
  //? `<section>` replaces the text under `<main>`, so the level's boundary inside it mounts showing its null fallback.
  const levelOf = (pathname: string, layout: string, streamed: () => Promise<unknown>) => () => {
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const boundary = ["$", "$Sreact.suspense", null, { fallback: null, children: "$L1" }];
        controller.enqueue(encoder.encode(documentRowOf(["$", "section", null, { children: boundary }])));
        await streamed();
        controller.enqueue(encoder.encode(`1:${JSON.stringify(pathname)}\n`));
        controller.close();
      },
    });
    return new Response(stream, { headers: headersOf(stateOf(pathname, layout)) });
  };
  const leaveFor = async (pathname: string, layout: string) => {
    served.set(pathname, () => new Response(rowOf(pathname), { headers: headersOf(stateOf(pathname, layout)) }));
    await navigate(pathname);
    expect(shown()).toBe(pathname);
  };

  test("a navigation into another layout commits once the new level streams in, never showing it blank", async () => {
    await leaveFor("/levels/a", "(a)");
    served.set(
      "/levels/b",
      levelOf("/levels/b", "(b)", () => sleep(30)),
    );

    await navigate("/levels/b");

    expect(window.location.pathname).toBe("/levels/b");
    expect(shown()).toBe("/levels/b");
  });

  test("the wait is capped, so a level still streaming commits blank and fills in when its rows land", async () => {
    await leaveFor("/levels/c", "(a)");
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    served.set(
      "/levels/d",
      levelOf("/levels/d", "(d)", () => held),
    );

    await navigate("/levels/d");

    expect(window.location.pathname).toBe("/levels/d");
    expect(shown()).toBe("");
    await act(async () => release());
    await waitFor(() => shown() === "/levels/d");
    expect(shown()).toBe("/levels/d");
  });
});

describe("rscClient pending navigation", () => {
  const heldPage = (text: string) => {
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    return { serve: () => held.then(() => responseOf(text)), release: () => release() };
  };
  const start = async (href: string) => {
    let settled: Promise<void> | undefined;
    await act(async () => {
      settled = globalThis.__AKAN_RSC_NAVIGATE__?.(href)?.catch(() => undefined);
      await sleep(5);
    });
    return { settled };
  };

  test("a navigation is pending from its start until its page is drawn", async () => {
    const page = heldPage("/pending/a");
    served.set("/pending/a", page.serve);

    await start("/pending/a");
    expect(PendingNavigation.get()).toBe(`${origin}/pending/a`);
    expect(shown()).not.toBe("/pending/a");
    let shownAsItEnded: string | null | undefined;
    const unsubscribe = PendingNavigation.subscribe(() => {
      if (!PendingNavigation.get()) shownAsItEnded = shown();
    });

    await act(async () => page.release());
    await waitFor(() => shown() === "/pending/a");
    unsubscribe();
    expect(PendingNavigation.get()).toBeNull();
    expect(shownAsItEnded).toBe("/pending/a");
  });

  test("a navigation names the page it leaves, and the one Back starts is marked a traversal", async () => {
    await navigate("/pending/left");
    await waitFor(() => shown() === "/pending/left");
    const page = heldPage("/pending/pressed");
    served.set("/pending/pressed", page.serve);

    await start("/pending/pressed");
    expect(PendingNavigation.entry()).toMatchObject({ from: `${origin}/pending/left`, traversal: false, waits: true });
    await act(async () => page.release());
    await waitFor(() => shown() === "/pending/pressed");

    const traversals: boolean[] = [];
    const unsubscribe = PendingNavigation.subscribe(() => {
      const entry = PendingNavigation.entry();
      if (entry) traversals.push(entry.traversal);
    });
    await act(async () => window.history.back());
    await waitFor(() => shown() === "/pending/left");
    unsubscribe();
    expect(traversals.length).toBeGreaterThan(0);
    expect(traversals).not.toContain(false);
  });

  test("a navigation another one overtook leaves the later one pending, and ends nothing when it settles", async () => {
    const slow = heldPage("/pending/slow");
    const next = heldPage("/pending/next");
    served.set("/pending/slow", slow.serve);
    served.set("/pending/next", next.serve);

    await start("/pending/slow");
    await start("/pending/next");
    expect(PendingNavigation.get()).toBe(`${origin}/pending/next`);
    await act(async () => {
      slow.release();
      await sleep(10);
    });
    expect(PendingNavigation.get()).toBe(`${origin}/pending/next`);

    await act(async () => next.release());
    await waitFor(() => shown() === "/pending/next");
    expect(PendingNavigation.get()).toBeNull();
  });

  test("a redirect moves the pending location to where it leads", async () => {
    const landing = heldPage("/pending/landing");
    served.set("/pending/moved", preStreamRedirectTo("/pending/landing"));
    served.set("/pending/landing", landing.serve);

    await start("/pending/moved");
    expect(PendingNavigation.get()).toBe(`${origin}/pending/landing`);

    await act(async () => landing.release());
    await waitFor(() => shown() === "/pending/landing");
    expect(PendingNavigation.get()).toBeNull();
  });

  test("a refused route and a replay of the page on screen leave nothing pending", async () => {
    served.set("/pending/nowhere", bareNotFound);
    await (
      await start("/pending/nowhere")
    ).settled;
    expect(PendingNavigation.get()).toBeNull();

    await navigate("/pending/shown");
    await waitFor(() => shown() === "/pending/shown");
    await navigate("/pending/shown");
    expect(PendingNavigation.get()).toBeNull();
  });

  test("a page replayed from the client cache is never pending, though the navigation names its target", async () => {
    await navigate("/pending/seen");
    await navigate("/pending/other");
    const seen: [string | null, string | null][] = [];
    const unsubscribe = PendingNavigation.subscribe(() =>
      seen.push([PendingNavigation.get(), PendingNavigation.target()]),
    );

    await navigate("/pending/seen");
    await waitFor(() => shown() === "/pending/seen");
    unsubscribe();

    expect(fetchCountOf("/pending/seen")).toBe(1);
    expect(seen).toEqual([
      [null, `${origin}/pending/seen`],
      [null, null],
    ]);
  });

  test("a prefetch that has arrived is never pending, and one still loading is", async () => {
    const prefetch = async (href: string) => {
      await act(async () => {
        globalThis.__AKAN_RSC_PREFETCH__?.(href);
        await sleep(10);
      });
    };
    await navigate("/pending/list");
    await prefetch("/pending/ready");
    const seen: (string | null)[] = [];
    const unsubscribe = PendingNavigation.subscribe(() => seen.push(PendingNavigation.get()));
    await navigate("/pending/ready");
    await waitFor(() => shown() === "/pending/ready");
    unsubscribe();
    expect(fetchCountOf("/pending/ready")).toBe(1);
    expect(seen).toEqual([null, null]);

    const late = heldPage("/pending/late");
    served.set("/pending/late", late.serve);
    await prefetch("/pending/late");
    await start("/pending/late");
    expect(PendingNavigation.get()).toBe(`${origin}/pending/late`);

    await act(async () => late.release());
    await waitFor(() => shown() === "/pending/late");
    expect(fetchCountOf("/pending/late")).toBe(1);
    expect(PendingNavigation.get()).toBeNull();
  });

  test("a shallow change cuts the navigation loading, and ends its pending at once", async () => {
    await navigate("/pending/stay");
    await waitFor(() => shown() === "/pending/stay");
    const away = heldPage("/pending/away");
    served.set("/pending/away", away.serve);
    const { settled } = await start("/pending/away");
    expect(PendingNavigation.target()).toBe(`${origin}/pending/away`);

    await navigate("/pending/stay?tab=2", { shallow: true });
    expect(PendingNavigation.target()).toBeNull();

    await act(async () => {
      away.release();
      await settled;
    });
    expect(PendingNavigation.target()).toBeNull();
    expect(shown()).toBe("/pending/stay");
  });

  test("two moves in a row that each add to the address both land, the second shallow or not", async () => {
    const adding = (key: string, value: string) => {
      const url = new URL(router.getDestination().href, origin);
      url.searchParams.set(key, value);
      return `${url.pathname}${url.search}`;
    };
    for (const [path, shallow] of [
      ["/pending/find", false],
      ["/pending/search", true],
    ] as const) {
      await navigate(path);
      await waitFor(() => shown() === path);
      const entries = window.history.length;
      const first = heldPage(path);
      served.set(path, first.serve);
      const { settled } = await start(adding("sort", "new"));
      expect(window.location.search).toBe("");
      expect(router.getDestination()).toEqual({
        href: `${path}?sort=new`,
        pathname: path,
        path,
        searchParams: { sort: "new" },
      });
      served.set(path, () => responseOf(`${path} sorted`));
      await navigate(adding("peek", "3"), { shallow, replace: true });
      await act(async () => {
        first.release();
        await settled;
      });
      expect(window.location.search).toBe("?sort=new&peek=3");
      expect(shown()).toBe(`${path} sorted`);
      expect(router.getDestination().href).toBe(`${path}?sort=new&peek=3`);
      expect(readRscShallowQuery()).toBeNull();
      if (shallow) expect(window.history.length).toBe(entries + 1);
    }
  });

  test("the query a shallow change wrote over the page stays until the next page commits, and Back restores it", async () => {
    await navigate("/shallow/list");
    await waitFor(() => shown() === "/shallow/list");
    expect(readRscShallowQuery()).toBeNull();

    await navigate("/shallow/list?folder=a", { shallow: true });
    await navigate("/shallow/list?folder=b", { shallow: true });
    expect(readRscShallowQuery()).toEqual({ folder: "b" });
    await act(async () => window.history.back());
    await waitFor(() => readRscShallowQuery()?.folder === "a");
    await act(async () => window.history.back());
    await waitFor(() => readRscShallowQuery() === null);
    await act(async () => window.history.forward());
    await waitFor(() => readRscShallowQuery()?.folder === "a");

    const next = heldPage("/shallow/list");
    served.set("/shallow/list", next.serve);
    const { settled } = await start("/shallow/list?closed=1");
    expect(readRscShallowQuery()).toEqual({ folder: "a" });
    await act(async () => {
      next.release();
      await settled;
    });
    expect(readRscShallowQuery()).toBeNull();
  });

  test("a shallow change loads nothing, so it is never pending", async () => {
    await navigate("/pending/tabs");
    await waitFor(() => shown() === "/pending/tabs");
    const seen: (string | null)[] = [];
    const unsubscribe = PendingNavigation.subscribe(() => seen.push(PendingNavigation.get()));

    await navigate("/pending/tabs?tab=2", { shallow: true });
    unsubscribe();

    expect(seen).toEqual([]);
  });
});

describe("rscClient and the keyboard", () => {
  const pageOf = (title: string, body: string) => () =>
    new Response(
      `0:["$","html",null,{"children":[["$","head","h",{"children":["$","title",null,{"children":"${title}"}]}],["$","body","b",{"children":${body}}]]}]\n`,
      { headers: { "Content-Type": "text/x-component" } },
    );
  const heard: ShadowRoot[] = [];
  const said = () => heard.at(-1)?.textContent;
  const settle = async () =>
    await act(async () => {
      await sleep(150);
    });

  test("a page a move draws has the focus and is said, and Back gives the focus to the link pressed there", async () => {
    const { attachShadow } = Element.prototype;
    const shadows = spyOn(Element.prototype, "attachShadow").mockImplementation(function (this: Element, init) {
      const root = attachShadow.call(this, init);
      heard.push(root);
      return root;
    });
    //? The region is laid once, so one an earlier test laid is taken away first.
    for (const element of document.querySelectorAll("body > div")) element.remove();
    try {
      served.set("/shelf", pageOf("Shelf", '["$","nav",null,{"children":["$","a",null,{"href":"/shelf/1"}]}]'));
      served.set("/shelf/1", pageOf("Book", '["$","h1",null,{"children":"A book"}]'));
      await navigate("/shelf");
      await settle();
      document.querySelector("a")?.focus();

      await navigate("/shelf/1");
      await settle();
      expect(document.activeElement?.textContent).toBe("A book");
      expect(said()).toBe("Book");

      await act(async () => window.history.back());
      await waitFor(() => !!document.querySelector("a"));
      await settle();
      expect(document.activeElement).toBe(document.querySelector("a"));
      expect(said()).toBe("Shelf");
    } finally {
      shadows.mockRestore();
    }
  });

  test("a refresh and a query changed in place move no focus and say nothing", async () => {
    await navigate("/shelf");
    await settle();
    const region = heard.at(-1);
    document.querySelector("a")?.focus();
    await navigate("/shelf?peek=1", { shallow: true });
    await refresh();
    await settle();
    expect(document.activeElement).toBe(document.querySelector("a"));
    expect(region?.textContent).toBe("");
  });
});
