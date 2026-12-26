import "../../test/registerDom";
import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { TransformStream } from "node:stream/web";
import { act } from "react";
import { PendingNavigation } from "../../client/pendingNavigation";
import { encodeAkanRedirectDigest } from "../shared/rscHttp";

const origin = "http://localhost";
const htmlOf = (main: string) =>
  `0:["$","html",null,{"children":[["$","head","h",{}],["$","body","b",{"children":["$","main",null,{"children":"${main}"}]}]]}]\n`;
const redirectTo =
  (location: string, method = "replace") =>
  () =>
    new Response(null, { headers: { "X-Akan-Redirect": location, "X-Akan-Redirect-Method": method } });
//? A page that redirects once its answer is under way says so in a row of the stream.
const lateRedirectTo = (location: string) => () => {
  const digest = encodeAkanRedirectDigest({ location, method: "replace", status: 307 });
  return new Response(`${htmlOf("$L2")}2:E${JSON.stringify({ digest })}\n`, {
    headers: { "Content-Type": "text/x-component" },
  });
};
const pages = new Map<string, () => Response>();
const asked: string[] = [];
const left: [string, string][] = [];
const restorers: (() => void)[] = [];

beforeAll(async () => {
  Object.assign(process.env, {
    AKAN_PUBLIC_APP_NAME: "test",
    AKAN_PUBLIC_REPO_NAME: "akanjs",
    AKAN_PUBLIC_SERVE_DOMAIN: "akanjs.com",
  });
  (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL(`${origin}/home`);
  Object.assign(globalThis, {
    TransformStream,
    __webpack_chunk_load__: async () => undefined,
    __webpack_require__: Object.assign(() => ({}), { u: () => "" }),
    __RSC_CHUNKS__: [[1, htmlOf("/home")]],
    __RSC_CLOSED__: true,
    fetch: async (input: string | URL) => {
      const { pathname } = new URL(new URL(String(input)).searchParams.get("url") ?? "/", origin);
      asked.push(pathname);
      return (
        pages.get(pathname)?.() ?? new Response(htmlOf(pathname), { headers: { "Content-Type": "text/x-component" } })
      );
    },
  });
  document.documentElement.innerHTML = "<head></head><body><main>/home</main></body>";
  await act(async () => void (await import("./rscClient")));
  for (const method of ["assign", "replace"] as const) {
    const spy = spyOn(window.location, method).mockImplementation((href) => void left.push([method, String(href)]));
    restorers.push(() => spy.mockRestore());
  }
});
beforeEach(() => {
  asked.splice(0);
  left.splice(0);
});
afterAll(() => {
  for (const restore of restorers) restore();
});

const move = async (href: string) => await act(async () => await globalThis.__AKAN_RSC_NAVIGATE__?.(href));
const shown = () => [document.querySelector("main")?.textContent, window.location.pathname];

describe("rscClient move to a page that redirects outside", () => {
  for (const [kind, target] of [
    ["another host", "https://sign-in.example/start?back=1#here"],
    ["another port of this host", "http://localhost:8443/start"],
  ] as const)
    test(`leaves for ${kind} as a link there does, and asks this server for nothing of it`, async () => {
      pages.set("/away", redirectTo(target));
      await move("/away");
      expect([left, asked, shown()]).toEqual([[["assign", target]], ["/away"], ["/home", "/home"]]);
      expect(PendingNavigation.target()).toBeNull();
    });

  test("one that redirects late leaves once, for the address as it was written", async () => {
    pages.set("/late", lateRedirectTo("https://sign-in.example/start"));
    await move("/late");
    expect([left, asked]).toEqual([[["assign", "https://sign-in.example/start"]], ["/late"]]);
    //? An entry of its own, under the other site's, would lead Back into the redirect again.
    expect(shown()).toEqual(["/home", "/home"]);
    expect(PendingNavigation.target()).toBeNull();
  });

  test("one that is refreshed gives its place in the history to where it redirects", async () => {
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    pages.set("/home", redirectTo("https://sign-in.example/start"));
    await act(async () => await globalThis.__AKAN_RSC_REFRESH__?.());
    pages.delete("/home");
    expect([left, shown()]).toEqual([[["replace", "https://sign-in.example/start"]], ["/home", "/home"]]);
  });

  test("an address of this origin, written whole, is still opened in place", async () => {
    pages.set("/away", redirectTo(`${origin}/inside`));
    await move("/away");
    expect([left, shown()]).toEqual([[], ["/inside", "/inside"]]);
  });
});
