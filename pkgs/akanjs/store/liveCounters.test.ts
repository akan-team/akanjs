import { afterEach, beforeEach, describe, expect, jest, mock, spyOn, test } from "bun:test";
import { DataList, Int, SLICE_META } from "akanjs/base";
import { Logger } from "akanjs/common";
import { ConstantRegistry, via } from "akanjs/constant";
import type { ClientSignal } from "akanjs/fetch";
import type { LiveEventPayload, SerializedSignal } from "akanjs/signal";
import { store } from "./store";
import { setTestEnv } from "./store.fixture";
import { StoreInstance } from "./storeInstance";
import { StoreRegistry } from "./storeRegistry";

setTestEnv("livecounters");

const ErrandInput = via((f) => ({ name: f(String), done: f(Boolean, { default: false }) }));
const ErrandObject = via(ErrandInput, () => ({}));
const ErrandLight = via(ErrandObject, ["name", "done"] as const, () => ({}));
const ErrandFull = via(ErrandObject, ErrandLight, () => ({}));
const ErrandInsight = via(ErrandFull, (f) => ({
  count: f(Int, { default: 0, accumulate: {} }),
  doneCount: f(Int, { default: 0, accumulate: { done: true } }),
}));
const CountInsight = via(ErrandFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) }));
const constantOf = (refName: string, Insight: typeof ErrandInsight) =>
  ConstantRegistry.buildModel(refName, ErrandInput, ErrandObject, ErrandFull, ErrandLight, Insight, {
    ErrandInput,
    ErrandObject,
    ErrandFull,
    ErrandLight,
    Insight,
  });
const constants = {
  errand: constantOf("errand", ErrandInsight),
  parcel: constantOf("parcel", CountInsight as unknown as typeof ErrandInsight),
};

interface Row {
  id: string;
  name: string;
  done: boolean;
  createdAt: Date;
  updatedAt?: Date;
}
let made = 0;
const rowOf = (name: string, done = false): Row => {
  made += 1;
  return { id: made.toString(16).padStart(24, "0"), name, done, createdAt: new Date(made) };
};
const shopping = () => ["Bread", "Eggs", "Milk", "Tea"].map((name) => rowOf(name));

const pass = async (ms: number) => void (await jest.advanceTimersByTimeAsync(ms));
const soon = 250;

