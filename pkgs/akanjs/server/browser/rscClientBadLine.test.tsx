import "../../test/registerDom";
import { afterEach, beforeAll, beforeEach, describe, expect, type Mock, mock, spyOn, test } from "bun:test";
import { TransformStream } from "node:stream/web";
import { act } from "react";
import { PendingNavigation } from "../../client/pendingNavigation";
import * as routeLevelBoundaryModule from "../../webkit/RouteLevelBoundary";

const origin = "http://localhost";
const htmlOf = (main: unknown) =>
  `["$","html",null,{"children":[["$","head","h",{}],["$","body","b",{"children":[["$","input","i",{}],["$","main","m",{"children":${JSON.stringify(main)}}]]}]]}]`;
const headers = { "Content-Type": "text/x-component" };
const pageOf = (text: string) => new Response(`0:${htmlOf(text)}\n`, { headers });
//? The page's shell, then a late part under the level's boundary that `end` leaves out.
const brokenOf =
  (end: (body: ReadableStreamDefaultController<Uint8Array>) => void, { fallback = "", at = () => sleep(5) } = {}) =>
  () =>
    new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          const late = fallback ? ["$", "$3", null, { fallback, children: "$L2" }] : "$L2";
          const level = ["$", "$L1", null, { children: late }];
          controller.enqueue(
            new TextEncoder().encode(
              `1:I["route-level",[],"RouteLevelBoundary"]\n3:"$Sreact.suspense"\n0:${htmlOf(level)}\n`,
            ),
          );
          void at().then(() => end(controller));
        },
      }),
      { headers },
    );
const gone = () => Promise.reject(new TypeError("Failed to fetch"));
const proxyPage = (status: number) => () =>
  new Response("<html>proxy</html>", { status, headers: { "Content-Type": "text/html" } });
