import "../../test/registerDom";
import { afterAll, beforeAll, describe, expect, type Mock, spyOn, test } from "bun:test";
import { TransformStream } from "node:stream/web";
import { act } from "react";
import type { InlineRscChunk } from "../shared/ssrInlineScripts";

const origin = "http://localhost";
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const documentRow = (main: string) =>
  `0:["$","html",null,{"children":[["$","head","h",{}],["$","body","b",{"children":["$","main",null,{"children":${main}}]}]]}]\n`;
const shown = () => document.querySelector("main")?.textContent;
const settle = async () => await act(async () => void (await sleep(30)));
const fetched: string[] = [];
let readyState: Mock<() => DocumentReadyState> | undefined;
const lineReturnsAfter = async (ms: number) => {
  const now = Date.now();
  const clock = spyOn(Date, "now").mockImplementation(() => now + ms);
  try {
    await act(async () => void window.dispatchEvent(new Event("online")));
    await settle();
  } finally {
    clock.mockRestore();
  }
};

beforeAll(async () => {
  process.env.AKAN_PUBLIC_APP_NAME = "test";
  process.env.AKAN_PUBLIC_REPO_NAME = "akanjs";
  process.env.AKAN_PUBLIC_SERVE_DOMAIN = "akanjs.com";
  process.env.AKAN_BUNDLE_COMMAND = "build";
  (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL(`${origin}/orders`);
  //? A document that broke off goes on reading so in Chromium and in WebKit.
  readyState = spyOn(document, "readyState", "get").mockReturnValue("loading");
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
      fetched.push(new URL(new URL(String(input)).searchParams.get("url") ?? "/", origin).pathname);
      return new Response(documentRow('"shell and its orders"'), { headers: { "Content-Type": "text/x-component" } });
    },
  });
  document.documentElement.innerHTML =
    '<head></head><body><main>shell <!--$?--><template id="B:0"></template>loading<!--/$--></main></body>';
  await act(async () => {
    await import("./rscClient");
  });
  await settle();
});
afterAll(() => {
  readyState?.mockRestore();
  delete process.env.AKAN_BUNDLE_COMMAND;
});

describe("a document whose line broke before its late part came", () => {
  test("is left alone as the line blinks, for the part may be on its way", async () => {
    await lineReturnsAfter(1_000);
    expect([shown(), fetched]).toEqual(["shell loading", []]);
  });

  test("gets the part as the line comes back, and asks for it once", async () => {
    await lineReturnsAfter(6_000);
    expect([shown(), fetched]).toEqual(["shell and its orders", ["/orders"]]);
    await lineReturnsAfter(60_000);
    expect(fetched).toEqual(["/orders"]);
  });
});