let random: ReturnType<typeof spyOn<Math, "random">>;
let warn: ReturnType<typeof spyOn<typeof Logger, "warn">>;
beforeEach(() => {
  jest.useFakeTimers();
  random = spyOn(Math, "random").mockReturnValue(1);
  warn = spyOn(Logger, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  random.mockRestore();
  warn.mockRestore();
  jest.useRealTimers();
});

const open = async (
  rows: Row[],
  {
    refName = "errand",
    sort = "latest",
    isCodeHere = true,
    ...form
  }: { refName?: keyof typeof constants; sort?: string; isCodeHere?: boolean; limit?: number; insight?: boolean } = {},
) => {
  if (isCodeHere) await import("./liveCounters");
  const Model = refName.replace(/^./, (letter) => letter.toUpperCase());
  const constant = constants[refName];
  const server = {
    rows: [...rows],
    hold: null as Promise<unknown> | null,
    afterCreate: null as Promise<unknown> | null,
    refusal: null as string | null,
    cut: 0,
  };
  let tell: (event: LiveEventPayload) => void = () => undefined;
  const answered = async <T>(answer: T, signal?: AbortSignal) => {
    const { refusal } = server;
    await server.hold;
    if (signal?.aborted) {
      server.cut += 1;
      throw signal.reason;
    }
    if (refusal) throw Object.assign(new Error(refusal), { error: refusal });
    return answer;
  };
  const signalIn = (args: unknown[]) => (args.at(-1) as { signal?: AbortSignal } | undefined)?.signal;
  const listOf = mock(async (...args: unknown[]) => {
    const [, skip, limit, sortKey] = args as [string, number, number, string];
    const inOrder = server.rows.toSorted((a, b) =>
      sortKey === "named" ? a.name.localeCompare(b.name) : +b.createdAt - +a.createdAt,
    );
    const shown = inOrder.slice(skip, limit ? skip + limit : undefined);
    return await answered(
      shown.map((row) => new constant.light(row as never)),
      signalIn(args),
    );
  });
  const insightOf = mock(async (...args: unknown[]) => {
    const inGroup = args[0] === "a" ? server.rows : [];
    const doneCount = inGroup.filter(({ done }) => done).length;
    return await answered(new constant.insight({ count: inGroup.length, doneCount } as never), signalIn(args));
  });
  const calls: { [key: string]: unknown } = {
    sortValueMap: new Map([[refName, { latest: { createdAt: -1 }, named: { name: 1 } }]]),
    [`${refName}ListInGroup`]: listOf,
    [`${refName}InsightInGroup`]: insightOf,
    [`create${Model}`]: async (data: Row) => {
      const row = { ...rowOf(data.name), done: data.done };
      server.rows.push(row);
      await server.afterCreate;
      return new constant.full(row as never);
    },
    [`update${Model}`]: async (id: string, data: Row) => {
      const row = Object.assign(server.rows.find((held) => held.id === id) as Row, data, { id, updatedAt: new Date() });
      return new constant.full(row as never);
    },
    [`remove${Model}`]: async (id: string) => {
      const row = server.rows.find((held) => held.id === id) as Row;
      server.rows = server.rows.filter((held) => held !== row);
      return new constant.full({ ...row, removedAt: new Date() } as never);
    },
    [`subscribe${Model}LiveInGroup`]: (...args: unknown[]) => {
      tell = args.at(-2) as typeof tell;
      return () => undefined;
    },
  };
  const serializedSignal: SerializedSignal = {
    prefix: refName,
    endpoint: {},
    slice: {
      "": { args: [{ type: "search", name: "query", refName: "String", nullable: true }] },
      inGroup: { args: [{ type: "param", name: "group", refName: "String" }], live: { sort: ["latest"] } },
    },
  };
  const signal = {
    refName,
    _slice: { [SLICE_META]: {} },
    cnst: constant,
    fetch: new Proxy(calls, { get: (target, key: string) => (target[key] ??= async () => null) }),
    serializedSignal,
    slices: [],
  } as unknown as ClientSignal<"errand">;
  class ErrandStore extends store(signal, () => ({})) {}
  StoreRegistry.register(ErrandStore);
  const instance = new StoreInstance(StoreRegistry.merge(`errandRoot${Math.random()}${made}`, ErrandStore));
  const act = instance.do as unknown as { [key: string]: (...args: unknown[]) => Promise<void> };
  await act[`init${Model}InGroup`]("a", { sort, limit: 20, ...form });
  await act[`watchLive${Model}InGroup`](["a"]);
  await pass(2);
  listOf.mockClear();
  insightOf.mockClear();
  const state = () => instance.get() as unknown as { [key: string]: unknown };
  const counted = () => {
    const { count, doneCount } = state()[`${refName}InsightInGroup`] as { count: number; doneCount: number };
    return [doneCount, count];
  };
  /** Another person checks the row, or takes the check away. */
  const check = (name: string, done = true, viewers?: number) => {
    const row = server.rows.find((held) => held.name === name) as Row;
    row.done = done;
    tell({ op: "update", id: row.id, light: { ...row }, viewers });
  };
  const add = (row: Row) => {
    server.rows.push(row);
    tell({ op: "enter", id: row.id, light: { ...row } });
  };
  const drop = (name: string) => {
    const row = server.rows.find((held) => held.name === name) as Row;
    server.rows = server.rows.filter((held) => held !== row);
    tell({ op: "leave", id: row.id });
  };
  const names = () => [...(state()[`${refName}ListInGroup`] as DataList<Row>)].map(({ name }) => name);
  /** Puts numbers on screen as a page the server drew does, under the same arguments. */
  const draw = (insight: { count: number; doneCount: number }) =>
    instance.set({
      [`queryArgsOf${Model}InGroup`]: ["a"],
      [`${refName}InsightInGroup`]: new constant.insight(insight as never),
    } as never);
  const told = (event: LiveEventPayload) => tell(event);
  return { act, add, check, counted, draw, drop, insightOf, instance, listOf, names, server, state, tell: told };
};

const held = (server: { hold: Promise<unknown> | null }) => {
  const { promise, resolve } = Promise.withResolvers<void>();
  server.hold = promise;
  return () => {
    server.hold = null;
    resolve();
  };
};

describe("a page of a live list whose rows have all left", () => {
  test("is read again for the rows behind it, which an event of theirs would not bring", async () => {
    const { drop, listOf, names } = await open(shopping(), { refName: "parcel", limit: 2 });
    expect(names()).toEqual(["Tea", "Milk"]);
    drop("Tea");
    await pass(5_000);
    expect(listOf).not.toHaveBeenCalled();
    drop("Milk");
    await pass(soon);
    expect(names()).toEqual(["Eggs", "Bread"]);
    expect(listOf).toHaveBeenCalledTimes(1);
  });

  test("gives way to the page before it where it was the last, once the rows are read again", async () => {
    const { act, counted, drop, listOf, names, state } = await open(shopping(), { refName: "parcel", limit: 3 });
    await act.setPageOfParcelInGroup(2);
    listOf.mockClear();
    drop("Bread");
    expect(names()).toEqual([]);
    await pass(5_000);
    expect([names(), counted()[1]]).toEqual([["Tea", "Milk", "Eggs"], 3]);
    expect([state().pageOfParcelInGroup, state().lastPageOfParcelInGroup]).toEqual([1, 1]);
    expect(listOf).toHaveBeenCalledTimes(1);
  });

  test("is read at once where the person took the last one away", async () => {
    const { act, counted, names, server } = await open(shopping(), { refName: "parcel", limit: 2 });
    const [, , milk, tea] = server.rows;
    await act.removeParcel(tea.id);
    await act.removeParcel(milk.id);
    await pass(0);
    expect([names(), counted()[1]]).toEqual([["Eggs", "Bread"], 2]);
  });

  test("stays where it was turned to past the end, whatever leaves the pages before it", async () => {
    const { act, drop, listOf, state } = await open(shopping(), { refName: "parcel", limit: 2 });
    await act.setPageOfParcelInGroup(4);
    listOf.mockClear();
    drop("Tea");
    await pass(5_000);
    expect([state().pageOfParcelInGroup, listOf.mock.calls.length]).toEqual([4, 0]);
  });

  test("stays empty without a read where no row was behind it", async () => {
    const { drop, listOf, names } = await open(shopping().slice(0, 1), { refName: "parcel", limit: 2 });
    drop("Bread");
    await pass(5_000);
    expect([names(), listOf.mock.calls.length]).toEqual([[], 0]);
  });
});

describe("the count of a live list", () => {
  test("follows a row of another page that leaves, without a read", async () => {
    const { counted, drop, insightOf, names, state } = await open(shopping(), { refName: "parcel", limit: 3 });
    expect(state().lastPageOfParcelInGroup).toBe(2);
    drop("Bread");
    expect(names()).toEqual(["Tea", "Milk", "Eggs"]);
    expect(counted()[1]).toBe(3);
    expect(state().lastPageOfParcelInGroup).toBe(1);
    await pass(5_000);
    expect(insightOf).not.toHaveBeenCalled();
  });

  test("falls once for one's own removal, whether its answer or its event comes first", async () => {
    const { act, counted, server, state, tell } = await open(shopping(), { refName: "parcel", limit: 3 });
    const [, , milk, tea] = server.rows;
    await act.removeParcel(tea.id);
    expect(counted()[1]).toBe(3);
    expect(state().lastPageOfParcelInGroup).toBe(1);
    tell({ op: "leave", id: tea.id });
    expect(counted()[1]).toBe(3);
    tell({ op: "leave", id: milk.id });
    await act.removeParcel(milk.id);
    expect(counted()[1]).toBe(2);
  });

  test("is the same again after a row came and went before the list was read for it", async () => {
    const { add, counted, drop, names, tell } = await open(shopping(), { refName: "parcel", sort: "named", limit: 3 });
    const dates = rowOf("Dates");
    add(dates);
    tell({ op: "enter", id: dates.id, light: dates });
    drop("Dates");
    expect([names(), counted()[1]]).toEqual([["Bread", "Eggs", "Milk"], 4]);
  });

  test("falls once for one's own removal whose event comes after the list was read again", async () => {
    const { act, counted, names, server, tell } = await open(shopping(), {
      refName: "parcel",
      sort: "named",
      limit: 1,
    });
    await act.setPageOfParcelInGroup(4);
    const [last, before] = server.rows.toSorted((a, b) => b.name.localeCompare(a.name));
    await act.removeParcel(last.id);
    await pass(50);
    tell({ op: "leave", id: last.id });
    expect([names(), counted()[1]]).toEqual([[before.name], 3]);
  });

  test("falls for one's own new row that somebody removes once the page was turned", async () => {
    const { act, counted, names, server, tell } = await open(shopping(), {
      refName: "parcel",
      sort: "named",
      limit: 3,
    });
    await act.createParcel({ name: "Apples", done: false }, { sliceName: "parcelInGroup" });
    const apples = server.rows.at(-1) as Row;
    await pass(50);
    tell({ op: "enter", id: apples.id, light: { ...apples } });
    expect([names(), counted()[1]]).toEqual([["Apples", "Bread", "Eggs"], 5]);
    await act.setPageOfParcelInGroup(2);
    tell({ op: "leave", id: apples.id });
    expect(counted()[1]).toBe(4);
  });

  test("rises once for one's own new row on another page, whether its answer or its event comes first", async () => {
    const { act, counted, names, server, tell } = await open(shopping(), { refName: "parcel", limit: 3 });
    await act.setPageOfParcelInGroup(2);
    await act.createParcel({ name: "Dates", done: false }, { sliceName: "parcelInGroup" });
    expect(counted()[1]).toBe(5);
    const dates = server.rows.at(-1) as Row;
    tell({ op: "enter", id: dates.id, light: { ...dates } });
    expect(counted()[1]).toBe(5);

    const creating = act.createParcel({ name: "Figs", done: false }, { sliceName: "parcelInGroup" });
    const figs = server.rows.at(-1) as Row;
    tell({ op: "enter", id: figs.id, light: { ...figs } });
    await creating;
    expect(counted()[1]).toBe(6);
    expect(names()).toEqual(["Bread"]);
  });

  test("rises once for one's own new row whose answer comes after its event and a read of the list", async () => {
    const { act, counted, names, server, tell } = await open(shopping(), { refName: "parcel", limit: 3 });
    await act.setPageOfParcelInGroup(2);
    const { promise, resolve } = Promise.withResolvers<void>();
    server.afterCreate = promise;
    const creating = act.createParcel({ name: "Yam", done: false }, { sliceName: "parcelInGroup" });
    await pass(2);
    const yam = server.rows.at(-1) as Row;
    tell({ op: "enter", id: yam.id, light: { ...yam } });
    await act.refreshParcelInGroup({ invalidate: true });
    expect(counted()[1]).toBe(5);
    resolve();
    await creating;
    expect([names(), counted()[1]]).toEqual([["Eggs", "Bread"], 5]);
  });

  test("agrees with the rows where a new row came between the read of the rows and that of the count", async () => {
    const { counted, draw, names, server, tell } = await open(shopping(), { refName: "parcel" });
    const enter = (row: Row) => tell({ op: "enter", id: row.id, light: { ...row } });
    draw({ count: 5, doneCount: 0 });
    enter(rowOf("Dates"));
    expect(names()).toHaveLength(5);
    expect(counted()[1]).toBe(5);
    draw({ count: 4, doneCount: 0 });
    enter(server.rows[3]);
    expect(counted()[1]).toBe(5);
  });

  test("holds the name somebody gave a row after one's own change, though the answer comes last", async () => {
    const { act, names, server, tell } = await open(shopping().slice(0, 1), { refName: "parcel" });
    const [bread] = server.rows;
    const naming = act.updateParcel(bread.id, { name: "Rye", done: false });
    tell({ op: "update", id: bread.id, light: { ...bread, name: "Oats", updatedAt: new Date(Date.now() + 1) } });
    await naming;
    expect(names()).toEqual(["Oats"]);
    await pass(2);
    await act.updateParcel(bread.id, { name: "Barley", done: false });
    expect(names()).toEqual(["Barley"]);
  });
});

describe("the count of a live list after a read the events overlap", () => {
  test("takes a row back that a write without hooks took out and a save brings in again", async () => {
    const { act, add, counted, names, server } = await open(shopping(), { refName: "parcel" });
    const dates = rowOf("Dates");
    add(dates);
    expect(names()[0]).toBe("Dates");
    server.rows = server.rows.filter((row) => row !== dates);
    await act.refreshParcelInGroup({ invalidate: true });
    expect(counted()[1]).toBe(4);
    add(dates);
    expect(names()[0]).toBe("Dates");
    expect(counted()[1]).toBe(5);
  });

  test("falls once where the app took the row out and counted it itself", async () => {
    const { counted, instance, server, state, tell } = await open(shopping(), { refName: "parcel", limit: 3 });
    const tea = server.rows[3];
    server.rows = server.rows.filter((row) => row !== tea);
    const { parcelListInGroup, parcelInsightInGroup } = state() as {
      parcelListInGroup: DataList<Row>;
      parcelInsightInGroup: { count: number };
    };
    instance.set({
      parcelListInGroup: new DataList(parcelListInGroup).delete(tea.id).save(),
      parcelInsightInGroup: { ...parcelInsightInGroup, count: parcelInsightInGroup.count - 1 },
    } as never);
    tell({ op: "leave", id: tea.id });
    expect(counted()[1]).toBe(3);
  });

  test("shows the row as it was once a change made ahead of the server is taken back", async () => {
    const { act, names, server } = await open(shopping().slice(0, 1), { refName: "parcel" });
    const bread = { ...server.rows[0], updatedAt: new Date(Date.now() - 60_000) };
    act.setParcel({ ...bread, name: "Rye", updatedAt: new Date() });
    expect(names()).toEqual(["Rye"]);
    act.setParcel(bread);
    expect(names()).toEqual(["Bread"]);
  });
});

describe("the counters of a live list", () => {
  test("lose no event that comes while their code loads, which the first read brings", async () => {
    const { check, counted } = await open(shopping(), { isCodeHere: false });
    check("Eggs");
    await pass(soon);
    check("Milk");
    await import("./liveCounters");
    //? The store waits for the same file: when it goes on to read is the loader's to say, and the test's clock is not real,
    //? so each turn reads a file, which takes real time.
    for (const end = Bun.nanoseconds() + 5e9; counted()[0] !== 2 && Bun.nanoseconds() < end;) {
      await Bun.file(import.meta.path).text();
      await pass(10);
    }
    expect(counted()).toEqual([2, 4]);
  });

  test("are read by code no page loads before that first read", async () => {
    const { outputs } = await Bun.build({
      entrypoints: [`${import.meta.dir}/sliceLiveActions.ts`],
      target: "browser",
      external: ["akanjs/*", "dayjs"],
      splitting: true,
    });
    const [atOnce = "", ...later] = await Promise.all(outputs.map((output) => output.text()));
    expect(atOnce).not.toContain("readLiveCounters = async");
    expect(later.filter((code) => code.includes("readLiveCounters = async"))).toHaveLength(1);
  });

  test("follow a row another person changes, with one read of the insight and none of the list", async () => {
    const { check, counted, insightOf, listOf } = await open(shopping());
    expect(counted()).toEqual([0, 4]);
    check("Eggs");
    await pass(soon);
    expect(counted()).toEqual([1, 4]);
    expect(insightOf).toHaveBeenCalledTimes(1);
    expect(listOf).not.toHaveBeenCalled();
  });

  test("follow one's own change as its event comes back", async () => {
    const { act, counted, server, tell } = await open(shopping());
    const [row] = server.rows;
    await act.updateErrand(row.id, { name: row.name, done: true });
    tell({ op: "update", id: row.id, light: { ...row } });
    await pass(soon);
    expect(counted()).toEqual([1, 4]);
  });

  test("are read three times at most for twenty events within a second, and end right", async () => {
    const { check, counted, insightOf } = await open(shopping());
    for (let at = 0; at < 20; at += 1) {
      check(["Bread", "Eggs", "Milk"][at % 3], at < 17 || at === 19);
      await pass(50);
    }
    await pass(2_000);
    expect(insightOf.mock.calls.length).toBeLessThanOrEqual(3);
    expect(counted()).toEqual([1, 4]);
  });

  test("are not read where `count` is the only one, nor for a list loaded without its insight", async () => {
    const parcels = await open(shopping(), { refName: "parcel" });
    parcels.check("Eggs");
    parcels.add(rowOf("Dates"));
    await pass(5_000);
    expect(parcels.insightOf).not.toHaveBeenCalled();
    expect(parcels.counted()[1]).toBe(5);

    const bare = await open(shopping(), { insight: false });
    bare.check("Eggs");
    await pass(5_000);
    expect(bare.insightOf).not.toHaveBeenCalled();
  });

  test("keep the `count` an event moved during the read, and are read once more", async () => {
    const { add, check, counted, insightOf, server } = await open(shopping());
    const release = held(server);
    check("Eggs");
    await pass(soon);
    add(rowOf("Dates", true));
    expect(counted()).toEqual([0, 5]);
    release();
    await pass(1);
    expect(counted()).toEqual([1, 5]);
    await pass(2 * soon);
    expect(counted()).toEqual([2, 5]);
    expect(insightOf).toHaveBeenCalledTimes(2);
  });

  test("follow a row of another page that changes or leaves, with the last page number", async () => {
    const { check, counted, drop, listOf, names, state } = await open(shopping(), { limit: 3 });
    expect(names()).toEqual(["Tea", "Milk", "Eggs"]);
    expect(state().lastPageOfErrandInGroup).toBe(2);
    check("Bread");
    await pass(soon);
    expect(counted()).toEqual([1, 4]);
    drop("Bread");
    await pass(2 * soon);
    expect(counted()).toEqual([0, 3]);
    expect(state().lastPageOfErrandInGroup).toBe(1);
    expect(listOf).not.toHaveBeenCalled();
  });

  test("come with the rows when the event has the list read again", async () => {
    const { add, counted, insightOf, listOf, names } = await open(shopping(), { sort: "named" });
    // The rows wait a whole second and the counters a fifth of one: each wait draws twice.
    random.mockReturnValueOnce(0).mockReturnValueOnce(0);
    add(rowOf("Dates", true));
    await pass(5_000);
    expect(names()).toEqual(["Bread", "Dates", "Eggs", "Milk", "Tea"]);
    expect(counted()).toEqual([1, 5]);
    expect(listOf).toHaveBeenCalledTimes(1);
    expect(insightOf).toHaveBeenCalledTimes(1);
  });

  test("are read by themselves when another sort brought the rows without them", async () => {
    const { act, add, counted, insightOf, names } = await open(shopping(), { sort: "named" });
    add(rowOf("Dates", true));
    await act.setSortOfErrandInGroup("latest");
    expect(names()[0]).toBe("Dates");
    expect(insightOf).not.toHaveBeenCalled();
    await pass(2 * soon);
    expect(counted()).toEqual([1, 5]);
    expect(insightOf).toHaveBeenCalledTimes(1);
  });

  test("are read at once for one's own new row, and not again for its event", async () => {
    const { act, counted, insightOf, server, tell } = await open(shopping());
    await act.createErrand({ name: "Dates", done: true }, { sliceName: "errandInGroup" });
    await pass(1);
    expect(counted()).toEqual([1, 5]);
    const row = server.rows.at(-1) as Row;
    tell({ op: "enter", id: row.id, light: { ...row } });
    await pass(5_000);
    expect(insightOf).toHaveBeenCalledTimes(1);
  });

  test("are read for somebody's new row that another sort brought, without them, before its event", async () => {
    const { act, counted, insightOf, names, server, tell } = await open(shopping());
    const row = rowOf("Dates", true);
    server.rows.push(row);
    await act.setSortOfErrandInGroup("named");
    expect(names()).toContain("Dates");
    tell({ op: "enter", id: row.id, light: { ...row } });
    await pass(2 * soon);
    expect(counted()).toEqual([1, 5]);
    expect(insightOf).toHaveBeenCalledTimes(1);
  });

  test("keep what a later load of the list brought over an answer that comes after it", async () => {
    const { act, check, counted, server } = await open(shopping());
    const release = held(server);
    check("Eggs");
    await pass(soon);
    server.hold = null;
    check("Milk");
    await act.refreshErrandInGroup();
    expect(counted()).toEqual([2, 4]);
    release();
    await pass(1);
    expect(counted()).toEqual([2, 4]);
  });

  test("drop the answer for a list that shows another group by then", async () => {
    const { act, check, counted, insightOf, server } = await open(shopping());
    const release = held(server);
    check("Eggs");
    await pass(soon);
    expect(insightOf).toHaveBeenCalledTimes(1);
    server.hold = null;
    await act.setQueryArgsOfErrandInGroup("b");
    expect(counted()).toEqual([0, 0]);
    release();
    await pass(1);
    expect(counted()).toEqual([0, 0]);
  });

  test("drop the answer for a page the server has drawn anew by then", async () => {
    const { check, counted, draw, server } = await open(shopping());
    const release = held(server);
    check("Eggs");
    await pass(soon);
    draw({ count: 9, doneCount: 3 });
    release();
    await pass(1);
    expect(counted()).toEqual([3, 9]);
  });

  test("are read after a load on its way when the line comes back, not beside it", async () => {
    const window = Object.assign(new EventTarget(), { location: new URL("https://localhost/") });
    const document = Object.assign(new EventTarget(), { visibilityState: "visible", cookie: "" });
    Object.assign(globalThis, { window, document });
    try {
      const { act, check, counted, insightOf, server } = await open(shopping());
      server.refusal = "base.error.serverUnavailable";
      check("Eggs");
      await pass(soon);
      server.refusal = null;
      const release = held(server);
      const moving = act.setSortOfErrandInGroup("named");
      window.dispatchEvent(new Event("online"));
      await pass(1);
      expect(insightOf).toHaveBeenCalledTimes(1);
      release();
      await moving;
      await pass(5 * soon);
      expect(insightOf).toHaveBeenCalledTimes(2);
      expect(counted()).toEqual([1, 4]);
    } finally {
      Reflect.deleteProperty(globalThis, "window");
      Reflect.deleteProperty(globalThis, "document");
    }
  });

  test("are not read once the page is left, and a read on its way ends", async () => {
    const { act, check, counted, insightOf, server } = await open(shopping());
    check("Eggs");
    await act.watchLiveErrandInGroup(null);
    await pass(5_000);
    expect(insightOf).not.toHaveBeenCalled();

    await act.watchLiveErrandInGroup(["a"]);
    await pass(5);
    insightOf.mockClear();
    const release = held(server);
    check("Milk");
    await pass(soon);
    expect(insightOf).toHaveBeenCalledTimes(1);
    const before = counted();
    await act.watchLiveErrandInGroup(null);
    release();
    await pass(1);
    expect(server.cut).toBe(1);
    expect(counted()).toEqual(before);
    expect(warn).not.toHaveBeenCalled();
  });

  test("are asked for once by a viewer whose access and room ended with a read still owed", async () => {
    const { check, counted, insightOf, server } = await open(shopping());
    check("Eggs");
    server.refusal = "base.error.forbidden";
    await pass(600_000);
    expect(insightOf).toHaveBeenCalledTimes(1);
    expect(counted()).toEqual([0, 4]);
  });

  test("stay as they are while the read is refused, asked for ever more rarely in a busy room", async () => {
    random.mockReturnValue(0);
    const { check, counted, insightOf, server } = await open(shopping());
    server.refusal = "base.error.forbidden";
    const during = async (ms: number) => {
      const before = insightOf.mock.calls.length;
      for (let at = 0; at < ms; at += 1_000) {
        check("Eggs", (at / 1_000) % 2 === 0);
        await pass(1_000);
      }
      return insightOf.mock.calls.length - before;
    };
    expect(await during(60_000)).toBeLessThanOrEqual(6);
    expect(await during(600_000)).toBeLessThanOrEqual(11);
    expect(counted()).toEqual([0, 4]);
    server.refusal = null;
    check("Eggs");
    await pass(61_000);
    expect(counted()).toEqual([1, 4]);
  });
});
