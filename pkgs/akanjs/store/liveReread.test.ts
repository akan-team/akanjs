import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { DataList, Int, SLICE_META } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import type { ClientSignal } from "akanjs/fetch";
import type { LiveEventPayload, SerializedSignal } from "akanjs/signal";
import { LiveReread } from "./liveReread";
import { store } from "./store";
import { setTestEnv } from "./store.fixture";
import { StoreInstance } from "./storeInstance";
import { StoreRegistry } from "./storeRegistry";

setTestEnv("livereread");

const RereadInput = via((f) => ({ name: f(String), place: f(Int, { default: 0 }) }));
const RereadObject = via(RereadInput, (f) => ({ memo: f(String).optional() }));
const RereadLight = via(RereadObject, ["name", "place"] as const, () => ({}));
const RereadFull = via(RereadObject, RereadLight, () => ({}));
const RereadInsight = via(RereadFull, (f) => ({ count: f(Int, { default: 0 }) }));
const constant = ConstantRegistry.buildModel(
  "rereadItem",
  RereadInput,
  RereadObject,
  RereadFull,
  RereadLight,
  RereadInsight,
  { RereadInput, RereadObject, RereadFull, RereadLight, RereadInsight },
);

interface Row {
  id: string;
  name: string;
  place: number;
  createdAt: Date;
}
const rowOf = (name: string, place = 0, at = 1): Row => ({
  id: name
    .toLowerCase()
    .padEnd(24, "0")
    .replaceAll(/[^0-9a-f]/g, "a"),
  name,
  place,
  createdAt: new Date(at),
});
const serializedSignal: SerializedSignal = {
  prefix: "rereadItem",
  endpoint: {},
  slice: {
    "": { args: [{ type: "search", name: "query", refName: "String", nullable: true }] },
    inGroup: { args: [{ type: "param", name: "group", refName: "String" }], live: { sort: ["latest", "placed"] } },
  },
};
const sorts = {
  latest: { createdAt: -1 as const },
  placed: { place: 1 as const },
  named: { name: 1 as const },
  oldest: { createdAt: 1 as const },
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const firstWait = 200;
const page = globalThis as { document?: unknown };

const arrange = async (sort: string, rows: Row[], { limit = 20, watch = true } = {}) => {
  const server = { rows: [...rows], hold: null as Promise<void> | null };
  let tell: (event: LiveEventPayload) => void = () => undefined;
  const inOrder = () => {
    const [[path, direction]] = Object.entries(sorts[sort as keyof typeof sorts]);
    const keyOf = (row: Row) => (row as unknown as { [key: string]: string | number | Date })[path];
    return server.rows.toSorted((a, b) => (keyOf(a) < keyOf(b) ? -direction : direction));
  };
  const listOf = mock(async (_group: string, skip: number, take: number, _sort: string, option?: object) => {
    const answer = inOrder()
      .slice(skip, skip + take)
      .map((row) => new RereadLight(row as never));
    await server.hold;
    const { signal } = option as { signal: AbortSignal };
    if (signal.aborted) throw signal.reason;
    return answer;
  });
  const signals = () => listOf.mock.calls.map((call) => (call.at(-1) as { signal: AbortSignal }).signal);
  const calls: { [key: string]: unknown } = {
    sortValueMap: new Map([["rereadItem", sorts]]),
    rereadItemListInGroup: listOf,
    rereadItemInsightInGroup: async () => new RereadInsight({ count: server.rows.length }),
    createRereadItem: async (data: Row) => {
      const row = { ...rowOf(data.name, data.place), ...data, id: rowOf(data.name).id };
      server.rows.push(row);
      return new RereadFull(row as never);
    },
    subscribeRereadItemLiveInGroup: (...args: unknown[]) => {
      tell = args.at(-2) as typeof tell;
      return () => undefined;
    },
  };
  const signal = {
    refName: "rereadItem",
    _slice: { [SLICE_META]: {} },
    cnst: constant,
    fetch: new Proxy(calls, { get: (target, key: string) => (target[key] ??= async () => null) }),
    serializedSignal,
    slices: [],
  } as unknown as ClientSignal<"rereadItem">;
  class RereadStore extends store(signal, () => ({})) {}
  StoreRegistry.register(RereadStore);
  const instance = new StoreInstance(StoreRegistry.merge(`rereadRoot${Math.random()}`, RereadStore));
  const act = instance.do as unknown as { [key: string]: (...args: unknown[]) => Promise<void> };
  await act.initRereadItemInGroup("a", { sort, limit });
  if (watch) await act.watchLiveRereadItemInGroup(["a"]);
  await sleep(2);
  listOf.mockClear();
  const names = () =>
    [...((instance.get() as { [key: string]: unknown }).rereadItemListInGroup as DataList<Row>)].map(
      ({ name }) => name,
    );
  const enter = (row: Row, viewers?: number) => {
    server.rows.push(row);
    tell({ op: "enter", id: row.id, light: row, viewers });
  };
  return { act, enter, instance, listOf, names, server, signals, tell: (event: LiveEventPayload) => tell(event) };
};

describe("a live list whose rows the page cannot place", () => {
  let random: ReturnType<typeof spyOn<Math, "random">>;
  beforeEach(() => {
    random = spyOn(Math, "random").mockReturnValue(1);
  });
  afterEach(() => {
    random.mockRestore();
    Reflect.deleteProperty(page, "document");
  });

  test("shows the new rows after one read for all of them", async () => {
    const { enter, listOf, names } = await arrange("named", [rowOf("Bread"), rowOf("Eggs")]);
    for (const name of ["Dates", "Apples", "Cheese"]) {
      enter(rowOf(name));
      await sleep(10);
    }
    expect(names()).toEqual(["Bread", "Eggs"]);
    await sleep(firstWait + 50);
    expect(names()).toEqual(["Apples", "Bread", "Cheese", "Dates", "Eggs"]);
    expect(listOf).toHaveBeenCalledTimes(1);
    await sleep(2 * firstWait);
    expect(listOf).toHaveBeenCalledTimes(1);
  });

  test("is read again for an event that names no row", async () => {
    const { listOf, names, server, tell } = await arrange("latest", [rowOf("Bread")]);
    server.rows[0].name = "Rye bread";
    tell({ op: "invalidate", id: "" });
    await sleep(firstWait + 50);
    expect(names()).toEqual(["Rye bread"]);
    expect(listOf).toHaveBeenCalledTimes(1);
  });

  test("asks nothing for a row it can place, nor for a changed one that stays where it is", async () => {
    const { enter, listOf, names, server, tell } = await arrange("latest", [rowOf("Bread", 0, 1)]);
    enter(rowOf("Eggs", 0, 2));
    expect(names()).toEqual(["Eggs", "Bread"]);
    tell({ op: "update", id: server.rows[0].id, light: { ...server.rows[0], name: "Rye bread" } });
    expect(names()).toEqual(["Eggs", "Rye bread"]);
    await sleep(firstWait + 50);
    expect(listOf).not.toHaveBeenCalled();
  });

  test("follows a row that another value moves, one from below the window included", async () => {
    const rows = [rowOf("Bread"), rowOf("Dates"), rowOf("Eggs")];
    const { listOf, names, server, tell } = await arrange("named", rows, { limit: 2 });
    const rename = (from: string, name: string) => {
      const row = server.rows.find((held) => held.name === from) ?? rowOf(from);
      row.name = name;
      tell({ op: "update", id: row.id, light: { ...row } });
    };
    rename("Eggs", "Flour");
    await sleep(firstWait + 50);
    expect(listOf).not.toHaveBeenCalled();
    rename("Flour", "Apples");
    await sleep(firstWait + 50);
    expect(names()).toEqual(["Apples", "Bread"]);
    await sleep(2 * firstWait);
    rename("Apples", "Cheese");
    expect(names()).toEqual(["Cheese", "Bread"]);
    await sleep(2 * firstWait + 50);
    expect(names()).toEqual(["Bread", "Cheese"]);
    expect(listOf).toHaveBeenCalledTimes(2);
  });

  test("shows the person's own new row without the wait, counted once", async () => {
    const { act, instance, listOf, names, server, tell } = await arrange("named", [rowOf("Bread")]);
    const create = act.createRereadItem({ name: "Apples", place: 0 }, { sliceName: "rereadItemInGroup" });
    const [row] = [rowOf("Apples")];
    tell({ op: "enter", id: row.id, light: row });
    await create;
    await sleep(10);
    expect(server.rows).toHaveLength(2);
    expect(names()).toEqual(["Apples", "Bread"]);
    tell({ op: "enter", id: row.id, light: row });
    await sleep(firstWait + 50);
    expect(listOf).toHaveBeenCalledTimes(1);
    const { rereadItemInsightInGroup } = instance.get() as unknown as { [key: string]: { count: number } };
    expect(rereadItemInsightInGroup.count).toBe(2);
  });

  test("keeps its rows and the pages loaded while it reads", async () => {
    const rows = ["Bread", "Cheese", "Dates", "Eggs"].map((name) => rowOf(name));
    const { act, enter, instance, names, server } = await arrange("named", rows, { limit: 2 });
    await act.loadMoreOfRereadItemInGroup();
    expect(names()).toHaveLength(4);
    let release = () => {};
    server.hold = new Promise((resolve) => {
      release = resolve;
    });
    enter(rowOf("Apples"));
    await sleep(firstWait + 50);
    const during = instance.get() as { [key: string]: unknown };
    expect(during.rereadItemListLoadingInGroup).toBe(true);
    expect(during.isRefreshingOfRereadItemInGroup).toBe(true);
    expect(names()).toEqual(["Bread", "Cheese", "Dates", "Eggs"]);
    release();
    await sleep(5);
    expect(names()).toEqual(["Apples", "Bread", "Cheese", "Dates"]);
    expect((instance.get() as { [key: string]: unknown }).hasMoreOfRereadItemInGroup).toBe(true);
  });

  test("does not cut off the next rows being loaded", async () => {
    const rows = ["Bread", "Cheese", "Dates", "Eggs"].map((name) => rowOf(name));
    const { act, enter, listOf, names, server, signals } = await arrange("named", rows, { limit: 2 });
    let release = () => {};
    server.hold = new Promise((resolve) => {
      release = resolve;
    });
    const more = act.loadMoreOfRereadItemInGroup();
    enter(rowOf("Flour"));
    await sleep(firstWait + 100);
    expect(listOf).toHaveBeenCalledTimes(1);
    expect(signals()[0].aborted).toBe(false);
    server.hold = null;
    release();
    await more;
    expect(names()).toEqual(["Bread", "Cheese", "Dates", "Eggs"]);
  });

  test("is not read once nobody watches it, and a read on its way ends", async () => {
    const { act, enter, listOf, server, signals } = await arrange("named", [rowOf("Bread")]);
    enter(rowOf("Apples"));
    await act.watchLiveRereadItemInGroup(null);
    await sleep(firstWait + 50);
    expect(listOf).not.toHaveBeenCalled();

    await act.watchLiveRereadItemInGroup(["a"]);
    server.hold = sleep(100);
    enter(rowOf("Dates"));
    await sleep(firstWait + 20);
    expect(listOf).toHaveBeenCalledTimes(1);
    await act.watchLiveRereadItemInGroup(null);
    await sleep(5);
    expect(signals()[0].aborted).toBe(true);
  });

  test("a create into a list nobody watches reads nothing", async () => {
    const { act, listOf } = await arrange("named", [rowOf("Bread")], { watch: false });
    await act.createRereadItem({ name: "Apples", place: 0 }, { sliceName: "rereadItemInGroup" });
    await sleep(firstWait + 50);
    expect(listOf).not.toHaveBeenCalled();
  });

  test("waits for a hand on the page, and for a hidden page to be shown", async () => {
    const screen = Object.assign(new EventTarget(), { visibilityState: "visible" });
    page.document = screen;
    const { enter, listOf } = await arrange("named", [rowOf("Bread")]);
    enter(rowOf("Apples"));
    for (let i = 0; i < 4; i += 1) {
      await sleep(100);
      screen.dispatchEvent(new Event(i % 2 ? "scroll" : "input"));
    }
    expect(listOf).not.toHaveBeenCalled();
    await sleep(850);
    expect(listOf).toHaveBeenCalledTimes(1);

    await sleep(2 * firstWait);
    screen.visibilityState = "hidden";
    enter(rowOf("Dates"));
    await sleep(3 * firstWait);
    expect(listOf).toHaveBeenCalledTimes(1);
    screen.visibilityState = "visible";
    screen.dispatchEvent(new Event("visibilitychange"));
    await sleep(20);
    expect(listOf).toHaveBeenCalledTimes(2);
  });
});

describe("the wait before a live list is read again", () => {
  const waitsOf = async (viewers: number | undefined, asks: number) => {
    const waits: number[] = [];
    const timer = spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void, ms: number) => {
      waits.push(ms);
      queueMicrotask(run);
      return 0;
    }) as unknown as typeof setTimeout);
    try {
      let readAt = 0;
      const read = async () => {
        readAt = Date.now();
      };
      for (let i = 0; i < asks; i += 1) {
        const again = new LiveReread({ read, readAt: () => readAt, isLoading: () => false });
        readAt = 0;
        again.ask({ viewers });
        await Promise.resolve();
      }
      return waits;
    } finally {
      timer.mockRestore();
    }
  };

  test("is under a second for a few viewers, and spreads a thousand over ten", async () => {
    const few = await waitsOf(undefined, 500);
    expect(Math.min(...few)).toBeGreaterThanOrEqual(200);
    expect(Math.max(...few)).toBeLessThanOrEqual(1_000);

    const crowd = await waitsOf(1_000, 1_000);
    const perSecond = new Map<number, number>();
    for (const wait of crowd)
      perSecond.set(Math.floor(wait / 1_000), (perSecond.get(Math.floor(wait / 1_000)) ?? 0) + 1);
    expect(Math.max(...crowd)).toBeLessThanOrEqual(10_000);
    expect(Math.max(...perSecond.values())).toBeLessThan(200);
  });

  test("grows to five seconds while writes keep coming, and is short again after a quiet while", async () => {
    const now = spyOn(Date, "now");
    const random = spyOn(Math, "random").mockReturnValue(0);
    const waits: number[] = [];
    let due = () => {};
    const timer = spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void, ms: number) => {
      waits.push(ms);
      due = run;
      return 0;
    }) as unknown as typeof setTimeout);
    try {
      let at = 1_000_000;
      let readAt = 0;
      now.mockImplementation(() => at);
      const read = async () => {
        readAt = at;
      };
      const again = new LiveReread({ read, readAt: () => readAt, isLoading: () => false });
      const askAfter = async (ms: number) => {
        at += ms;
        again.ask();
        at += waits.at(-1) ?? 0;
        due();
        await Promise.resolve();
        await Promise.resolve();
      };
      for (let i = 0; i < 5; i += 1) await askAfter(100);
      await askAfter(20_000);
      expect(waits).toEqual([1_000, 2_000, 4_000, 5_000, 5_000, 1_000]);
    } finally {
      timer.mockRestore();
      now.mockRestore();
      random.mockRestore();
    }
  });
});
