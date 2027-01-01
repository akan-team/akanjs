import { afterEach, beforeEach, describe, expect, jest, mock, spyOn, test } from "bun:test";
import { DataList, Int, SLICE_META } from "akanjs/base";
import { Logger } from "akanjs/common";
import { ConstantRegistry, via } from "akanjs/constant";
import type { ClientSignal } from "akanjs/fetch";
import type { LiveEventPayload, SerializedSignal } from "akanjs/signal";
import { LiveReread } from "./liveReread";
import { ReadOrder } from "./ReadOrder";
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
/** Moves the clock the test holds, and lets what became due finish. */
const pass = async (ms: number) => void (await jest.advanceTimersByTimeAsync(ms));
const firstWait = 200;
const page = globalThis as { document?: unknown };

let random: ReturnType<typeof spyOn<Math, "random">>;
beforeEach(() => {
  jest.useFakeTimers();
  random = spyOn(Math, "random").mockReturnValue(1);
});
afterEach(() => {
  random.mockRestore();
  jest.useRealTimers();
  Reflect.deleteProperty(page, "document");
});

const arrange = async (sort: string, rows: Row[], { limit = 20, watch = true } = {}) => {
  const held = { hold: null as Promise<unknown> | null, slowMs: 0, isAway: false };
  const server = { rows: [...rows], ...held, open: 0, mostOpen: 0, cut: 0 };
  let tell: (event: LiveEventPayload) => void = () => undefined;
  let resync: () => void = () => undefined;
  const inOrder = () => {
    const [[path, direction]] = Object.entries(sorts[sort as keyof typeof sorts]);
    const keyOf = (row: Row) => (row as unknown as { [key: string]: string | number | Date })[path];
    return server.rows.toSorted((a, b) => (keyOf(a) < keyOf(b) ? -direction : direction));
  };
  const listOf = mock(async (_group: string, skip: number, take: number, _sort: string, option?: object) => {
    const answer = inOrder()
      .slice(skip, take ? skip + take : undefined)
      .map((row) => new RereadLight(row as never));
    server.open += 1;
    server.mostOpen = Math.max(server.mostOpen, server.open);
    await server.hold;
    if (server.slowMs) await new Promise((resolve) => setTimeout(resolve, server.slowMs));
    server.open -= 1;
    if (server.isAway) throw Object.assign(new Error("away"), { error: "base.error.gatewayTimeout" });
    const { signal } = option as { signal: AbortSignal };
    if (signal.aborted) {
      server.cut += 1;
      throw signal.reason;
    }
    return answer;
  });
  const countOf = mock(async () => new RereadInsight({ count: server.rows.length }));
  const signals = () => listOf.mock.calls.map((call) => (call.at(-1) as { signal: AbortSignal }).signal);
  const calls: { [key: string]: unknown } = {
    sortValueMap: new Map([["rereadItem", sorts]]),
    rereadItemListInGroup: listOf,
    rereadItemInsightInGroup: countOf,
    updateRereadItem: async (id: string, data: Row) => {
      const row = Object.assign(server.rows.find((held) => held.id === id) as Row, data, { id });
      return new RereadFull(row as never);
    },
    createRereadItem: async (data: Row) => {
      const row = { ...rowOf(data.name, data.place), ...data, id: rowOf(data.name).id };
      server.rows.push(row);
      return new RereadFull(row as never);
    },
    subscribeRereadItemLiveInGroup: (...args: unknown[]) => {
      tell = args.at(-2) as typeof tell;
      resync = (args.at(-1) as { onResync: () => void }).onResync;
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
  await pass(2);
  listOf.mockClear();
  countOf.mockClear();
  const names = () =>
    [...((instance.get() as { [key: string]: unknown }).rereadItemListInGroup as DataList<Row>)].map(
      ({ name }) => name,
    );
  const enter = (row: Row, viewers?: number) => {
    server.rows.push(row);
    tell({ op: "enter", id: row.id, light: row, viewers });
  };
  /** Puts the rows on screen as a page drawn by a server whose clock is `aheadMs` before this one does. */
  const draw = (aheadMs: number) => {
    const list = new DataList(inOrder().map((row) => new RereadLight(row as never) as unknown as Row));
    const drawnAt = new Date(Date.now() + aheadMs);
    instance.set({
      rereadItemListInGroup: list,
      rereadItemInitListInGroup: list,
      rereadItemInitAtInGroup: drawnAt,
    } as never);
  };
  return {
    act,
    countOf,
    draw,
    enter,
    instance,
    listOf,
    names,
    server,
    signals,
    tell: (event: LiveEventPayload) => tell(event),
    resync: () => resync(),
  };
};

describe("a live list whose rows the page cannot place", () => {
  test("shows the new rows after one read for all of them", async () => {
    const { enter, listOf, names } = await arrange("named", [rowOf("Bread"), rowOf("Eggs")]);
    for (const name of ["Dates", "Apples", "Cheese"]) {
      enter(rowOf(name));
      await pass(10);
    }
    expect(names()).toEqual(["Bread", "Eggs"]);
    await pass(firstWait + 50);
    expect(names()).toEqual(["Apples", "Bread", "Cheese", "Dates", "Eggs"]);
    expect(listOf).toHaveBeenCalledTimes(1);
    await pass(2 * firstWait);
    expect(listOf).toHaveBeenCalledTimes(1);
  });

  test("is read again for an event that names no row", async () => {
    const { listOf, names, server, tell } = await arrange("latest", [rowOf("Bread")]);
    server.rows[0].name = "Rye bread";
    tell({ op: "invalidate", id: "" });
    await pass(firstWait + 50);
    expect(names()).toEqual(["Rye bread"]);
    expect(listOf).toHaveBeenCalledTimes(1);
  });

  test("asks nothing for a row it can place, nor for a changed one that stays where it is", async () => {
    const { enter, listOf, names, server, tell } = await arrange("latest", [rowOf("Bread", 0, 1)]);
    enter(rowOf("Eggs", 0, 2));
    expect(names()).toEqual(["Eggs", "Bread"]);
    tell({ op: "update", id: server.rows[0].id, light: { ...server.rows[0], name: "Rye bread" } });
    expect(names()).toEqual(["Eggs", "Rye bread"]);
    await pass(firstWait + 50);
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
    await pass(firstWait + 50);
    expect(listOf).not.toHaveBeenCalled();
    rename("Flour", "Apples");
    await pass(firstWait + 50);
    expect(names()).toEqual(["Apples", "Bread"]);
    await pass(2 * firstWait);
    rename("Apples", "Cheese");
    expect(names()).toEqual(["Cheese", "Bread"]);
    await pass(2 * firstWait + 50);
    expect(names()).toEqual(["Bread", "Cheese"]);
    expect(listOf).toHaveBeenCalledTimes(2);
  });

  test("reads for the viewer's own fields of a row that a change lifts into the window", async () => {
    const rows = [rowOf("Apples", 1), rowOf("Bread", 3), rowOf("Cheese", 4)];
    const { names, server, tell } = await arrange("placed", rows, { limit: 2 });
    server.rows[2].place = 0;
    tell({ op: "update", id: rows[2].id, light: { ...server.rows[2], name: "For nobody" }, own: ["name"] });
    expect(names()).toEqual(["For nobody", "Apples"]);
    await pass(10_000);
    expect(names()).toEqual(["Cheese", "Apples"]);
  });

  test("counts nothing anew for the viewer's own fields of a changed row, and does for a row that came or was missed", async () => {
    const { countOf, enter, instance, listOf, names, resync, server, tell } = await arrange("latest", [rowOf("Bread")]);
    const count = () =>
      (instance.get() as unknown as { rereadItemInsightInGroup: { count: number } }).rereadItemInsightInGroup.count;
    for (const name of ["Rye bread", "Brown bread", "White bread"]) {
      server.rows[0].name = name;
      tell({ op: "update", id: server.rows[0].id, light: { ...server.rows[0], name: "For nobody" }, own: ["name"] });
      await pass(10_000);
      expect(names()).toEqual([name]);
    }
    expect(listOf).toHaveBeenCalledTimes(3);
    expect(countOf).not.toHaveBeenCalled();
    const eggs = rowOf("Eggs", 0, 2);
    server.rows.push(eggs);
    tell({ op: "enter", id: eggs.id, light: { ...eggs, name: "For nobody" }, own: ["name"] });
    expect(count()).toBe(2);
    await pass(10_000);
    expect(names()).toEqual(["Eggs", "White bread"]);
    expect([count(), countOf.mock.calls.length]).toEqual([2, 1]);
    server.rows.push(rowOf("Dates", 0, 3));
    resync();
    await pass(10_000);
    expect([count(), countOf.mock.calls.length]).toEqual([3, 2]);
    enter(rowOf("Cheese", 0, 4));
    expect([count(), countOf.mock.calls.length]).toEqual([4, 2]);
  });

  test("keeps a row that fell past the last one shown as the last one, without a read", async () => {
    const rows = [rowOf("Apples", 1), rowOf("Bread", 3), rowOf("Cheese", 4), rowOf("Dates", 5)];
    const { instance, listOf, names, server, tell } = await arrange("placed", rows, { limit: 2 });
    const [apples, bread] = server.rows;
    bread.place = 2;
    tell({ op: "update", id: bread.id, light: { ...bread } });
    expect(names()).toEqual(["Apples", "Bread"]);
    apples.place = 9;
    tell({ op: "update", id: apples.id, light: { ...apples } });
    expect(names()).toEqual(["Bread", "Apples"]);
    expect(instance.get()).toMatchObject({ hasMoreOfRereadItemInGroup: true, rereadItemInsightInGroup: { count: 4 } });
    apples.place = 1;
    tell({ op: "update", id: apples.id, light: { ...apples } });
    expect(names()).toEqual(["Apples", "Bread"]);
    await pass(5_000);
    expect(listOf).not.toHaveBeenCalled();
  });

  test("follows one's own change of the last row shown, though the answer comes before the event", async () => {
    const rows = [rowOf("Bread", 1), rowOf("Dates", 3), rowOf("Eggs", 5)];
    const { act, listOf, names, tell } = await arrange("placed", rows, { limit: 2 });
    await act.updateRereadItem(rows[1].id, { name: "Dates", place: 9 });
    tell({ op: "update", id: rows[1].id, light: { ...rows[1] } });
    expect(names()).toEqual(["Bread", "Dates"]);
    await pass(5_000);
    expect(listOf).not.toHaveBeenCalled();
  });

  test.each(["by its answer", "ahead of the server"])(
    "brings the next row where one's own change, shown %s, sends the last one past it",
    async (shown) => {
      const [apples, bread, cheese] = [rowOf("Apples"), rowOf("Bread"), rowOf("Cheese")];
      const { act, instance, listOf, names, server, tell } = await arrange("named", [apples, bread, cheese], {
        limit: 2,
      });
      if (shown === "by its answer") await act.updateRereadItem(bread.id, { name: "Dates", place: 0 });
      else {
        (instance.do as unknown as { setRereadItem: (row: unknown) => void }).setRereadItem(
          new RereadLight({ ...bread, name: "Dates" } as never),
        );
        Object.assign(server.rows.find(({ id }) => id === bread.id) as Row, { name: "Dates" });
      }
      expect(names()).toEqual(["Apples", "Dates"]);
      tell({ op: "update", id: bread.id, light: { ...bread, name: "Dates" } });
      await pass(firstWait + 50);
      expect([names(), listOf.mock.calls.length]).toEqual([["Apples", "Cheese"], 1]);
      tell({ op: "update", id: apples.id, light: { ...apples } });
      await pass(60_000);
      expect(listOf).toHaveBeenCalledTimes(1);
    },
  );

  test("loads the rows that belong before one that fell to the end", async () => {
    const rows = [1, 2, 3, 4, 5].map((place) => rowOf(`Item ${place}`, place));
    const { act, listOf, names, server, tell } = await arrange("placed", rows, { limit: 3 });
    const move = (at: number, place: number) => {
      server.rows[at].place = place;
      tell({ op: "update", id: server.rows[at].id, light: { ...server.rows[at] } });
    };
    move(0, 9);
    move(4, 7);
    expect(names()).toEqual(["Item 2", "Item 3", "Item 5"]);
    await act.loadMoreOfRereadItemInGroup();
    expect(names()).toEqual(["Item 2", "Item 3", "Item 4", "Item 5", "Item 1"]);
    expect(listOf).toHaveBeenCalledTimes(1);
  });

  test("grows with every load of more rows, though many of those shown fell to the end", async () => {
    const rows = Array.from("abcdefabcdef", (_, idx) => ({ ...rowOf("a", idx), id: `${idx}`.padStart(24, "0") }));
    const { act, names, server, instance, tell } = await arrange("placed", rows, { limit: 2 });
    const length = () =>
      (instance.get() as unknown as { rereadItemListInGroup: DataList<Row> }).rereadItemListInGroup.length;
    await act.loadMoreOfRereadItemInGroup();
    await act.loadMoreOfRereadItemInGroup();
    for (const [idx, row] of server.rows.slice(0, 3).entries()) {
      row.place = 20 + idx;
      tell({ op: "update", id: row.id, light: { ...row } });
    }
    const shown = length();
    await act.loadMoreOfRereadItemInGroup();
    expect(names().length).toBeGreaterThan(shown);
  });

  test("loads on from the last row shown where that one only rose", async () => {
    const rows = [1, 3, 4, 5].map((place) => rowOf(`Item ${place}`, place));
    const { act, listOf, names, server, tell } = await arrange("placed", rows, { limit: 2 });
    server.rows[1].place = 2;
    tell({ op: "update", id: server.rows[1].id, light: { ...server.rows[1] } });
    await act.loadMoreOfRereadItemInGroup();
    expect(names()).toEqual(["Item 1", "Item 3", "Item 4", "Item 5"]);
    expect(listOf.mock.calls.at(-1)?.slice(1, 3)).toEqual([2, 2]);
  });

  test("finds no place beside a row whose value only the app has changed so far", async () => {
    const rows = [1, 2, 3, 4].map((place) => rowOf(`Item ${place}`, place));
    const { act, names, tell } = await arrange("placed", rows, { limit: 2 });
    const fallen = { ...rows[1], place: 9 };
    act.setRereadItem(fallen);
    tell({ op: "update", id: rows[3].id, light: { ...rows[3], place: 5 } });
    expect(names()).toEqual(["Item 1", "Item 2"]);
    tell({ op: "update", id: fallen.id, light: { ...fallen } });
    expect(names()).toEqual(["Item 1", "Item 2"]);
  });

  test("keeps a change made ahead of the server on screen until the server has it", async () => {
    const rows = [1, 2, 3, 4].map((place) => rowOf(`Item ${place}`, place));
    const { act, instance } = await arrange("placed", rows, { limit: 2 });
    const placeOf = (name: string) =>
      [...(instance.get() as unknown as { rereadItemListInGroup: DataList<Row> }).rereadItemListInGroup].find(
        (row) => row.name === name,
      )?.place;
    act.setRereadItem({ ...rows[0], place: 9 });
    expect(placeOf("Item 1")).toBe(9);
    await pass(20);
    expect(placeOf("Item 1")).toBe(9);
  });

  test("shows every row the app sets at once, though one of them goes past the last one shown", async () => {
    const rows = [1, 2, 3, 4].map((place) => rowOf(`Item ${place}`, place));
    const { act, instance } = await arrange("placed", rows, { limit: 2 });
    act.setRereadItem({ ...rows[0], place: 9 }, { ...rows[1], name: "Renamed" });
    const names = [
      ...(instance.get() as unknown as { rereadItemListInGroup: DataList<Row> }).rereadItemListInGroup,
    ].map(({ name }) => name);
    expect(names).toContain("Renamed");
  });

  test("takes no row from the room of the arguments it had before", async () => {
    const { act, enter, names } = await arrange("latest", [rowOf("Bread", 0, 1)]);
    await act.setQueryArgsOfRereadItemInGroup("b");
    enter(rowOf("Eggs", 0, 2));
    expect(names()).toEqual(["Bread"]);
  });

  test("hears its room where the component that watches made its dates a moment after the load", async () => {
    const { act, enter, names } = await arrange("latest", [rowOf("Bread", 0, 1)], { watch: false });
    await act.initRereadItemInGroup(new Date(1_000), { sort: "latest", limit: 20 });
    await act.watchLiveRereadItemInGroup([new Date(1_001)]);
    await pass(2);
    enter(rowOf("Eggs", 0, 2));
    expect(names()).toEqual(["Eggs", "Bread"]);
  });

  test("puts no row behind the last one shown while the server holds others before it", async () => {
    const rows = [rowOf("Apples", 1), rowOf("Bread", 2), rowOf("Cheese", 3), rowOf("Dates", 4)];
    const { act, enter, names, server, tell } = await arrange("placed", rows, { limit: 2 });
    const [apples] = server.rows.splice(0, 1);
    tell({ op: "leave", id: apples.id });
    enter(rowOf("Eggs", 5));
    expect(names()).toEqual(["Bread"]);
    await act.loadMoreOfRereadItemInGroup();
    expect(names()).toEqual(["Bread", "Cheese", "Dates"]);
  });

  test("is read for its count too where another sort or page brought the rows alone", async () => {
    const { act, enter, instance, listOf, names } = await arrange("named", [rowOf("Bread"), rowOf("Eggs")]);
    const count = () =>
      (instance.get() as unknown as { rereadItemInsightInGroup: { count: number } }).rereadItemInsightInGroup.count;
    enter(rowOf("Dates"));
    await act.setLimitOfRereadItemInGroup(10);
    expect(names()).toEqual(["Bread", "Dates", "Eggs"]);
    expect(count()).toBe(3);
    await pass(5_000);
    expect(listOf).toHaveBeenCalledTimes(1);
  });

  test("is counted after a drop though another limit cuts off the read that follows it", async () => {
    const { act, instance, names, resync, server } = await arrange("latest", [rowOf("Bread")]);
    server.rows.push(rowOf("Eggs", 0, 2));
    server.slowMs = 50;
    resync();
    await pass(10);
    const limited = act.setLimitOfRereadItemInGroup(10);
    await pass(60);
    await limited;
    expect(names()).toEqual(["Eggs", "Bread"]);
    const { rereadItemInsightInGroup } = instance.get() as unknown as { rereadItemInsightInGroup: { count: number } };
    expect(rereadItemInsightInGroup.count).toBe(2);
  });

  test("counts a row that another limit brought ahead of its event", async () => {
    const rows = [rowOf("Bread", 0, 1), rowOf("Cheese", 0, 2), rowOf("Dates", 0, 3)];
    const { act, instance, listOf, names, server, tell } = await arrange("latest", rows, { limit: 1 });
    const count = () =>
      (instance.get() as unknown as { rereadItemInsightInGroup: { count: number } }).rereadItemInsightInGroup.count;
    const eggs = rowOf("Eggs", 0, 4);
    server.rows.push(eggs);
    await act.setLimitOfRereadItemInGroup(2);
    expect(names()).toEqual(["Eggs", "Dates"]);
    tell({ op: "enter", id: eggs.id, light: eggs });
    expect(count()).toBe(4);
    await pass(5_000);
    expect(listOf).toHaveBeenCalledTimes(1);
  });

  test("shows the person's own new row without the wait, counted once", async () => {
    const { act, instance, listOf, names, server, tell } = await arrange("named", [rowOf("Bread")]);
    const create = act.createRereadItem({ name: "Apples", place: 0 }, { sliceName: "rereadItemInGroup" });
    const [row] = [rowOf("Apples")];
    tell({ op: "enter", id: row.id, light: row });
    await create;
    await pass(10);
    expect(server.rows).toHaveLength(2);
    expect(names()).toEqual(["Apples", "Bread"]);
    tell({ op: "enter", id: row.id, light: row });
    await pass(firstWait + 50);
    expect(listOf).toHaveBeenCalledTimes(1);
    const { rereadItemInsightInGroup } = instance.get() as unknown as { [key: string]: { count: number } };
    expect(rereadItemInsightInGroup.count).toBe(2);
  });

  test("keeps its rows and the pages loaded while it reads", async () => {
    const rows = ["Bread", "Cheese", "Dates", "Eggs"].map((name) => rowOf(name));
    const { act, enter, instance, names, server } = await arrange("named", rows, { limit: 2 });
    await act.loadMoreOfRereadItemInGroup();
    expect(names()).toHaveLength(4);
    const { promise, resolve: release } = Promise.withResolvers<void>();
    server.hold = promise;
    enter(rowOf("Apples"));
    await pass(firstWait + 50);
    const during = instance.get() as { [key: string]: unknown };
    expect(during.rereadItemListLoadingInGroup).toBe(true);
    expect(during.isRefreshingOfRereadItemInGroup).toBe(true);
    expect(names()).toEqual(["Bread", "Cheese", "Dates", "Eggs"]);
    release();
    await pass(5);
    expect(names()).toEqual(["Apples", "Bread", "Cheese", "Dates", "Eggs"]);
    expect((instance.get() as { [key: string]: unknown }).hasMoreOfRereadItemInGroup).toBe(false);
  });

  test("is read again on return where it was left while it asked for its pushed-out rows", async () => {
    const rows = Array.from({ length: 6 }, (_, idx) => rowOf(`Item ${idx}`, 0, idx + 1));
    const { act, listOf, names, resync, server } = await arrange("latest", rows, { limit: 3 });
    await act.loadMoreOfRereadItemInGroup();
    server.rows.push(rowOf("Missed", 0, 10));
    listOf.mockClear();
    server.slowMs = 100;
    resync();
    await pass(150);
    expect(listOf).toHaveBeenCalledTimes(2);
    await act.watchLiveRereadItemInGroup(null);
    await pass(500);
    server.rows.push(rowOf("Written meanwhile", 0, 11));
    await act.watchLiveRereadItemInGroup(["a"]);
    await pass(10_000);
    expect(names().slice(0, 2)).toEqual(["Written meanwhile", "Missed"]);
  });

  test("reads one after another while events outrun a slow server, and ends on every row", async () => {
    const { enter, listOf, names, server } = await arrange("named", [rowOf("Bread")], { limit: 0 });
    server.slowMs = 8_000;
    for (let at = 0; at < 120; at += 1) {
      enter(rowOf(`Item ${String(at).padStart(3, "0")}`));
      await pass(500);
    }
    expect(names().length).toBeGreaterThan(60);
    expect(listOf.mock.calls.length).toBeLessThanOrEqual(Math.ceil(60_000 / server.slowMs));
    expect(server.mostOpen).toBe(1);
    await pass(60_000);
    expect(names()).toHaveLength(121);
    expect(server.cut).toBe(0);
    const reads = listOf.mock.calls.length;
    await pass(60_000);
    expect(listOf).toHaveBeenCalledTimes(reads);
  });

  test("does not cut off the next rows being loaded", async () => {
    const rows = ["Bread", "Cheese", "Dates", "Eggs"].map((name) => rowOf(name));
    const { act, enter, listOf, names, server, signals } = await arrange("named", rows, { limit: 2 });
    const { promise, resolve: release } = Promise.withResolvers<void>();
    server.hold = promise;
    const more = act.loadMoreOfRereadItemInGroup();
    enter(rowOf("Flour"));
    await pass(firstWait + 100);
    expect(listOf).toHaveBeenCalledTimes(1);
    expect(signals()[0].aborted).toBe(false);
    server.hold = null;
    release();
    await more;
    expect(names()).toEqual(["Bread", "Cheese", "Dates", "Eggs"]);
  });

  test("misses no row where one leaves while the next ones are being loaded", async () => {
    const rows = ["Bread", "Cheese", "Dates", "Eggs", "Flour"].map((name) => rowOf(name));
    const { act, listOf, names, server, tell } = await arrange("named", rows, { limit: 2 });
    server.slowMs = 50;
    const more = act.loadMoreOfRereadItemInGroup();
    server.rows.shift();
    tell({ op: "leave", id: rows[0].id });
    await pass(110);
    await more;
    expect(names()).toEqual(["Cheese", "Dates", "Eggs"]);
    expect(listOf).toHaveBeenCalledTimes(2);
  });

  test("shows a row as it is by now where it changed while the next ones are being loaded", async () => {
    const rows = ["Bread", "Cheese", "Dates", "Eggs"].map((name, place) => rowOf(name, 0, 9 - place));
    const { act, names, server, tell } = await arrange("latest", rows, { limit: 2 });
    server.slowMs = 50;
    const more = act.loadMoreOfRereadItemInGroup();
    rows[2].name = "Figs";
    tell({ op: "update", id: rows[2].id, light: { ...rows[2] } });
    server.rows.pop();
    tell({ op: "leave", id: rows[3].id });
    await pass(110);
    await more;
    expect(names()).toEqual(["Bread", "Cheese", "Figs"]);
  });

  test.each([
    ["fails", 3],
    ["is answered", 2],
  ])("owes the read that the person's own refresh cut off only where that one %s", async (ends, reads) => {
    const { act, enter, listOf, names, server } = await arrange("named", [rowOf("Bread")]);
    server.slowMs = 100;
    enter(rowOf("Dates"));
    await pass(firstWait - 20);
    while (!listOf.mock.calls.length) await pass(10);
    const refreshing = act.refreshRereadItemInGroup().catch(() => undefined);
    await pass(50);
    server.isAway = ends === "fails";
    await pass(100);
    await refreshing;
    server.isAway = false;
    await pass(60_000);
    expect([names(), listOf.mock.calls.length]).toEqual([["Bread", "Dates"], reads]);
  });

  test("is not read once nobody watches it, and a read on its way ends", async () => {
    const { act, enter, listOf, server, signals } = await arrange("named", [rowOf("Bread")]);
    enter(rowOf("Apples"));
    await act.watchLiveRereadItemInGroup(null);
    await pass(firstWait + 50);
    expect(listOf).not.toHaveBeenCalled();

    await act.watchLiveRereadItemInGroup(["a"]);
    await pass(5);
    listOf.mockClear();
    server.slowMs = 100;
    enter(rowOf("Dates"));
    await pass(firstWait + 20);
    expect(listOf).toHaveBeenCalledTimes(1);
    await act.watchLiveRereadItemInGroup(null);
    await pass(5);
    expect(signals()[0].aborted).toBe(true);
  });

  test("a create into a list nobody watches reads nothing", async () => {
    const { act, listOf } = await arrange("named", [rowOf("Bread")], { watch: false });
    await act.createRereadItem({ name: "Apples", place: 0 }, { sliceName: "rereadItemInGroup" });
    await pass(firstWait + 50);
    expect(listOf).not.toHaveBeenCalled();
  });

  test("waits for a hand on the page, and for a hidden page to be shown", async () => {
    const screen = Object.assign(new EventTarget(), { visibilityState: "visible" });
    page.document = screen;
    const { enter, listOf } = await arrange("named", [rowOf("Bread")]);
    enter(rowOf("Apples"));
    for (let i = 0; i < 4; i += 1) {
      await pass(100);
      screen.dispatchEvent(new Event(i % 2 ? "scroll" : "input"));
    }
    expect(listOf).not.toHaveBeenCalled();
    await pass(850);
    expect(listOf).toHaveBeenCalledTimes(1);

    await pass(2 * firstWait);
    screen.visibilityState = "hidden";
    enter(rowOf("Dates"));
    await pass(3 * firstWait);
    expect(listOf).toHaveBeenCalledTimes(1);
    screen.visibilityState = "visible";
    screen.dispatchEvent(new Event("visibilitychange"));
    await pass(20);
    expect(listOf).toHaveBeenCalledTimes(2);
  });
});

describe.each([
  ["behind", 60_000],
  ["ahead of", -60_000],
])("a live list drawn by a server, on a device whose clock is a minute %s the server's", (_, aheadMs) => {
  const visit = async () => {
    const page = await arrange("named", [rowOf("Bread")], { watch: false });
    page.draw(aheadMs);
    await page.act.watchLiveRereadItemInGroup(["a"]);
    await pass(5);
    return page;
  };

  test("shows another's new row after a read, and the person's own at once", async () => {
    const { act, enter, listOf, names } = await visit();
    await act.createRereadItem({ name: "Apples", place: 0 }, { sliceName: "rereadItemInGroup" });
    await pass(10);
    expect(names()).toEqual(["Apples", "Bread"]);
    enter(rowOf("Dates"));
    await pass(2 * firstWait);
    expect(names()).toEqual(["Apples", "Bread", "Dates"]);
    expect(listOf).toHaveBeenCalledTimes(2);
  });

  test("makes a read it owes since a reconnect once the server answers again", async () => {
    const warn = spyOn(Logger, "warn").mockImplementation(() => undefined);
    const window = Object.assign(new EventTarget(), { location: new URL("https://localhost/") });
    Object.assign(page, {
      window,
      document: Object.assign(new EventTarget(), { visibilityState: "visible", cookie: "" }),
    });
    try {
      const { listOf, names, resync, server } = await visit();
      server.rows.push(rowOf("Apples"));
      server.isAway = true;
      resync();
      await pass(5);
      expect(names()).toEqual(["Bread"]);
      server.isAway = false;
      listOf.mockClear();
      window.dispatchEvent(new Event("online"));
      await pass(5);
      expect(names()).toEqual(["Apples", "Bread"]);
      window.dispatchEvent(new Event("online"));
      await pass(5);
      expect(listOf).toHaveBeenCalledTimes(1);
    } finally {
      Reflect.deleteProperty(page, "window");
      warn.mockRestore();
    }
  });

  test("is read once when it is shown again with the rows it was left with, and not when the page drew new ones", async () => {
    const { act, draw, listOf, names, server } = await visit();
    await act.watchLiveRereadItemInGroup(null);
    server.rows.push(rowOf("Apples"));
    await pass(1_000);
    await act.watchLiveRereadItemInGroup(["a"]);
    await pass(5);
    expect(names()).toEqual(["Apples", "Bread"]);
    expect(listOf).toHaveBeenCalledTimes(1);

    await act.watchLiveRereadItemInGroup(null);
    await pass(1_000);
    draw(aheadMs);
    await act.watchLiveRereadItemInGroup(["a"]);
    await pass(10_000);
    expect(listOf).toHaveBeenCalledTimes(1);
  });
});

describe("a clock that is set right while the page is open", () => {
  test("does not hold back the rows that come after it was turned back an hour", async () => {
    const screen = Object.assign(new EventTarget(), { visibilityState: "visible" });
    page.document = screen;
    const { enter, listOf, names } = await arrange("named", [rowOf("Bread")]);
    enter(rowOf("Apples"));
    await pass(firstWait + 50);
    expect(listOf).toHaveBeenCalledTimes(1);
    screen.dispatchEvent(new Event("scroll"));
    jest.setSystemTime(Date.now() - 3_600_000);
    enter(rowOf("Dates"));
    await pass(2_000);
    expect(names()).toEqual(["Apples", "Bread", "Dates"]);
    await pass(60_000);
    expect(listOf).toHaveBeenCalledTimes(2);
  });
});

describe("the wait before a live list is read again", () => {
  const rereadOf = (slowMs = 0) => {
    const readsAt: number[] = [];
    const start = Date.now();
    const order = new ReadOrder();
    const server = { isRefusing: false };
    const read = async () => {
      const begun = order.begin();
      readsAt.push(Date.now() - start);
      if (slowMs) await new Promise((resolve) => setTimeout(resolve, slowMs));
      if (!server.isRefusing) order.landed(begun);
    };
    return { again: new LiveReread({ read, order, isLoading: () => false }), order, readsAt, server };
  };
  const readsWhileBusy = async ({ again, readsAt }: ReturnType<typeof rereadOf>, ms: number) => {
    const before = readsAt.length;
    for (let at = 0; at < ms; at += 500) {
      again.ask();
      await pass(500);
    }
    return readsAt.length - before;
  };
  const readsOf = async (count: number, viewers?: number) => {
    const pages = Array.from({ length: count }, () => rereadOf());
    pages.forEach(({ again }, idx) => {
      random.mockReturnValue(idx / count);
      again.ask({ viewers });
    });
    await pass(60_000);
    return pages.flatMap(({ readsAt }) => readsAt);
  };

  test("is under a second for a few viewers, and spreads a thousand over ten", async () => {
    const few = await readsOf(50);
    expect(few).toHaveLength(50);
    expect(Math.min(...few)).toBeGreaterThanOrEqual(200);
    expect(Math.max(...few)).toBeLessThanOrEqual(1_000);

    const crowd = await readsOf(1_000, 1_000);
    const perSecond = Object.values(Object.groupBy(crowd, (at) => Math.floor(at / 1_000))).map(
      (reads) => reads?.length,
    );
    expect(crowd).toHaveLength(1_000);
    expect(Math.max(...crowd)).toBeLessThanOrEqual(10_000);
    expect(Math.max(...perSecond.map(Number))).toBeLessThan(200);
  });

  test("grows to five seconds while writes keep coming, and is short again after a quiet while", async () => {
    random.mockReturnValue(0);
    const { again, readsAt } = rereadOf();
    const asksAt: number[] = [];
    const start = Date.now();
    for (const quietMs of [0, 100, 100, 100, 100, 20_000]) {
      await pass(quietMs);
      asksAt.push(Date.now() - start);
      again.ask();
      while (readsAt.length < asksAt.length) await pass(100);
    }
    expect(readsAt.map((at, idx) => at - (asksAt[idx] ?? 0))).toEqual([1_000, 2_000, 4_000, 5_000, 5_000, 1_000]);
  });

  test("stays spread for a crowd whose reads are slower than the writes", async () => {
    const slowMs = 5_000;
    const { again, readsAt } = rereadOf(slowMs);
    for (let at = 0; at < 60; at += 1) {
      again.ask({ viewers: 1_000 });
      await pass(500);
    }
    const gaps = readsAt.slice(1).map((at, idx) => at - (readsAt[idx] ?? 0) - slowMs);
    expect(gaps.length).toBeGreaterThan(2);
    for (const gap of gaps) expect(gap).toBeGreaterThanOrEqual(2_000);
  });

  test("grows to a minute while no read brings anything, and is short again once one does", async () => {
    random.mockReturnValue(0);
    const page = rereadOf();
    page.server.isRefusing = true;
    expect(await readsWhileBusy(page, 600_000)).toBeLessThanOrEqual(15);
    page.server.isRefusing = false;
    page.order.landed(page.order.begin());
    expect(await readsWhileBusy(page, 60_000)).toBeGreaterThanOrEqual(10);
  });

  test("grows with the time a server takes to answer", async () => {
    random.mockReturnValue(0);
    const quick = await readsWhileBusy(rereadOf(100), 120_000);
    const slow = await readsWhileBusy(rereadOf(3_000), 120_000);
    expect(quick).toBeGreaterThanOrEqual(20);
    expect(slow).toBeLessThanOrEqual(10);
  });
});
