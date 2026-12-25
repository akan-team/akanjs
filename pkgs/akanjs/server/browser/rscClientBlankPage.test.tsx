import "../../test/registerDom";
import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { TransformStream } from "node:stream/web";
import { act, type ComponentType } from "react";
import { RedirectCircle } from "../../client/redirectCircle";
import { TranslatorState } from "../../client/translatorState";
import { lazy } from "../../webkit/lazy";
import { chunkServedAgain, claimEmptiedPageReload } from "./rscClientChunks";
import { RscEmptiedPage } from "./rscEmptiedPage";

const origin = "http://localhost";
const htmlOf = (main: unknown) =>
  `["$","html",null,{"children":[["$","head","h",{}],["$","body","b",{"children":["$","main",null,{"children":${JSON.stringify(main)}}]}]]}]`;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const host = "/_akan/client/blank-page-host-a1.js";
const late = `${origin}/_akan/client/chunks/late.js`;

let failure: Error;
let answers: (number | "unanswered")[] = [];
const probes: string[] = [];
const reloadedAt: string[] = [];
const restorers: (() => void)[] = [];

const until = async (isDone: () => boolean, ms: number) => {
  for (const end = Date.now() + ms; Date.now() < end && !isDone();) await sleep(25);
};
const open = async (path: string) => {
  const Lazy = lazy<{ default: ComponentType }>(() => Promise.reject(failure));
  Object.assign(globalThis, { __webpack_require__: Object.assign(() => ({ Host: () => <Lazy /> }), { u: () => "" }) });
  await globalThis.__AKAN_RSC_NAVIGATE__?.(path);
};

beforeAll(async () => {
  process.env.AKAN_PUBLIC_APP_NAME = "test";
  process.env.AKAN_PUBLIC_REPO_NAME = "akanjs";
  process.env.AKAN_PUBLIC_SERVE_DOMAIN = "akanjs.com";
  process.env.AKAN_BUNDLE_COMMAND = "build";
  (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL(`${origin}/home`);
  Object.assign(globalThis, {
    TransformStream,
    __webpack_get_script_filename__: (chunkId: string) => chunkId,
    __webpack_chunk_load__: () => Promise.resolve(),
    __webpack_require__: Object.assign(() => ({}), { u: () => "" }),
    __RSC_CHUNKS__: [[1, `0:${htmlOf("/home")}\n`]],
    __RSC_CLOSED__: true,
    fetch: async (input: string | URL, init?: RequestInit) => {
      if (init?.method === "HEAD") {
        probes.push(String(input));
        const answer = answers.length > 1 ? answers.shift() : answers[0];
        if (typeof answer !== "number") throw new TypeError("Failed to fetch");
        return new Response(null, { status: answer });
      }
      return new Response(
        `1:I${JSON.stringify([host, [host, host], "Host", 1])}\n0:${htmlOf(["$", "$L1", null, {}])}\n`,
        {
          headers: { "Content-Type": "text/x-component" },
        },
      );
    },
  });
  document.documentElement.innerHTML = "<head></head><body><main>/home</main></body>";
  await act(async () => {
    await import("./rscClient");
  });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  const spies = [
    spyOn(window.location, "reload").mockImplementation(() => {
      reloadedAt.push(window.location.href);
    }),
    spyOn(globalThis, "reportError").mockImplementation(() => undefined),
    spyOn(console, "warn").mockImplementation(() => undefined),
    spyOn(console, "error").mockImplementation(() => undefined),
  ];
  restorers.push(...spies.map((spy) => () => spy.mockRestore()));
});

beforeEach(() => {
  sessionStorage.clear();
  probes.length = 0;
  reloadedAt.length = 0;
  window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
});

afterAll(() => {
  for (const restore of restorers) restore();
});

describe("rscClient page an uncaught error emptied because a script did not arrive", () => {
  test("waits while the server is away and reloads once it serves the script again", async () => {
    failure = new TypeError(`Failed to fetch dynamically imported module: ${late}`);
    answers = [502, "unanswered", 200];

    await open("/blank");
    await until(() => probes.length >= 2, 6_000);
    expect(reloadedAt).toEqual([]);
    await until(() => !!reloadedAt.length, 9_000);

    expect(document.querySelector('body > [role="alert"] > p')?.textContent).toBe("This page could not be loaded.");
    expect(new Set(probes)).toEqual(new Set([late]));
    expect(reloadedAt).toEqual([`${origin}/blank`]);
  }, 20_000);
});

describe("RscEmptiedPage", () => {
  test("a page emptied by an error of its own says so, in the page's language, and loads itself again when asked", async () => {
    document.body.replaceChildren();
    TranslatorState.get().activeLocale = "ko";
    TranslatorState.get().langDictionaryMap.set("ko", {
      base: { pageLoadFailed: "못 불러왔어요", retry: "다시 시도" },
    });
    RscEmptiedPage.onEmptied(new Error("render bug"));
    await sleep(20);

    const notice = document.querySelector<HTMLElement>('body > [role="alert"]');
    expect(notice?.textContent).toBe("못 불러왔어요다시 시도");
    expect(reloadedAt).toEqual([]);
    notice?.querySelector("button")?.click();
    expect(reloadedAt).toHaveLength(1);
    window.dispatchEvent(new Event("popstate"));
    expect(reloadedAt.length).toBeGreaterThan(1);
  });
});

describe("RscEmptiedPage.endsCircle", () => {
  test("loads the page as a document once in a tab, and says so when that goes round again", () => {
    const loads: string[] = [];
    const replace = spyOn(window.location, "replace").mockImplementation((href) => void loads.push(String(href)));
    const goRound = () => {
      window.dispatchEvent(new Event("pointerdown"));
      for (let turn = 1; turn < RedirectCircle.limit; turn++)
        expect(RscEmptiedPage.endsCircle("/round", true)).toBe(false);
      expect(RscEmptiedPage.endsCircle("/round", true)).toBe(true);
    };
    document.body.replaceChildren();
    goRound();
    expect(loads).toEqual(["/round"]);
    expect(document.querySelector('[role="alert"]')).toBeNull();
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    goRound();
    expect(loads).toEqual(["/round"]);
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    replace.mockRestore();
  });
});

describe("chunkServedAgain", () => {
  test("a chunk a finished deploy removed counts as served", async () => {
    answers = [404];
    expect(await chunkServedAgain(new TypeError(`error loading dynamically imported module: ${late}`))).toBe(late);
  }, 10_000);

  test("asks nothing for an error that is no failed fetch of the page's own script", async () => {
    answers = [200];
    const others = [
      new Error("boom"),
      new TypeError("x is not a function"),
      new TypeError("Failed to fetch dynamically imported module: https://elsewhere.example/a.js"),
    ];
    expect(await Promise.all(others.map(chunkServedAgain))).toEqual([null, null, null]);
    expect(probes).toEqual([]);
  });

  test("one chunk that never loads takes three reloads of a tab and no more", () => {
    expect([1, 2, 3, 4].map(() => claimEmptiedPageReload(late))).toEqual([true, true, true, false]);
    expect(claimEmptiedPageReload(`${origin}/_akan/client/chunks/other.js`)).toBe(true);
  });
});
