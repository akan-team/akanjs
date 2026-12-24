import { describe, expect, test } from "bun:test";
import { DataList, Int } from "akanjs/base";
import { ConstantRegistry, MAX_PAGE_SIZE, via } from "akanjs/constant";
import type { ClientSignal } from "akanjs/fetch";
import type { SerializedSignal } from "akanjs/signal";
import { LiveReads, type LiveSubscribePolicy } from "../fetch/client/liveReads";
import { store } from "./store";
import { setTestEnv, stubSignal } from "./store.fixture";
import { StoreInstance } from "./storeInstance";
import { StoreRegistry } from "./storeRegistry";

setTestEnv("slicewindow");

const WindowItemInput = via((f) => ({ title: f(String) }));
const WindowItemObject = via(WindowItemInput, () => ({}));
const WindowItemLight = via(WindowItemObject, ["title"] as const, () => ({}));
const WindowItemFull = via(WindowItemObject, WindowItemLight, () => ({}));
const WindowItemInsight = via(WindowItemFull, (f) => ({ count: f(Int, { default: 0 }) }));
const windowItemConstant = ConstantRegistry.buildModel(
  "windowItem",
  WindowItemInput,
  WindowItemObject,
  WindowItemFull,
  WindowItemLight,
  WindowItemInsight,
  { WindowItemInput, WindowItemObject, WindowItemFull, WindowItemLight, WindowItemInsight },
);
const serializedSignal: SerializedSignal = {
  prefix: "windowItem",
  endpoint: {},
  slice: {
    byFilter: {
      args: [{ type: "search", name: "filter", refName: "Any", nullable: true }],
      live: { sort: ["latest"] },
    },
  },
};

interface ListRequest {
  args: unknown[];
  isAborted: () => boolean;
  answer: (served?: number) => void;
  fail: () => void;
}
interface WindowState {
  windowItemListByFilter: DataList<{ id: string; title: string }>;
  windowItemSelectionByFilter: DataList<{ id: string }>;
  windowItemListLoadingByFilter: boolean;
  windowItemInsightByFilter: { count: number };
  queryArgsOfWindowItemByFilter: unknown[];
  pageOfWindowItemByFilter: number;
  limitOfWindowItemByFilter: number;
  lastPageOfWindowItemByFilter: number;
  hasMoreOfWindowItemByFilter: boolean;
  isCumulativeOfWindowItemByFilter: boolean;
  sortOfWindowItemByFilter: string;
}

const idOf = (row: number) => row.toString(16).padStart(24, "0");
const rowsFrom = (skip: number, length: number, label: unknown) =>
  Array.from({ length }, (_, idx) => new WindowItemLight({ id: idOf(skip + idx), title: `${JSON.stringify(label)}` }));

let roots = 0;
const arrange = () => {
  const signal = stubSignal("windowItem", windowItemConstant, serializedSignal) as ClientSignal<"windowItem">;
  const requests: ListRequest[] = [];
  const counts = new Map<string, number>();
  const counted: unknown[] = [];
  const rooms: LiveSubscribePolicy[] = [];
  const served = {
    windowItemListByFilter: (
      filter: unknown,
      skip: number,
      limit: number,
      sort: string,
      option: { signal: AbortSignal },
    ) =>
      new Promise((resolve, reject) => {
        option.signal.addEventListener("abort", () => reject(option.signal.reason));
        requests.push({
          args: [filter, skip, limit, sort],
          isAborted: () => option.signal.aborted,
          answer: (length = 1) => resolve(LiveReads.note(rowsFrom(skip, length, filter), `read-${skip}`)),
          fail: () => reject(new Error("network gone")),
        });
      }),
    windowItemInsightByFilter: async (filter: unknown) => {
      counted.push(filter);
      return new WindowItemInsight({ count: counts.get(JSON.stringify(filter)) ?? 100 });
    },
    subscribeWindowItemLiveByFilter: (...args: unknown[]) => {
      rooms.push(args.at(-1) as LiveSubscribePolicy);
      return () => undefined;
    },
    sortValueMap: new Map([["windowItem", { latest: { createdAt: -1 } }]]),
  };
  Object.assign(signal.fetch, served);
  class WindowItemStore extends store(signal, () => ({})) {}
  StoreRegistry.register(WindowItemStore);
  roots += 1;
  const instance = new StoreInstance(StoreRegistry.merge(`windowRoot${roots}`, WindowItemStore));
  const run = (action: string, ...args: unknown[]) =>
    instance.do[`${action}WindowItemByFilter`](...args) as Promise<void>;
  const state = () => instance.get() as unknown as WindowState;
  const settle = async (length?: number) => {
    await Bun.sleep(0);
    for (const request of requests) request.answer(length);
    await Bun.sleep(0);
  };
  const open = async (filter: unknown, form: object = {}) => {
    const init = run("init", filter, form);
    await settle();
    await init;
    requests.length = 0;
    counted.length = 0;
  };
  return { run, state, settle, open, requests, rooms, counts, counted, set: instance.set };
};
const shown = (state: WindowState) => ({
  filter: state.queryArgsOfWindowItemByFilter[0],
  page: state.pageOfWindowItemByFilter,
  limit: state.limitOfWindowItemByFilter,
  sort: state.sortOfWindowItemByFilter,
  rows: [...state.windowItemListByFilter].map((row) => JSON.parse(row.title) as unknown)[0],
  isLoading: state.windowItemListLoadingByFilter,
});

