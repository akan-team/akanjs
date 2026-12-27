import "../../test/registerDom";
import { afterAll, beforeAll, describe, expect, jest, spyOn, test } from "bun:test";
import { TransformStream } from "node:stream/web";
import { act } from "react";
import { NavigationGuards } from "../../client/navigationGuards";
import { PendingNavigation } from "../../client/pendingNavigation";
import { RedirectCircle } from "../../client/redirectCircle";
import { RouterHistory } from "../../client/routerHistory";
import { readRscShallowQuery } from "../../client/rscShallowQuery";
import { parseSearchParams } from "../../common/parseSearchParams";
import { StaleReads } from "../../fetch/staleReads";
import {
  AKAN_RSC_CURRENT_STATE_HEADER,
  AKAN_RSC_PATCH_HEAD_SAFE_HEADER,
  AKAN_RSC_PATCH_HEAD_SNAPSHOT_HEADER,
  AKAN_RSC_PATCH_SEGMENT_PATH_HEADER,
  AKAN_RSC_PATCH_START_INDEX_HEADER,
  AKAN_RSC_PATCH_START_SEGMENT_HEADER,
  AKAN_RSC_RESPONSE_STATE_HEADER,
  type AkanHeadSnapshotV1,
  type AkanRouterStateV1,
  decodeAkanRouterState,
  encodeAkanHeadSnapshot,
  encodeAkanRouterState,
  encodeAkanRscPatchSegmentPath,
} from "../shared/routeState";
import * as outletModule from "./rscSegmentOutlet";

const origin = "http://localhost";
const outletId = "akan-outlet";
const account = {
  read: () => /jwt:test=(\w+)/.exec(document.cookie)?.[1] ?? "nobody",
  write: (name: string | null) => {
    const entry = name ? `jwt:test=${name}; path=/` : "jwt:test=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/";
    // eslint-disable-next-line unicorn/no-document-cookie -- the jar `/__rsc` is sent with.
    document.cookie = entry;
  },
};

