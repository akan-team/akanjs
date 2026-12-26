import "../../test/registerDom";
import { afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { TransformStream } from "node:stream/web";
import { act, Component, type ComponentType, type ReactNode } from "react";
import { lazy } from "../../webkit/lazy";

const origin = "http://localhost";
const encoder = new TextEncoder();
const htmlOf = (main: unknown) =>
  `["$","html",null,{"children":[["$","head","h",{}],["$","body","b",{"children":["$","main",null,{"children":${JSON.stringify(main)}}]}]]}]`;
const importRowOf = (row: number, chunk: string, name: string) =>
  `${row}:I${JSON.stringify([chunk, [chunk, chunk], name, 1])}\n`;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const chunkUrl = (name: string) => `${origin}/_akan/client/chunks/${name}.js`;
const chromiumGone = (url: string) => new TypeError(`Failed to fetch dynamically imported module: ${url}`);
const firefoxGone = (url: string) => new TypeError(`error loading dynamically imported module: ${url}`);
const webkitFetchFailure = () => new TypeError("Importing a module script failed.");

interface ResourceEntry {
  name: string;
  initiatorType: string;
  decodedBodySize: number;
  responseStart: number;
  responseStatus?: number;
}
const pendingResources: ResourceEntry[] = [];
let deliverResources: (entries: ResourceEntry[]) => void = () => undefined;
class ResourceObserver {
  constructor(callback: (list: { getEntries: () => ResourceEntry[] }) => void) {
    deliverResources = (entries) => callback({ getEntries: () => entries });
  }
  observe() {}
  takeRecords() {
    return pendingResources.splice(0);
  }
}
const failedFetch = (url: string, entry: Partial<ResourceEntry> = {}): ResourceEntry => ({
  name: url,
  initiatorType: "script",
  decodedBodySize: 0,
  responseStart: 12,
  ...entry,
});
const webkitCacheHit = (url: string): ResourceEntry => failedFetch(url, { initiatorType: "link", responseStart: 0 });

class Boundary extends Component<{ children?: ReactNode }, { failed: boolean }> {
  override state: { failed: boolean } = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

type Probe = number | "unanswered" | "hung" | Promise<number>;
const probeAnswers = new Map<string, Probe>();
const probes: { url: string; method?: string; cache?: RequestCache }[] = [];
const served = new Map<string, () => string[]>();
const modules = new Map<string, Record<string, unknown>>([["/_akan/client/gone-boundary-a1.js", { Boundary }]]);
const failingChunks = new Map<string, Error>();

beforeAll(async () => {
  process.env.AKAN_PUBLIC_APP_NAME = "test";
  process.env.AKAN_PUBLIC_REPO_NAME = "akanjs";
  process.env.AKAN_PUBLIC_SERVE_DOMAIN = "akanjs.com";
  process.env.AKAN_BUNDLE_COMMAND = "build";
  (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL(`${origin}/home`);
  Object.assign(globalThis, {
    TransformStream,
    PerformanceObserver: ResourceObserver,
    __webpack_require__: Object.assign((id: string) => modules.get(id) ?? {}, { u: () => "" }),
    __webpack_get_script_filename__: (chunkId: string) => chunkId,
    __webpack_chunk_load__: (chunkId: string) => {
      const failure = failingChunks.get(chunkId);
      return failure ? Promise.reject(failure) : Promise.resolve();
    },
    __RSC_CHUNKS__: [[1, `0:${htmlOf("/home")}\n`]],
    __RSC_CLOSED__: true,
    fetch: async (input: string | URL, init?: RequestInit) => {
      if (init?.method === "HEAD") {
        const url = String(input);
        probes.push({ url, method: init.method, cache: init.cache });
        const answer = await (probeAnswers.get(url) ?? 200);
        if (answer === "unanswered") throw new TypeError("Failed to fetch");
        if (answer === "hung")
          return new Promise<Response>((_, reject) =>
            init.signal?.addEventListener("abort", () => reject(init.signal?.reason)),
          );
        return new Response(null, { status: answer });
      }
      const { pathname } = new URL(new URL(String(input)).searchParams.get("url") ?? "/", origin);
      const rows = served.get(pathname)?.() ?? [`0:${htmlOf(pathname)}\n`];
      return new Response(new Blob(rows.map((row) => encoder.encode(row))).stream(), {
        headers: { "Content-Type": "text/x-component" },
      });
    },
  });
  document.documentElement.innerHTML = "<head></head><body><main>/home</main></body>";
  await act(async () => {
    await import("./rscClient");
  });
});

let reloadedAt: string[] = [];
const restorers: (() => void)[] = [];

beforeEach(() => {
  sessionStorage.clear();
  process.env.AKAN_BUNDLE_COMMAND = "build";
  reloadedAt = [];
  const spies = [
    spyOn(window.location, "reload").mockImplementation(() => {
      reloadedAt.push(window.location.href);
    }),
    spyOn(console, "error").mockImplementation(() => undefined),
    spyOn(console, "warn").mockImplementation(() => undefined),
  ];
  restorers.push(...spies.map((spy) => () => spy.mockRestore()));
});

//? The client keeps a failed fetch listed while it answers 404, so each test ends with one probe that answers 200.
afterEach(async () => {
  probeAnswers.clear();
  pendingResources.splice(0);
  await navigate("/drained");
  await rejectImport(webkitFetchFailure());
  for (const restore of restorers.splice(0)) restore();
  probes.splice(0);
  served.clear();
  failingChunks.clear();
});

const navigate = async (href: string) => {
  await act(async () => {
    await globalThis.__AKAN_RSC_NAVIGATE__?.(href);
    await sleep(20);
  });
};
const rejectImport = (error: unknown) =>
  act(async () => {
    window.dispatchEvent(Object.assign(new Event("unhandledrejection"), { reason: error }));
    await sleep(5);
  });
const probedUrls = () => probes.map(({ url }) => url);
const holdProbe = (url: string) => {
  let answer: (status: number) => void = () => undefined;
  probeAnswers.set(
    url,
    new Promise<number>((resolve) => {
      answer = resolve;
    }),
  );
  return (status: number) =>
    act(async () => {
      answer(status);
      await sleep(5);
    });
};
const reloadedKeys = () => JSON.parse(sessionStorage.getItem("akan.rsc.chunkReloads") ?? "[]") as string[];
const serveLazyPage = (pathname: string, failure: () => unknown) => {
  const host = `/_akan/client/gone${pathname}-host-a1.js`;
  const Lazy = lazy<{ default: ComponentType }>(() => Promise.reject(failure()));
  modules.set(host, { Host: () => <Lazy /> });
  served.set(pathname, () => [
    importRowOf(1, "/_akan/client/gone-boundary-a1.js", "Boundary"),
    importRowOf(2, host, "Host"),
    `0:${htmlOf(["$", "$L1", pathname, { children: ["$", "$L2", null, {}] }])}\n`,
  ]);
};

describe("rscClient lazy chunk that is gone from a page with something typed on it", () => {
  const asked: { reload: () => void; isUnsure: boolean }[] = [];
  let answer = true;
  beforeEach(() => {
    answer = true;
    globalThis.__AKAN_ASK_RELOAD__ = (reload, isUnsure) => {
      if (reload) asked.push({ reload, isUnsure });
      return answer;
    };
    restorers.push(() => {
      globalThis.__AKAN_ASK_RELOAD__ = undefined;
      asked.splice(0);
    });
  });

  test("the page stays and asks; the reload counts only once the person presses", async () => {
    const gone = chunkUrl("typed-a1");
    probeAnswers.set(gone, 404);
    await navigate("/typed");
    await rejectImport(chromiumGone(gone));
    expect(asked.map(({ isUnsure }) => isUnsure)).toEqual([false]);
    expect([reloadedAt, reloadedKeys()]).toEqual([[], []]);

    act(() => asked[0]?.reload());
    expect([reloadedAt, reloadedKeys().length]).toEqual([[`${origin}/typed`], 1]);
  });

  test("with nothing typed it reloads by itself, as ever", async () => {
    answer = false;
    const gone = chunkUrl("untyped-a1");
    probeAnswers.set(gone, 404);
    await navigate("/untyped");
    await rejectImport(chromiumGone(gone));
    expect([asked.length, reloadedAt]).toEqual([1, [`${origin}/untyped`]]);
  });

  test("a chunk whose one reload brought the old build back is asked about, and loads nothing by itself", async () => {
    const gone = chunkUrl("rolled-a1");
    probeAnswers.set(gone, 404);
    sessionStorage.setItem("akan.rsc.chunkReloads", JSON.stringify([`import() ${chromiumGone(gone).message}`]));
    await navigate("/rolled");
    answer = false;
    await rejectImport(chromiumGone(gone));
    expect([asked.map(({ isUnsure }) => isUnsure), reloadedAt]).toEqual([[true], []]);

    answer = true;
    await rejectImport(chromiumGone(gone));
    act(() => asked[1]?.reload());
    expect(reloadedAt).toEqual([`${origin}/rolled`]);
  });

  test("a document a reload loaded asks whatever is typed, and never loads itself again", async () => {
    const [first, second] = [chunkUrl("again-a1"), chunkUrl("again-b1")];
    for (const url of [first, second]) probeAnswers.set(url, 404);
    const entries = spyOn(performance, "getEntriesByType").mockImplementation(
      (type) => (type === "navigation" ? [{ type: "reload" }] : []) as unknown as PerformanceEntryList,
    );
    restorers.push(() => entries.mockRestore());
    await navigate("/home");
    answer = false;
    await rejectImport(chromiumGone(first));
    expect([asked.map(({ isUnsure }) => isUnsure), reloadedAt]).toEqual([[true], []]);

    answer = true;
    await rejectImport(chromiumGone(second));
    act(() => asked[1]?.reload());
    expect(reloadedAt).toEqual([`${origin}/home`]);
  });
});

describe("rscClient lazy chunk the server no longer serves", () => {
  test("a 404 for it reloads the page the tab shows, the document's own included, once per chunk", async () => {
    const gone = chunkUrl("gone-a1");
    probeAnswers.set(gone, 404);
    probeAnswers.set(chunkUrl("gone-b1"), 404);
    await navigate("/home");
    await rejectImport(chromiumGone(gone));
    await rejectImport(chromiumGone(chunkUrl("gone-b1")));

    expect(probes).toEqual([{ url: gone, method: "HEAD", cache: "no-store" }]);
    expect(reloadedAt).toEqual([`${origin}/home`]);
    expect(reloadedKeys()).toEqual([`import() ${chromiumGone(gone).message}`]);

    await navigate("/away");
    await navigate("/home");
    await rejectImport(chromiumGone(gone));
    expect(probedUrls()).toEqual([gone, gone]);
    expect(reloadedAt).toEqual([`${origin}/home`]);
  });

  test("a gone chunk under the page's own boundary reloads the page a navigation rendered", async () => {
    const gone = chunkUrl("widget-a1");
    probeAnswers.set(gone, 404);
    serveLazyPage("/widget", () => firefoxGone(gone));
    await navigate("/widget#chat");

    expect(probedUrls()).toEqual([gone]);
    expect(reloadedAt).toEqual([`${origin}/widget#chat`]);
  });

  test("a served chunk, a failed probe, a 5xx, offline, a foreign URL or none leaves the page, and says what no server answered for", async () => {
    const answered = {
      served: chunkUrl("served-a1"),
      unavailable: chunkUrl("busy-a1"),
      unanswered: chunkUrl("lost-a1"),
    };
    probeAnswers.set(answered.unavailable, 503);
    probeAnswers.set(answered.unanswered, "unanswered");
    const gone = chunkUrl("quiet-a1");
    probeAnswers.set(gone, 404);
    const told: string[] = [];
    let asked = "";
    globalThis.__AKAN_RSC_MOVE_UNANSWERED__ = () => void told.push(asked);
    restorers.push(() => {
      globalThis.__AKAN_RSC_MOVE_UNANSWERED__ = undefined;
    });
    await navigate("/quiet");
    for (const url of Object.values(answered)) {
      asked = url;
      await rejectImport(chromiumGone(url));
    }
    asked = "offline";
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
    try {
      await rejectImport(chromiumGone(gone));
    } finally {
      Reflect.deleteProperty(navigator, "onLine");
    }
    await rejectImport(chromiumGone("https://cdn.example.com/_akan/client/chunks/quiet-a1.js"));
    await rejectImport(chromiumGone(`${origin}/assets/quiet-a1.js`));
    await rejectImport(new TypeError("Importing a module script failed."));
    await rejectImport(new TypeError("error loading dynamically imported module"));
    process.env.AKAN_BUNDLE_COMMAND = "start";
    await rejectImport(chromiumGone(gone));
    expect(probedUrls()).toEqual(Object.values(answered));
    expect(reloadedAt).toEqual([]);
    expect(told).toEqual([answered.unavailable, answered.unanswered, "offline"]);

    process.env.AKAN_BUNDLE_COMMAND = "build";
    await rejectImport(chromiumGone(gone));
    expect(reloadedAt).toEqual([`${origin}/quiet`]);
  });

  test("a navigation made while the probe is out leaves the page it went to in place", async () => {
    const gone = chunkUrl("first-a1");
    const answer = holdProbe(gone);
    await navigate("/first");
    await rejectImport(chromiumGone(gone));
    await navigate("/second");
    await answer(404);
    expect(probedUrls()).toEqual([gone]);
    expect(reloadedAt).toEqual([]);

    probeAnswers.set(gone, 404);
    await rejectImport(chromiumGone(gone));
    expect(reloadedAt).toEqual([`${origin}/second`]);
  });

  test.each(["beforeunload", "pagehide"])(
    "a document load the router never sees, after %s, is not reloaded over",
    async (type) => {
      const gone = chunkUrl(`unload-${type}`);
      const answer = holdProbe(gone);
      await navigate("/leaving");
      await rejectImport(chromiumGone(gone));
      window.dispatchEvent(new Event(type));
      await answer(404);
      expect(probedUrls()).toEqual([gone]);
      expect(reloadedAt).toEqual([]);

      probeAnswers.set(gone, 404);
      await rejectImport(chromiumGone(gone));
      expect(reloadedAt).toEqual([`${origin}/leaving`]);
    },
  );

  test("chunks that keep answering 404 reload one load of a chain, with or without the per-tab list", async () => {
    const chunks = Array.from({ length: 34 }, (_, n) => chunkUrl(`always-${n}`));
    for (const url of chunks) probeAnswers.set(url, 404);
    let navigationType = "navigate";
    const entries = spyOn(performance, "getEntriesByType").mockImplementation(
      (type) => (type === "navigation" ? [{ type: navigationType }] : []) as unknown as PerformanceEntryList,
    );
    //? One module instance stands in for each load: what the decision reads is the list, the navigation type and
    //? the path, which a reload carries over or resets the same way.
    const reloadsOverLoads = async (keepList: boolean) => {
      sessionStorage.clear();
      reloadedAt = [];
      navigationType = "navigate";
      for (let load = 0; load < 40; load += 1) {
        if (!keepList) sessionStorage.clear();
        const before = reloadedAt.length;
        await navigate("/home");
        await rejectImport(chromiumGone(chunks[load % chunks.length] ?? ""));
        if (reloadedAt.length === before) break;
        navigationType = "reload";
      }
      return reloadedAt.length;
    };
    try {
      expect({ kept: await reloadsOverLoads(true), cleared: await reloadsOverLoads(false) }).toEqual({
        kept: 1,
        cleared: 1,
      });
    } finally {
      entries.mockRestore();
    }
  });

  test("a document a reload loaded loads again once a page navigation leaves its path, and not after a refresh", async () => {
    const gone = chunkUrl("after-reload-a1");
    probeAnswers.set(gone, 404);
    const entries = spyOn(performance, "getEntriesByType").mockImplementation(
      (type) => (type === "navigation" ? [{ type: "reload" }] : []) as unknown as PerformanceEntryList,
    );
    try {
      await navigate("/home");
      await act(async () => {
        await globalThis.__AKAN_RSC_NAVIGATE__?.("/home?tab=2", { shallow: true });
        await globalThis.__AKAN_RSC_REFRESH__?.();
        await sleep(20);
      });
      await rejectImport(chromiumGone(gone));
      expect(reloadedAt).toEqual([]);

      await navigate("/next");
      await rejectImport(chromiumGone(gone));
      await rejectImport(chromiumGone(chunkUrl("after-reload-b1")));
      expect(probedUrls()).toEqual([gone, gone]);
      expect(reloadedAt).toEqual([`${origin}/next`]);
    } finally {
      entries.mockRestore();
    }
  });

  test("a chunk the Flight client loaded is left to the chunk fallback, even when its element throws", async () => {
    const chunk = "/_akan/client/gone-routed-a1.js";
    sessionStorage.setItem("akan.rsc.chunkReloads", JSON.stringify([chunk]));
    probeAnswers.set(`${origin}${chunk}`, 404);
    failingChunks.set(chunk, chromiumGone(`${origin}${chunk}`));
    served.set("/routed", () => [
      importRowOf(1, "/_akan/client/gone-boundary-a1.js", "Boundary"),
      importRowOf(2, chunk, "Chat"),
      `0:${htmlOf(["$", "$L1", "/routed", { children: ["$", "$L2", null, {}] }])}\n`,
    ]);
    await navigate("/routed");
    expect(probedUrls()).toEqual([]);
    expect(reloadedAt).toEqual([]);

    const gone = chunkUrl("routed-lazy-a1");
    probeAnswers.set(gone, 404);
    await rejectImport(chromiumGone(gone));
    expect(probedUrls()).toEqual([gone]);
    expect(reloadedAt).toEqual([`${origin}/routed`]);
  });
});

describe("rscClient lazy chunk gone where the error names none that is", () => {
  test("WebKit's fetch failure probes the chunks whose fetch failed, all at once and not twice, and reloads on the first 404", async () => {
    const gone = chunkUrl("webkit-target-a1");
    const empty = chunkUrl("webkit-empty-a1");
    const answerEmpty = holdProbe(empty);
    const answerGone = holdProbe(gone);
    await navigate("/webkit");
    pendingResources.push(failedFetch(empty, { initiatorType: "link" }), failedFetch(gone));
    await rejectImport(webkitFetchFailure());
    await rejectImport(webkitFetchFailure());
    expect(probes).toEqual([
      { url: empty, method: "HEAD", cache: "no-store" },
      { url: gone, method: "HEAD", cache: "no-store" },
    ]);

    await answerGone(404);
    expect(reloadedAt).toEqual([`${origin}/webkit`]);
    expect(reloadedKeys()).toEqual([`import() ${webkitFetchFailure().message} ${gone}`]);
    await answerEmpty(200);
    expect(reloadedAt).toEqual([`${origin}/webkit`]);
  });

  test("a failure while a chunk's probe is out waits for its answer, and reloads when the first one's was skipped", async () => {
    const gone = chunkUrl("awaited-a1");
    const answer = holdProbe(gone);
    await navigate("/before");
    pendingResources.push(failedFetch(gone));
    await rejectImport(webkitFetchFailure());
    await navigate("/after");
    await rejectImport(webkitFetchFailure());
    await answer(404);

    expect(probedUrls()).toEqual([gone]);
    expect(reloadedAt).toEqual([`${origin}/after`]);
  });

  test("a probe a network failure or an error status other than 404 answered keeps its chunk, three times at most", async () => {
    const down = chunkUrl("down-a1");
    const flaky = chunkUrl("flaky-a1");
    probeAnswers.set(down, 503);
    probeAnswers.set(flaky, "unanswered");
    await navigate("/flaky");
    pendingResources.push(failedFetch(down), failedFetch(flaky));
    await rejectImport(webkitFetchFailure());
    probeAnswers.set(flaky, 403);
    await rejectImport(webkitFetchFailure());
    probeAnswers.set(flaky, 404);
    await rejectImport(webkitFetchFailure());
    expect(probedUrls()).toEqual([down, flaky, down, flaky, down, flaky]);
    expect(reloadedAt).toEqual([`${origin}/flaky`]);

    await navigate("/later");
    await rejectImport(webkitFetchFailure());
    expect(probedUrls()).toEqual([down, flaky, down, flaky, down, flaky, flaky]);
    expect(reloadedAt).toEqual([`${origin}/flaky`]);
  });

  test("a probe the server never answers fails after 10 s, releasing whoever waits on it, three times at most", async () => {
    const hung = chunkUrl("hung-a1");
    probeAnswers.set(hung, "hung");
    await navigate("/hung");
    const realSetTimeout = globalThis.setTimeout;
    const deadlines: (() => void)[] = [];
    const timers = spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void, ms?: number) => {
      if (ms !== 10_000) return realSetTimeout(run, ms);
      deadlines.push(run);
      return 0;
    }) as typeof setTimeout);
    const added = spyOn(window, "addEventListener");
    const removed = spyOn(window, "removeEventListener");
    const unloadCalls = (spy: typeof added | typeof removed) =>
      spy.mock.calls.filter(([type]) => type === "beforeunload" || type === "pagehide");
    const passDeadlines = () =>
      act(async () => {
        for (const run of deadlines.splice(0)) run();
        await sleep(5);
      });
    try {
      pendingResources.push(failedFetch(hung));
      await rejectImport(webkitFetchFailure());
      await rejectImport(webkitFetchFailure());
      expect(probedUrls()).toEqual([hung]);
      expect(deadlines).toHaveLength(1);
      expect(unloadCalls(added)).toHaveLength(4);
      expect(unloadCalls(removed)).toEqual([]);

      await passDeadlines();
      expect(unloadCalls(removed)).toEqual(unloadCalls(added));
      expect(reloadedAt).toEqual([]);

      await rejectImport(webkitFetchFailure());
      await passDeadlines();
      await rejectImport(webkitFetchFailure());
      await passDeadlines();
      expect(probedUrls()).toEqual([hung, hung, hung]);
      expect(unloadCalls(removed)).toEqual(unloadCalls(added));

      await rejectImport(webkitFetchFailure());
      expect(probedUrls()).toEqual([hung, hung, hung]);
      expect(unloadCalls(removed)).toEqual(unloadCalls(added));
      expect(reloadedAt).toEqual([]);
    } finally {
      for (const spy of [timers, added, removed]) spy.mockRestore();
    }
  });

  test("a gone chunk whose reload a load already claimed does not shadow a newer one", async () => {
    const fixedNothing = chunkUrl("claimed-a1");
    const gone = chunkUrl("newer-gone-a1");
    const keyOf = (url: string) => `import() ${webkitFetchFailure().message} ${url}`;
    sessionStorage.setItem("akan.rsc.chunkReloads", JSON.stringify([keyOf(fixedNothing)]));
    probeAnswers.set(fixedNothing, 404);
    probeAnswers.set(gone, 404);
    await navigate("/shadowed");
    pendingResources.push(failedFetch(fixedNothing), failedFetch(gone));
    await rejectImport(webkitFetchFailure());

    expect(probedUrls()).toEqual([fixedNothing, gone]);
    expect(reloadedAt).toEqual([`${origin}/shadowed`]);
    expect(reloadedKeys()).toEqual([keyOf(fixedNothing), keyOf(gone)]);
  });

  test("cache hits recorded after a failed fetch, empty-bodied in WebKit, leave it to be probed", async () => {
    const gone = chunkUrl("preload-gone-a1");
    probeAnswers.set(gone, 404);
    await navigate("/warm");
    deliverResources([failedFetch(gone, { initiatorType: "link" })]);
    pendingResources.push(...Array.from({ length: 8 }, (_, n) => webkitCacheHit(chunkUrl(`cached-${n}`))));
    await rejectImport(webkitFetchFailure());

    expect(probedUrls()).toEqual([gone]);
    expect(reloadedAt).toEqual([`${origin}/warm`]);
  });

  test("a named chunk that is served falls back to a gone chunk it imports", async () => {
    const target = chunkUrl("served-target-a1");
    const dep = chunkUrl("gone-dep-a1");
    probeAnswers.set(dep, 404);
    await navigate("/rolling");
    deliverResources([failedFetch(dep, { responseStatus: 404 }), failedFetch(dep, { responseStatus: 404 })]);
    await rejectImport(chromiumGone(target));

    expect(probedUrls()).toEqual([target, dep]);
    expect(reloadedAt).toEqual([`${origin}/rolling`]);
    expect(reloadedKeys()).toEqual([`import() ${chromiumGone(target).message} ${dep}`]);
  });

  test("a named chunk is probed first, and alone when it answers 404 and its reload is not claimed", async () => {
    const busy = chunkUrl("busy-target-a1");
    const dep = chunkUrl("served-dep-a1");
    probeAnswers.set(busy, 503);
    await navigate("/named");
    pendingResources.push(failedFetch(busy, { responseStatus: 503 }), failedFetch(dep, { responseStatus: 404 }));
    await rejectImport(chromiumGone(busy));
    expect(probedUrls()).toEqual([busy, dep]);
    expect(reloadedAt).toEqual([]);

    const gone = chunkUrl("named-gone-a1");
    const unasked = chunkUrl("unasked-dep-a1");
    probeAnswers.set(gone, 404);
    pendingResources.push(failedFetch(unasked, { responseStatus: 404 }));
    await rejectImport(chromiumGone(gone));
    expect(probedUrls()).toEqual([busy, dep, gone]);
    expect(reloadedKeys()).toEqual([`import() ${chromiumGone(gone).message}`]);

    probeAnswers.set(unasked, 404);
    await navigate("/named-again");
    await rejectImport(chromiumGone(gone));
    expect(probedUrls()).toEqual([busy, dep, gone, gone, busy, unasked]);
    expect(reloadedAt).toEqual([`${origin}/named`, `${origin}/named-again`]);
    expect(reloadedKeys()).toEqual([
      `import() ${chromiumGone(gone).message}`,
      `import() ${chromiumGone(gone).message} ${unasked}`,
    ]);
  });

  test("a 404 whose reload a navigation or a pagehide skipped is probed again on the next failure", async () => {
    const gone = chunkUrl("skipped-a1");
    await navigate("/skipped");
    pendingResources.push(failedFetch(gone));
    let answer = holdProbe(gone);
    await rejectImport(webkitFetchFailure());
    await navigate("/next");
    await answer(404);
    expect(reloadedAt).toEqual([]);

    answer = holdProbe(gone);
    await rejectImport(webkitFetchFailure());
    window.dispatchEvent(new Event("pagehide"));
    await answer(404);
    expect(reloadedAt).toEqual([]);

    probeAnswers.set(gone, 404);
    await rejectImport(webkitFetchFailure());
    expect(probedUrls()).toEqual([gone, gone, gone]);
    expect(reloadedAt).toEqual([`${origin}/next`]);
  });

  test("only the four latest failed chunk fetches are probed, and one that is not gone only once", async () => {
    const failed = Array.from({ length: 6 }, (_, n) => chunkUrl(`failed-${n}`));
    await navigate("/many");
    deliverResources([
      ...failed.map((url, n) => failedFetch(url, n === 5 ? { initiatorType: "other", responseStatus: 404 } : {})),
      failedFetch(chunkUrl("served-empty-a1"), { responseStatus: 200 }),
      failedFetch(chunkUrl("loaded-a1"), { decodedBodySize: 2048 }),
      webkitCacheHit(chunkUrl("cached-a1")),
      failedFetch(chunkUrl("probed-a1"), { initiatorType: "fetch", responseStatus: 404 }),
      failedFetch("https://cdn.example.com/_akan/client/chunks/foreign-a1.js"),
      failedFetch(`${origin}/assets/asset-a1.js`),
      failedFetch(`${origin}/_akan/client/assets/font-a1.woff2`, { initiatorType: "css" }),
      failedFetch(`${origin}/_akan/client/assets/style-a1.css`, { initiatorType: "link" }),
      failedFetch(failed[1] ?? ""),
    ]);
    await rejectImport(webkitFetchFailure());
    await rejectImport(webkitFetchFailure());

    expect(probedUrls()).toEqual([...failed.slice(3), failed[1]]);
    expect(reloadedAt).toEqual([]);
  });

  test("an error that is no chunk's fetch failure, or a document a reload loaded on its path, probes nothing", async () => {
    const gone = chunkUrl("kept-a1");
    probeAnswers.set(gone, 404);
    await navigate("/home");
    pendingResources.push(failedFetch(gone));
    await rejectImport(chromiumGone("https://cdn.example.com/_akan/client/chunks/kept-a1.js"));
    await rejectImport(new TypeError("boom from module"));
    await rejectImport(new TypeError("'text/html' is not a valid JavaScript MIME type for module script 'x'."));
    await rejectImport(new SyntaxError("Unexpected token ';'"));
    const entries = spyOn(performance, "getEntriesByType").mockImplementation(
      (type) => (type === "navigation" ? [{ type: "reload" }] : []) as unknown as PerformanceEntryList,
    );
    try {
      await rejectImport(webkitFetchFailure());
      expect(probedUrls()).toEqual([]);

      await navigate("/elsewhere");
      await rejectImport(webkitFetchFailure());
      expect(probedUrls()).toEqual([gone]);
      expect(reloadedAt).toEqual([`${origin}/elsewhere`]);
    } finally {
      entries.mockRestore();
    }
  });
});