describe("a list asked for another view before the last one was answered", () => {
  test("a filter typed and cleared ends on the cleared one, and its request is aborted", async () => {
    const { run, state, settle, open, requests } = arrange();
    await open("");
    const typed = run("setQueryArgsOf", "abc");
    const cleared = run("setQueryArgsOf", "");
    expect(requests[0].isAborted()).toBe(true);
    await settle();
    await Promise.all([typed, cleared]);
    expect(shown(state())).toMatchObject({ filter: "", rows: "", isLoading: false });
  });

  test("page 2, then page 1, ends on page 1", async () => {
    const { run, state, settle, open } = arrange();
    await open("");
    const moves = [run("setPageOf", 2), run("setPageOf", 1)];
    await settle();
    await Promise.all(moves);
    expect(shown(state())).toMatchObject({ page: 1, isLoading: false });
    expect(state().windowItemListByFilter.has(idOf(0))).toBe(true);
  });

  test("a change of another kind is added to the one before it, with that one's count and selection", async () => {
    const { run, state, settle, open, counts, counted } = arrange();
    counts.set('"abc"', 45);
    await open("");
    await run("select", rowsFrom(0, 1, "")[0]);
    const moves = [
      run("setQueryArgsOf", "abc"),
      run("setSortOf", "oldest"),
      run("setLimitOf", 10),
      run("setPageOf", 3),
    ];
    await settle();
    await Promise.all(moves);
    expect(shown(state())).toMatchObject({ filter: "abc", sort: "oldest", limit: 10, page: 3, rows: "abc" });
    expect(state()).toMatchObject({ windowItemInsightByFilter: { count: 45 }, lastPageOfWindowItemByFilter: 5 });
    expect(state().windowItemSelectionByFilter.length).toBe(0);

    counted.length = 0;
    const sorted = run("setSortOf", "latest");
    await settle();
    await sorted;
    expect(counted).toEqual([]);
  });

  test("a read the page makes by itself keeps the filter asked for", async () => {
    for (const readAgain of ["resync", "refresh"] as const) {
      const { run, state, settle, open, rooms } = arrange();
      await open("");
      await run("watchLive", [""]);
      await run("select", rowsFrom(0, 1, "")[0]);
      const filtered = run("setQueryArgsOf", "abc");
      if (readAgain === "resync") rooms[0].onResync?.();
      else void run("refresh", { invalidate: true });
      await settle();
      await filtered;
      expect(shown(state())).toMatchObject({ filter: "abc", rows: "abc", isLoading: false });
      expect(state().windowItemSelectionByFilter.length).toBe(0);
    }
  });

  test("a filter over a loaded-more list, read again meanwhile, starts from its first page", async () => {
    const { run, state, settle, open, requests } = arrange();
    await open("", { limit: 1 });
    const more = run("loadMoreOf");
    await settle();
    await more;
    expect(state()).toMatchObject({ isCumulativeOfWindowItemByFilter: true, windowItemListByFilter: { length: 2 } });
    const moves = [run("setQueryArgsOf", "abc"), run("refresh", { invalidate: true })];
    expect(requests.at(-1)?.args).toEqual(["abc", 0, 1, "latest"]);
    await settle();
    await Promise.all(moves);
    expect(state().isCumulativeOfWindowItemByFilter).toBe(false);
  });

  test("what failed or was seeded over is not built on", async () => {
    const { run, state, settle, open, requests, set } = arrange();
    await open("");
    const failed = run("setQueryArgsOf", "abc").catch((error: unknown) => error);
    await Bun.sleep(0);
    requests[0].fail();
    expect(await failed).toBeInstanceOf(Error);
    const sorted = run("setSortOf", "oldest");
    await settle();
    await sorted;
    expect(shown(state())).toMatchObject({ filter: "", sort: "oldest", isLoading: false });

    const left = run("setQueryArgsOf", "abc");
    set({ queryArgsOfWindowItemByFilter: ["page"], windowItemListLoadingByFilter: false });
    const paged = run("setPageOf", 2);
    await settle();
    await Promise.all([left, paged]);
    expect(shown(state())).toMatchObject({ filter: "page", page: 2, rows: "page" });
  });
});