/** Mulberry32: the same seed plays the same moves. */
const rollOf = (seed: number) => {
  let at = seed;
  return () => {
    at = (at + 0x6d2b79f5) | 0;
    let mixed = Math.imul(at ^ (at >>> 15), 1 | at);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
};

//? The test DOM drops the entries ahead when one is rewritten, which no browser does.
class TabHistory {
  scrollRestoration = "auto";
  #entries: { href: string; state: unknown }[];
  #at = 0;
  constructor() {
    this.#entries = [{ href: window.location.href, state: null }];
  }
  get length() {
    return this.#entries.length;
  }
  get state() {
    return this.#entries[this.#at]?.state ?? null;
  }
  #show(href: string) {
    (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL(href);
  }
  pushState(state: unknown, _title: string, href: string = window.location.href) {
    const entry = { href: new URL(href, window.location.href).href, state: structuredClone(state) };
    this.#entries.splice(this.#at + 1, Number.POSITIVE_INFINITY, entry);
    this.#at += 1;
    this.#show(entry.href);
  }
  replaceState(state: unknown, _title: string, href: string = window.location.href) {
    const entry = { href: new URL(href, window.location.href).href, state: structuredClone(state) };
    this.#entries[this.#at] = entry;
    this.#show(entry.href);
  }
  go(steps: number) {
    setTimeout(() => {
      const entry = this.#entries[this.#at + steps];
      if (!entry || !steps) return;
      this.#at += steps;
      this.#show(entry.href);
      window.dispatchEvent(new PopStateEvent("popstate", { state: entry.state }));
    }, 1);
  }
  back() {
    this.go(-1);
  }
  forward() {
    this.go(1);
  }
}

interface World {
  version: number;
  refused: Set<string>;
  latency: () => number;
  asks: { path: string; at: number }[];
}
const world: World = { version: 0, refused: new Set(), latency: () => 5, asks: [] };
const flight = (value: unknown) => `0:${JSON.stringify(value)}\n`;
const frameOf = (path: string) => path.split("/")[1] ?? "";
const stateOf = (url: URL): AkanRouterStateV1 => ({
  version: 1,
  href: url.href,
  routeId: url.pathname,
  segments: [
    { key: "root", path: "/", kind: "root-layout" },
    { key: `page:${url.pathname}`, path: url.pathname, kind: "page" },
  ],
  headKey: `${frameOf(url.pathname)} ${account.read()}`,
});
const textOf = (url: URL) => [url.pathname, url.search, account.read(), world.version].join("|");

/** One server: a page of the frame on screen comes as a patch, any other whole, and a refused one sends elsewhere. */
const answer = (url: URL, headers: Headers): Response => {
  const isPrivate = !url.pathname.startsWith("/open/");
  const isLetIn = !isPrivate || (account.read() !== "nobody" && !world.refused.has(url.pathname));
  if (!isLetIn)
    return new Response("{}", {
      headers: {
        "X-Akan-Redirect": "/open/door",
        "X-Akan-Redirect-Method": "replace",
        "X-Akan-Redirect-Status": "307",
      },
    });
  const state = stateOf(url);
  const from = decodeAkanRouterState(headers.get(AKAN_RSC_CURRENT_STATE_HEADER));
  const title: AkanHeadSnapshotV1 = { version: 1, nodes: [{ tag: "title", text: url.pathname }] };
  const shared = { "Content-Type": "text/x-component", [AKAN_RSC_RESPONSE_STATE_HEADER]: encodeAkanRouterState(state) };
  if (from?.headKey === state.headKey)
    return new Response(flight(textOf(url)), {
      headers: {
        ...shared,
        "X-Akan-Rsc-Partial": "patch",
        [AKAN_RSC_PATCH_START_INDEX_HEADER]: "1",
        [AKAN_RSC_PATCH_START_SEGMENT_HEADER]: `page:${url.pathname}`,
        [AKAN_RSC_PATCH_SEGMENT_PATH_HEADER]: encodeAkanRscPatchSegmentPath(state.segments.map(({ key }) => key)),
        [AKAN_RSC_PATCH_HEAD_SAFE_HEADER]: "1",
        [AKAN_RSC_PATCH_HEAD_SNAPSHOT_HEADER]: encodeAkanHeadSnapshot(title) ?? "",
      },
    });
  const outlet = ["$", "$L1", null, { segmentKey: "slot:root:1", children: textOf(url) }];
  const body = [
    ["$", "nav", "n", { children: [frameOf(url.pathname), account.read(), world.version, Date.now()].join("|") }],
    ["$", "main", "m", { children: outlet }],
  ];
  const head = ["$", "$L2", null, { layouts: { version: 1, nodes: [] }, page: title }];
  const html = [
    ["$", "head", "h", { children: head }],
    ["$", "body", "b", { children: body }],
  ];
  const modules = ["AkanSegmentOutlet", "AkanRouteHead"].map(
    (name, index) => `${index + 1}:I${JSON.stringify([outletId, [], name])}\n`,
  );
  return new Response(`${modules.join("")}${flight(["$", "html", null, { children: html }])}`, { headers: shared });
};

const elapse = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const drawn = () => {
  const [path = "", search = "", by = "", version = ""] = (document.querySelector("main")?.textContent ?? "").split(
    "|",
  );
  const frame = (document.querySelector("nav")?.textContent ?? "").split("|");
  return {
    path,
    search,
    by,
    version: Number(version),
    frame: frame[0],
    frameBy: frame[1],
    frameVersion: Number(frame[2]),
    frameAt: Number(frame[3]),
  };
};
const here = () => window.location.pathname + window.location.search;
/** The query the page on screen reads: what a change in place wrote over it, or its own. */
const queryRead = () => JSON.stringify(readRscShallowQuery() ?? parseSearchParams(drawn().search));

const paths = ["/room/1", "/room/2", "/room/3", "/desk/1", "/desk/2", "/open/hall"];
const windows = ["/window/1", "/desk/9", "/room/9"];

describe("rscClient model", () => {
  const originalFetch = globalThis.fetch;
  const originalHistory = Object.getOwnPropertyDescriptor(window, "history");
  let scrolledTo = 0;

  beforeAll(async () => {
    process.env.AKAN_PUBLIC_APP_NAME = "test";
    process.env.AKAN_PUBLIC_REPO_NAME = "akanjs";
    process.env.AKAN_PUBLIC_SERVE_DOMAIN = "akanjs.com";
    jest.useFakeTimers();
    (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL(`${origin}/open/start`);
    Object.defineProperty(window, "history", { configurable: true, value: new TabHistory() });
    Object.assign(window, {
      scrollTo: (_x: number, y: number) => {
        scrolledTo = y;
      },
    });
    Object.defineProperty(window, "scrollY", { configurable: true, get: () => scrolledTo });
    const first = `0:["$","html",null,{"children":[["$","head","h",{}],["$","body","b",{"children":["$","main",null,{"children":"/open/start||nobody|0"}]}]]}]\n`;
    Object.assign(globalThis, {
      TransformStream,
      __webpack_require__: Object.assign((id: string) => (id === outletId ? outletModule : {}), { u: () => "" }),
      __webpack_chunk_load__: async () => undefined,
      __RSC_CHUNKS__: [[1, first]],
      __RSC_CLOSED__: true,
      fetch: async (input: string | URL, init?: RequestInit) => {
        const url = new URL(new URL(String(input)).searchParams.get("url") ?? "/", origin);
        const signal = init?.signal;
        world.asks.push({ path: url.pathname, at: Date.now() });
        signal?.throwIfAborted();
        const response = answer(url, new Headers(init?.headers));
        return await new Promise<Response>((resolve, reject) => {
          setTimeout(() => resolve(response), world.latency());
          signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
        });
      },
    });
    document.documentElement.innerHTML = "<head></head><body><main>/open/start||nobody|0</main></body>";
    await act(async () => {
      await import("./rscClient");
      await jest.advanceTimersByTimeAsync(50);
    });
  });
  afterAll(() => {
    jest.useRealTimers();
    globalThis.fetch = originalFetch;
    if (originalHistory) Object.defineProperty(window, "history", originalHistory);
  });

  const go = (href: string, options: { replace?: boolean; shallow?: boolean } = {}) =>
    void globalThis.__AKAN_RSC_NAVIGATE__?.(href, options)?.catch(() => undefined);
  const write = () => {
    world.version += 1;
    StaleReads.mark();
  };

  const play = async (seed: number, log?: (line: string) => void) => {
    const roll = rollOf(seed);
    const pick = <Item,>(items: readonly Item[]): Item => items[Math.floor(roll() * items.length)] as Item;
    const faults: string[] = [];
    let refreshed = 0;
    const accounts = new Set(["ada"]);
    const told = (line: string) => {
      const pending = PendingNavigation.entry();
      log?.(
        `${line} | ${here()} shows {${Object.values(drawn()).join(" ")}} asks ${world.asks.length}${pending ? ` loading ${pending.href}` : ""}`,
      );
    };
    world.refused.clear();
    world.latency = () => pick([0, 5, 60, 700]);
    account.write("ada");
    await act(async () => {
      window.dispatchEvent(new Event("pointerdown"));
      globalThis.__AKAN_RSC_CLEAR_CACHE__?.();
      go(pick(paths));
    });
    await elapse(3_000);

    const moves = {
      push: () => go(pick(paths)),
      replace: () => go(pick(paths), { replace: true }),
      inPlace: () => go(`${window.location.pathname}?pane=${pick(["a", "b"])}`, { shallow: true }),
      back: () => window.history.back(),
      forward: () => window.history.forward(),
      write,
      refresh: () => {
        refreshed = world.version;
        void globalThis.__AKAN_RSC_REFRESH__?.();
      },
      scroll: () => {
        scrolledTo = Math.floor(roll() * 900) + 1;
      },
      refuse: () => void world.refused.add(pick(paths)),
      letIn: () => world.refused.clear(),
      switch: () => account.write(pick(["ada", "bob"])),
    };
    const often = ["push", "push", "push", "push", "inPlace", "inPlace", "back", "back", "forward", "write"] as const;
    const kinds = [...often, "replace", "refresh", "scroll", "refuse", "letIn", "switch"] as const;
    for (let turn = Math.floor(roll() * 8) + 1; turn > 0; turn -= 1) {
      const kind = pick(kinds);
      await act(async () => {
        window.dispatchEvent(new Event("pointerdown"));
        moves[kind]();
        accounts.add(account.read());
      });
      await elapse(pick([0, 3, 40, 900, 2_500, 16_000]));
      told(kind);
    }
    await elapse(5_000);
    told("settled");
    const isRight = (when: string) => {
      const page = drawn();
      if (page.path !== window.location.pathname) faults.push(`${when}: ${here()} shows ${page.path}`);
      else if (queryRead() !== JSON.stringify(parseSearchParams(window.location.search)))
        faults.push(`${when}: ${here()} reads ${queryRead()}`);
      if (page.frame && (page.frame !== frameOf(page.path) || page.frameBy !== page.by))
        faults.push(`${when}: ${page.path} of ${page.by} stands in the ${page.frame} frame of ${page.frameBy}`);
      if (document.title && document.title !== page.path)
        faults.push(`${when}: ${page.path} is titled ${document.title}`);
      if (PendingNavigation.entry()) faults.push(`${when}: ${here()} is still loading`);
    };
    isRight("settled");
    if (drawn().version < refreshed) faults.push(`settled: ${here()} never got the refresh it was asked for`);

    //? The window over it: whatever happened before, the page left for it comes back as it was left, or not at all.
    world.latency = () => 700;
    const left = { ...drawn(), href: here(), query: queryRead() };
    scrolledTo = Math.floor(roll() * 900) + 1;
    const offset = scrolledTo;
    await act(async () => go(pick(windows)));
    await elapse(3_000);
    const change = pick(["none", "none", "write", "wait", "leave", "refuse", "refresh"] as const);
    const askedAt = Math.min(
      left.frameAt || Number.POSITIVE_INFINITY,
      Math.max(0, ...world.asks.filter(({ path }) => path === left.path).map(({ at }) => at)),
    );
    const kept = world.asks.length;
    await act(async () => {
      if (change === "write") write();
      else if (change === "leave") account.write("bob");
      else if (change === "refuse") {
        world.refused.add(left.path);
        write();
      } else if (change === "refresh") moves.refresh();
    });
    if (change === "wait") await elapse(16_000);
    if (change === "refresh") await elapse(3_000);
    told(`window, ${change}`);
    const asksBefore = change === "refresh" ? world.asks.length : kept;
    await act(async () => window.history.back());
    await elapse(20);
    const first = { ...drawn(), query: queryRead() };
    told("back, at once");
    const mayStay = change !== "leave" && change !== "refresh" && accounts.size < 2;
    const isAsLeft = change === "none" && Math.min(left.version, left.frameVersion || left.version) === world.version;
    if (first.path !== left.path || here() !== left.href) {
      if (mayStay) faults.push(`back: ${left.href} is not drawn at once after ${change}`);
    } else {
      if (first.by !== account.read()) faults.push(`back: shows what ${first.by} saw to ${account.read()}`);
      if (mayStay && (first.version !== left.version || first.query !== left.query))
        faults.push(`back: ${left.href} is not as it was left after ${change}`);
      if (scrolledTo !== offset) faults.push(`back: stands at ${scrolledTo}, was left at ${offset}`);
    }
    await elapse(4_000);
    told("back, settled");
    const asked = world.asks.slice(asksBefore).filter(({ path }) => path === left.path).length;
    const isRecent = Date.now() - 4_020 - askedAt < 14_000;
    if (isAsLeft && mayStay && isRecent && asked) faults.push(`back: ${left.href} is asked for again, unchanged`);
    if ((change === "write" || change === "wait") && asked !== 1)
      faults.push(`back: ${left.href} is asked for ${asked} times after ${change}`);
    if (change === "write" && drawn().version !== world.version)
      faults.push(`back: ${left.href} stays as before the write`);
    if (change === "refuse" && !left.path.startsWith("/open/")) {
      if (window.location.pathname !== "/open/door") faults.push(`back: a refused ${left.href} stays on screen`);
      await act(async () => go(left.path));
      await elapse(20);
      if (drawn().path === left.path) faults.push(`back: a refused ${left.href} is drawn again`);
      await elapse(3_000);
    }
    isRight("back");
    return faults;
  };

  const count = Number(process.env.CSR_MODEL_RUNS ?? 60);
  const firstSeed = Number(process.env.CSR_MODEL_SEED ?? 1);
  const shown = Number(process.env.CSR_MODEL_SHOW ?? 0);

  const playAll = async () => {
    const warned = spyOn(console, "warn").mockImplementation(() => undefined);
    RedirectCircle.drawn();
    const faults: string[] = [];
    for (let seed = firstSeed; seed < firstSeed + count; seed += 1) {
      const lines: string[] = [];
      const found = await play(seed, seed === shown ? (line) => lines.push(line) : undefined);
      if (lines.length) process.stdout.write(`${lines.join("\n")}\n`);
      faults.push(...found.map((fault) => `${seed}: ${fault}`));
    }
    warned.mockRestore();
    expect(faults).toEqual([]);
  };

  test(`draws the page a window was opened over at once and as it was left, whatever ${count} random plans did`, async () => {
    await playAll();
  }, 3_600_000);

  test(`does so with the router undoing a Back from a page not come yet, whatever ${count} random plans did`, async () => {
    const owner = { asks: () => false, routeShown: (href: string) => href, landedBack: () => undefined };
    new RouterHistory({ ...owner, guards: new NavigationGuards() }).ensureState();
    await playAll();
  }, 3_600_000);
});
