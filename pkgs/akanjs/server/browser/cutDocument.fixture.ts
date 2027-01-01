import "../../test/registerDom";
import { afterAll, beforeAll, type Mock, spyOn } from "bun:test";
import { TransformStream } from "node:stream/web";
import { act } from "react";
import type { InlineRscChunk } from "../shared/ssrInlineScripts";

const origin = "http://localhost";
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The page of `/orders` as its document brought it before the line broke: a shell with a placeholder in it. */
export class CutDocument {
  static readonly fetched: string[] = [];
  /** Set to keep answers back, until it settles. */
  static held: Promise<void> | undefined;
  static #readyState: Mock<() => DocumentReadyState> | undefined;

  static shown() {
    return document.querySelector("main")?.textContent;
  }

  static async settle() {
    await act(async () => void (await sleep(30)));
  }

  static async lineReturnsAfter(ms: number) {
    const now = Date.now();
    const clock = spyOn(Date, "now").mockImplementation(() => now + ms);
    try {
      await act(async () => void window.dispatchEvent(new Event("online")));
      await CutDocument.settle();
    } finally {
      clock.mockRestore();
    }
  }

  /** The rest of the document, on a line that was never lost: its rows, and its HTML as React's `$RC` lays it. */
  static async goesOn() {
    await act(async () => {
      globalThis.__RSC_PUSH__?.(1, '1:"and its late orders"\n');
      globalThis.__RSC_CLOSE__?.();
      const template = document.getElementById("B:0");
      const boundary = template?.previousSibling as (Comment & { _reactRetry?: () => void }) | null;
      template?.nextSibling?.remove();
      template?.replaceWith("and its late orders");
      if (boundary) boundary.data = "$";
      boundary?._reactRetry?.();
    });
    await CutDocument.settle();
  }

  static use(): void {
    beforeAll(async () => {
      Object.assign(process.env, {
        AKAN_PUBLIC_APP_NAME: "test",
        AKAN_PUBLIC_REPO_NAME: "akanjs",
        AKAN_PUBLIC_SERVE_DOMAIN: "akanjs.com",
        AKAN_BUNDLE_COMMAND: "build",
      });
      (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL(`${origin}/orders`);
      //? A document that broke off goes on reading so in Chromium and in WebKit.
      CutDocument.#readyState = spyOn(document, "readyState", "get").mockReturnValue("loading");
      const waiting = '["shell ",["$","$Sreact.suspense","s",{"fallback":"loading","children":"$L1"}]]';
      Object.assign(globalThis, {
        //? happy-dom swaps in a TransformStream of its own, which the runtime's ReadableStream refuses to pipe through.
        TransformStream,
        __webpack_require__: Object.assign(() => ({}), { u: () => "" }),
        __webpack_chunk_load__: async () => undefined,
        __RSC_CHUNKS__: [[1, CutDocument.#rowsOf(waiting)]] satisfies InlineRscChunk[],
        __RSC_CLOSED__: false,
        fetch: CutDocument.#answer,
      });
      document.documentElement.innerHTML =
        '<head></head><body><main>shell <!--$?--><template id="B:0"></template>loading<!--/$--></main></body>';
      await act(async () => {
        await import("./rscClient");
      });
      await CutDocument.settle();
    });
    afterAll(() => {
      CutDocument.#readyState?.mockRestore();
      delete process.env.AKAN_BUNDLE_COMMAND;
    });
  }

  static readonly #answer = async (input: string | URL, init?: RequestInit) => {
    const { pathname } = new URL(new URL(String(input)).searchParams.get("url") ?? "/", origin);
    CutDocument.fetched.push(pathname);
    const calledOff = new Promise<never>((_, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
    });
    if (CutDocument.held) await Promise.race([CutDocument.held, calledOff]);
    const main = pathname === "/orders" ? '"shell and its orders"' : `"${pathname}"`;
    return new Response(CutDocument.#rowsOf(main), { headers: { "Content-Type": "text/x-component" } });
  };

  static #rowsOf(main: string) {
    return `0:["$","html",null,{"children":[["$","head","h",{}],["$","body","b",{"children":["$","main",null,{"children":${main}}]}]]}]\n`;
  }
}