test("a row can be selected after the filter changed", async () => {
  const { run, state, settle, open } = arrange();
  await open("");
  const filtered = run("setQueryArgsOf", "abc");
  await settle();
  await filtered;
  expect(state().windowItemSelectionByFilter).toBeInstanceOf(DataList);
  await run("select", rowsFrom(0, 1, "abc")[0]);
  expect(state().windowItemSelectionByFilter.has(idOf(0))).toBe(true);
});

test("a filter with another key is another filter", async () => {
  const { run, open, requests } = arrange();
  await open({ status: undefined });
  void run("setQueryArgsOf", { tag: "sale" });
  expect(requests).toHaveLength(1);
});

test.each([
  [3, 10, 20],
  [2, 20, 10],
  [3, 50, 25],
  [5, 20, 50],
  [3, 10, 0],
])("page %p of %p rows a page, changed to %p, still shows its first row", async (page, limit, next) => {
  const { run, state, settle, open } = arrange();
  await open("", { page, limit });
  const changed = run("setLimitOf", next);
  await settle();
  await changed;
  const first = (page - 1) * limit;
  const from = (state().pageOfWindowItemByFilter - 1) * next;
  expect(first >= from && (next === 0 || first < from + next)).toBe(true);
});

test("a loaded-more list longer than one answer keeps its rows when it is read again", async () => {
  const { run, state, requests, rooms } = arrange();
  const total = 1230;
  const answerEach = async (loading: Promise<void>) => {
    let isDone = false;
    void loading.finally(() => {
      isDone = true;
    });
    for (let at = 0; !isDone; await Bun.sleep(0))
      for (; at < requests.length; at += 1) {
        const [, skip, limit] = requests[at].args as [unknown, number, number];
        requests[at].answer(Math.max(Math.min(limit, MAX_PAGE_SIZE, total - skip), 0));
      }
    requests.length = 0;
  };
  await answerEach(run("init", "", { limit: 400 }));
  await answerEach(run("loadMoreOf"));
  await answerEach(run("loadMoreOf"));
  expect(state().windowItemListByFilter.length).toBe(1200);

  await answerEach(run("refresh", { invalidate: true }));
  expect(state().windowItemListByFilter.length).toBe(1200);
  expect(state().windowItemListByFilter.has(idOf(1199))).toBe(true);
  expect(state().hasMoreOfWindowItemByFilter).toBe(true);
  await run("watchLive", [""]);
  expect(rooms[0].reads?.cursors()).toEqual(["read-0"]);

  await answerEach(run("loadMoreOf"));
  await answerEach(run("refresh", { invalidate: true }));
  expect(state().windowItemListByFilter.length).toBe(total);
});