const cut = brokenOf((body) => body.error(new TypeError("network error")));
const closedEarly = brokenOf((body) => body.close());
const stalled = brokenOf(() => undefined);
const silent = () => new Promise<Response>(() => undefined);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const settle = async (ms = 30) => await act(async () => void (await sleep(ms)));
const shown = () => document.querySelector("main")?.textContent;
const typed = () => document.querySelector("input")?.value;
const served = new Map<string, () => Response | Promise<Response>>();
const fetched: string[] = [];
const fetchCountOf = (pathname: string) => fetched.filter((requested) => requested === pathname).length;
const refresh = async () => {
  await act(async () => {
    void globalThis.__AKAN_RSC_REFRESH__?.();
    await sleep(30);
  });
};
const press = async (href: string) => {
  let failure: unknown = null;
  await act(async () => {
    void globalThis.__AKAN_RSC_NAVIGATE__?.(href)?.catch((error: unknown) => (failure = error));
    await sleep(30);
  });
  return failure as Error | null;
};
const lineReturns = async () => {
  await act(async () => void window.dispatchEvent(new Event("online")));
  await settle();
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
const told = mock(() => undefined);
let mocks: Mock<(...args: never[]) => unknown>[] = [];
const documentLoads = () => mocks.slice(0, 3).flatMap((mock) => mock.mock.calls).length;

beforeAll(async () => {
  process.env.AKAN_PUBLIC_APP_NAME = "test";
  process.env.AKAN_PUBLIC_REPO_NAME = "akanjs";
  process.env.AKAN_PUBLIC_SERVE_DOMAIN = "akanjs.com";
  process.env.AKAN_BUNDLE_COMMAND = "build";
  (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL(`${origin}/home`);
  const modules: Record<string, unknown> = { "route-level": routeLevelBoundaryModule };
  Object.assign(globalThis, {
    TransformStream,
    __webpack_require__: Object.assign((id: string) => modules[id] ?? {}, { u: () => "" }),
    __webpack_chunk_load__: async () => undefined,
    __RSC_CHUNKS__: [[1, `0:${htmlOf("/home")}\n`]],
    __RSC_CLOSED__: true,
    fetch: async (input: string | URL) => {
      const pathname = new URL(new URL(String(input)).searchParams.get("url") ?? "/", origin).pathname;
      fetched.push(pathname);
      return (await served.get(pathname)?.()) ?? pageOf(pathname);
    },
  });
  document.documentElement.innerHTML = "<head></head><body><input/><main>/home</main></body>";
  await act(async () => {
    await import("./rscClient");
  });
  await settle();
});

beforeEach(() => {
  told.mockClear();
  globalThis.__AKAN_RSC_MOVE_UNANSWERED__ = told;
  const quiet = () => undefined;
  mocks = [
    spyOn(window.location, "reload").mockImplementation(quiet),
    spyOn(window.location, "assign").mockImplementation(quiet),
    spyOn(window.location, "replace").mockImplementation(quiet),
    spyOn(console, "warn").mockImplementation(quiet),
    spyOn(console, "error").mockImplementation(quiet),
  ] as unknown as typeof mocks;
});
afterEach(() => {
  for (const mock of mocks) mock.mockRestore();
  served.clear();
});

const breaks = [
  ["a line that is gone", gone],
  ["a proxy's 502 page", proxyPage(502)],
  ["a proxy's 200 page", proxyPage(200)],
  ["an answer of the app's own that failed", () => new Response("Internal Server Error", { status: 500 })],
  ["an answer cut in the middle", cut],
] as const;

describe("rscClient refresh on a bad line", () => {
  test.each(breaks)(
    "%s leaves the page and what was typed, and is read again as the line returns",
    async (name, serve) => {
      const page = `/refresh-${name.replaceAll(/\W/g, "-")}`;
      await press(page);
      const input = document.querySelector("input");
      if (input) input.value = "half a sentence";
      served.set(page, serve);

      await refresh();

      expect(shown()).toBe(page);
      expect(typed()).toBe("half a sentence");
      expect(documentLoads()).toBe(0);

      served.set(page, () => pageOf(`${page} again`));
      await lineReturns();

      expect(shown()).toBe(`${page} again`);
      expect(document.querySelector("input")).toBe(input);
      expect(typed()).toBe("half a sentence");
      const count = fetchCountOf(page);
      await lineReturns();
      expect(fetchCountOf(page)).toBe(count);
    },
  );

  test.each([
    ["no answer at all", silent],
    ["an answer that stops on the way", stalled],
  ] as const)("%s is given up as the line returns, and the page read again", async (name, serve) => {
    const page = `/quiet-${name.replaceAll(" ", "-")}`;
    await press(page);
    served.set(page, serve);
    await refresh();
    served.set(page, () => pageOf(`${page} again`));

    await lineReturns();
    expect(shown()).toBe(page);

    await later(6_000, lineReturns);
    await lineReturns();
    expect(shown()).toBe(`${page} again`);
    expect(documentLoads()).toBe(0);
  });

  test("another build's page is loaded as a document", async () => {
    await press("/deployed");
    served.set("/deployed", () => new Response("Conflict", { status: 409 }));
    await refresh();
    expect(documentLoads()).toBe(1);
  });
});

describe("rscClient page change on a bad line", () => {
  test.each([
    ["a line that is gone", gone],
    ["a proxy's 502 page", proxyPage(502)],
  ] as const)("%s keeps the page on screen, says so to the caller, and a second press goes", async (name, serve) => {
    const target = `/press-${name.replaceAll(/\W/g, "-")}`;
    await press("/desk");
    served.set(target, serve);

    const failure = await press(target);

    expect(failure?.name).toBe("RscFetchFailed");
    expect(shown()).toBe("/desk");
    expect(window.location.pathname).toBe("/desk");
    expect(PendingNavigation.target()).toBeNull();
    expect(documentLoads()).toBe(0);

    served.delete(target);
    expect(await press(target)).toBeNull();
    expect(shown()).toBe(target);
  });

  test("no answer at all ends as the line returns, and the caller hears of it", async () => {
    await press("/desk");
    served.set("/unanswered", silent);
    let failure: unknown = null;
    await act(async () => {
      void globalThis.__AKAN_RSC_NAVIGATE__?.("/unanswered")?.catch((error: unknown) => (failure = error));
      await sleep(30);
    });
    expect(PendingNavigation.target()).not.toBeNull();
    await later(6_000, lineReturns);
    expect((failure as Error | null)?.name).toBe("RscFetchFailed");
    expect(PendingNavigation.target()).toBeNull();
    expect(shown()).toBe("/desk");
  });

  test("a page cut before it was drawn leaves the one on screen, its address and what was typed, and says so", async () => {
    await press("/desk");
    const input = document.querySelector("input");
    if (input) input.value = "half a sentence";
    served.set("/half", cut);

    await press("/half");
    await settle(60);

    expect(shown()).toBe("/desk");
    expect(window.location.pathname).toBe("/desk");
    expect(document.querySelector("input")).toBe(input);
    expect(typed()).toBe("half a sentence");
    expect(told).toHaveBeenCalledTimes(1);
    expect(PendingNavigation.target()).toBeNull();
    expect(documentLoads()).toBe(0);

    served.delete("/half");
    await press("/half");
    expect(shown()).toBe("/half");
    await act(async () => window.history.back());
    await settle(60);
    expect(shown()).toBe("/desk");
  });

  test("a page cut once it was drawn shows a notice for what did not come, until the line brings it", async () => {
    await press("/desk");
    const drawn = Promise.withResolvers<unknown>();
    const cutOnceDrawn = brokenOf((body) => body.error(new TypeError("network error")), {
      fallback: "waiting",
      at: () => drawn.promise,
    });
    served.set("/late", cutOnceDrawn);
    await press("/late");
    expect(shown()).toBe("waiting");
    drawn.resolve(null);
    await settle();

    expect(window.location.pathname).toBe("/late");
    expect(document.querySelector("main [role=alert]")).not.toBeNull();
    expect(told).not.toHaveBeenCalled();
    expect(documentLoads()).toBe(0);

    served.delete("/late");
    await lineReturns();
    expect(shown()).toBe("/late");
  });

  test("a page whose answer ends early shows a notice in place of the level that did not come", async () => {
    served.set("/ended", closedEarly);
    await press("/ended");
    await settle();
    expect(document.querySelector("main [role=alert]")).not.toBeNull();
    served.delete("/ended");
    await refresh();
    expect(shown()).toBe("/ended");
  });

  test("a Back whose page does not come returns to the page on screen and tells the person", async () => {
    await press("/first");
    await press("/second");
    await refresh();
    served.set("/first", gone);
    await act(async () => window.history.back());
    await settle(60);
    expect(shown()).toBe("/second");
    expect(window.location.pathname).toBe("/second");
    expect(told).toHaveBeenCalledTimes(1);
    expect(documentLoads()).toBe(0);
  });
});
