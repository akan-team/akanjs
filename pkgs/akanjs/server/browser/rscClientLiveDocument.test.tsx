import "../../test/registerDom";
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { TransformStream } from "node:stream/web";
import { act } from "react";
import type { InlineRscChunk } from "../shared/ssrInlineScripts";

const origin = "http://localhost";
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const documentRow = (main: string) =>
  `0:["$","html",null,{"children":[["$","head","h",{}],["$","body","b",{"children":["$","main",null,{"children":${main}}]}]]}]\n`;
const shown = () => document.querySelector("main")?.textContent;
const waitFor = async (done: () => boolean) => {
  for (let i = 0; i < 100 && !done(); i += 1)
    await act(async () => {
      await sleep(5);
    });
};
const held = new Map<string, PromiseWithResolvers<Response>>();
const responseOf = (text: string) =>
  new Response(documentRow(JSON.stringify(text)), { headers: { "Content-Type": "text/x-component" } });
const moved: string[] = [];
const spies: { mockRestore: () => void }[] = [];
const redirectLate = () => globalThis.__AKAN_LATE_REDIRECT__?.("replace", "/login");

beforeAll(async () => {
  process.env.AKAN_PUBLIC_APP_NAME = "test";
  process.env.AKAN_PUBLIC_REPO_NAME = "akanjs";
  process.env.AKAN_PUBLIC_SERVE_DOMAIN = "akanjs.com";
  (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL(`${origin}/slow`);
  spies.push(spyOn(window.location, "replace").mockImplementation((to) => void moved.push(String(to))));
  //? React takes a pending boundary for one the server gave up on once the document has loaded.
  spies.push(spyOn(document, "readyState", "get").mockReturnValue("loading"));
  Object.assign(globalThis, {
    //? happy-dom swaps in a TransformStream of its own, which the runtime's ReadableStream refuses to pipe through.
    TransformStream,
    __webpack_require__: Object.assign(() => ({}), { u: () => "" }),
    __webpack_chunk_load__: async () => undefined,
    __RSC_CHUNKS__: [
      [1, documentRow('["shell ",["$","$Sreact.suspense","s",{"fallback":"loading","children":"$L1"}]]')],
    ] satisfies InlineRscChunk[],
    __RSC_CLOSED__: false,
    fetch: async (input: string | URL) => {
      const { pathname } = new URL(new URL(String(input)).searchParams.get("url") ?? "/", origin);
      return (await held.get(pathname)?.promise) ?? responseOf(pathname);
    },
  });
  document.documentElement.innerHTML =
    '<head></head><body><main>shell <!--$?--><template id="B:0"></template>loading<!--/$--></main></body>';
  await act(async () => {
    await import("./rscClient");
  });
  await waitFor(() => !!globalThis.__AKAN_RSC_NAVIGATE__);
});

afterAll(() => {
  for (const spy of spies.splice(0)) spy.mockRestore();
});

describe("a document whose slow section has yet to arrive", () => {
  test("is live, and follows a redirect that section raises", () => {
    expect(shown()).toBe("shell loading");
    expect(document.querySelector("template")).not.toBeNull();

    redirectLate();

    expect(moved).toEqual(["/login"]);
  });

  test("leaves a navigation under way alone, and the page it led to", async () => {
    moved.length = 0;
    const answer = Promise.withResolvers<Response>();
    held.set("/next", answer);
    let navigated: Promise<void> | undefined;
    act(() => {
      navigated = globalThis.__AKAN_RSC_NAVIGATE__?.("/next");
    });
    redirectLate();
    expect(moved).toEqual([]);

    await act(async () => {
      answer.resolve(responseOf("/next"));
      await navigated;
    });
    await waitFor(() => shown() === "/next");
    redirectLate();
    await act(async () => {
      globalThis.__RSC_PUSH__?.(1, '1:"slow"\n');
      globalThis.__RSC_CLOSE__?.();
      await sleep(20);
    });

    expect({ shown: shown(), moved, at: window.location.pathname }).toEqual({ shown: "/next", moved: [], at: "/next" });
  });
});
