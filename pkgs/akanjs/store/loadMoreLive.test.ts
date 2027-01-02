import { describe, expect, test } from "bun:test";
import { type DataList, Int, SLICE_META } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import type { ClientSignal } from "akanjs/fetch";
import type { LiveEventPayload, SerializedSignal } from "akanjs/signal";
import { store } from "./store";
import { setTestEnv } from "./store.fixture";
import { StoreInstance } from "./storeInstance";
import { StoreRegistry } from "./storeRegistry";

setTestEnv("loadmorelive");

const TaskInput = via((f) => ({ name: f(String), place: f(Int, { default: 0 }) }));
const TaskObject = via(TaskInput, () => ({}));
const TaskLight = via(TaskObject, ["name", "place"] as const, () => ({}));
const TaskFull = via(TaskObject, TaskLight, () => ({}));
const TaskInsight = via(TaskFull, (f) => ({ count: f(Int, { default: 0 }) }));
const cnst = ConstantRegistry.buildModel("moreTask", TaskInput, TaskObject, TaskFull, TaskLight, TaskInsight, {
  TaskInput,
  TaskObject,
  TaskFull,
  TaskLight,
  TaskInsight,
});
const args = [{ type: "param" as const, name: "group", refName: "String" }];
const serializedSignal: SerializedSignal = {
  prefix: "moreTask",
  endpoint: {},
  slice: {
    "": { args: [{ type: "search", name: "query", refName: "String", nullable: true }] },
    inGroup: { args, live: { sort: ["placed", "latest", "oldest"] } },
  },
};

interface Row {
  id: string;
  name: string;
  place: number;
  createdAt: Date;
}
interface State {
  moreTaskListInGroup: DataList<Row>;
  moreTaskInsightInGroup: { count: number };
  hasMoreOfMoreTaskInGroup: boolean;
}
type Act = Record<string, (...args: unknown[]) => Promise<void>>;
const sorts = {
  placed: { place: 1 as const },
  byPlace: { place: 1 as const },
  latest: { createdAt: -1 as const },
  oldest: { createdAt: 1 as const },
};
const rowOf = (place: number, name = `task ${place}`): Row => ({
  id: `${place}`.padStart(24, "0"),
  name,
  place,
  createdAt: new Date(place),
});

/** Eight rows at the places 10 to 80, and a list in a live room that shows the first `limit` of them. */
const arrange = async (sort: keyof typeof sorts, limit: number) => {
  let rows = [10, 20, 30, 40, 50, 60, 70, 80].map((place) => rowOf(place));
  const inOrder = (by: keyof typeof sorts) =>
    rows.toSorted((a, b) => (a.place - b.place) * Object.values(sorts[by])[0]);
  let tell: (event: LiveEventPayload) => void = () => undefined;
  const reads: [skip: number, take: number][] = [];
  let held: (() => void)[] | null = null;
  let asRead: Row[] | null = null;
  let isLost = false;
  const calls: { [key: string]: unknown } = {
    sortValueMap: new Map([["moreTask", sorts]]),
    moreTaskListInGroup: async (_group: string, skip: number, take: number, by: keyof typeof sorts) => {
      reads.push([skip, take]);
      const read = () =>
        inOrder(by)
          .slice(skip, skip + take)
          .map((row) => new TaskLight(row as never));
      if (!held) return read();
      return await new Promise((resolve, reject) =>
        held?.push(() => (isLost ? reject(new Error("lost")) : resolve(read()))),
      );
    },
    moreTaskInsightInGroup: async () => new TaskInsight({ count: rows.length }),
    createMoreTask: async ({ place }: Row) => {
      rows = [...rows, rowOf(place)];
      return new TaskFull(rowOf(place) as never);
    },
    removeMoreTask: async (id: string) => {
      const row = rows.find((stored) => stored.id === id);
      rows = rows.filter((stored) => stored !== row);
      return Object.assign(new TaskFull(row as never), { removedAt: new Date(1) });
    },
    subscribeMoreTaskLiveInGroup: (...given: unknown[]) => {
      tell = given.at(-2) as typeof tell;
      return () => undefined;
    },
  };
  const signal = {
    refName: "moreTask",
    _slice: { [SLICE_META]: {} },
    cnst,
    fetch: new Proxy(calls, { get: (target, key: string) => (target[key] ??= async () => null) }),
    serializedSignal,
    slices: [],
  } as unknown as ClientSignal<"moreTask">;
  class MoreTaskStore extends store(signal, () => ({})) {}
  StoreRegistry.register(MoreTaskStore);
  const instance = new StoreInstance(StoreRegistry.merge(`moreRoot${Math.random()}`, MoreTaskStore));
  const act = instance.do as unknown as { [key: string]: (...args: unknown[]) => Promise<void> };
  const state = () => instance.get() as unknown as State;
  await act.initMoreTaskInGroup("a", { sort, limit });
  await act.watchLiveMoreTaskInGroup(["a"]);
  reads.length = 0;
  return {
    act,
    reads,
    state,
    tell: (event: LiveEventPayload) => tell(event),
    names: () => [...state().moreTaskListInGroup].map(({ name }) => name),
    stored: () => inOrder(sort).map(({ name }) => name),
    /** Puts `row` where the one of that place was, as somebody else does; null takes that one away. */
    write: (place: number, row: Row | null) => {
      const was = rows.find((stored) => stored.place === place);
      const light = row && { ...row, id: was?.id ?? row.id };
      rows = [...rows.filter((stored) => stored !== was), ...(light ? [light] : [])];
      tell({ op: light ? (was ? "update" : "enter") : "leave", id: (light ?? was)?.id as string, light });
    },
    /** Has the server read the next answer between two changes. */
    read: () => {
      asRead = rows;
    },
    lose: () => {
      isLost = true;
    },
    /** As a list does while its person reads back among the older rows. */
    keepWhole: () => instance.set({ isCumulativeOfMoreTaskInGroup: true } as never),
    /** Loads more while the list changes; the server read each answer before its change, or after it. */
    more: async (read: "before" | "after", ...changes: (() => unknown)[]) => {
      held = [];
      const loading = act.loadMoreOfMoreTaskInGroup();
      for (const change of changes) {
        await Bun.sleep(0);
        const answers = held.splice(0);
        const before = rows;
        await change();
        const after = rows;
        if (read === "before") rows = asRead ?? before;
        asRead = null;
        for (const answer of answers) answer();
        rows = after;
      }
      const late = held;
      held = null;
      for (const answer of late) answer();
      await loading;
    },
  };
};
type Arranged = Awaited<ReturnType<typeof arrange>>;
interface Befall {
  what: string;
  befall: (list: Pick<Arranged, "write">) => void;
  /** What is known by then does not tell where the answer begins. */
  isReadAgain?: boolean;
}

/** What befalls a list that shows the places 10 and 20 as it loads 30 and 40. */
const befalls: Befall[] = [
  { what: "nothing happens", befall: () => undefined },
  { what: "a row comes above them", befall: ({ write }) => write(15, rowOf(15)) },
  { what: "a row comes between them", befall: ({ write }) => write(35, rowOf(35)) },
  { what: "a row comes below them", befall: ({ write }) => write(45, rowOf(45)) },
  { what: "a row from below rises between them", befall: ({ write }) => write(70, rowOf(35)) },
  { what: "a row from below rises above them", befall: ({ write }) => write(70, rowOf(15)) },
  { what: "one of them rises above the others", befall: ({ write }) => write(40, rowOf(5)) },
  { what: "one of them rises among them", befall: ({ write }) => write(40, rowOf(25)) },
  { what: "one of them falls below them", befall: ({ write }) => write(30, rowOf(75)) },
  { what: "the last of them changes its name", befall: ({ write }) => write(40, rowOf(40, "renamed")) },
  { what: "one of them leaves", befall: ({ write }) => write(30, null) },
  { what: "a row below them leaves", befall: ({ write }) => write(70, null) },
  { what: "a row above them leaves", befall: ({ write }) => write(10, null), isReadAgain: true },
  { what: "a row above them falls between them", befall: ({ write }) => write(10, rowOf(35)), isReadAgain: true },
  { what: "a row above them falls below them", befall: ({ write }) => write(10, rowOf(75)), isReadAgain: true },
  {
    what: "a row comes, moves and leaves",
    befall: ({ write }) => {
      write(35, rowOf(35));
      write(35, rowOf(36));
      write(36, null);
    },
  },
];

describe("rows loaded further as the list changes", () => {
  for (const read of ["before", "after"] as const)
    for (const limit of [2, 1])
      test.each(befalls)(`are the server's, read ${read} the change, ${limit} at a time: $what`, async (given) => {
        const list = await arrange("placed", limit);
        if (limit === 1) await list.act.loadMoreOfMoreTaskInGroup();
        list.reads.length = 0;
        await list.more(read, () => given.befall(list));
        const names = list.names();
        expect(names).toEqual(list.stored().slice(0, names.length));
        expect(names.length).toBeGreaterThan(list.stored().includes("task 10") ? 2 : 1);
        if (limit > 1) expect(list.reads).toHaveLength(given.isReadAgain ? 2 : 1);
        expect(list.state().moreTaskInsightInGroup.count).toBe(list.stored().length);
        for (let turn = 0; turn < 8; turn += 1) await list.act.loadMoreOfMoreTaskInGroup();
        expect(list.names()).toEqual(list.stored());
      });

  test("hold the one that came last as the end was read", async () => {
    const list = await arrange("oldest", 7);
    await list.more("before", () => list.write(90, rowOf(90)));
    expect(list.names()).toEqual(list.stored());
    expect(list.reads).toHaveLength(1);
  });

  test("hold an older one that came back to a list of the newest", async () => {
    const list = await arrange("latest", 2);
    await list.more("before", () => list.write(55, rowOf(55)));
    expect(list.names()).toEqual(["task 80", "task 70", "task 60", "task 55", "task 50"]);
  });

  test("follow all of the first page, though new ones go on coming above it", async () => {
    const list = await arrange("latest", 2);
    const come = (place: number) => () => list.write(place, rowOf(place));
    await list.more("before", come(90), come(100));
    expect(list.names()).toEqual(list.stored().slice(0, 6));
    expect(list.reads).toHaveLength(1);
  });

  test("keep their order where one of them moves while they are read once more", async () => {
    const list = await arrange("placed", 2);
    const move = (from: number, to: number) => () => list.write(from, rowOf(to));
    await list.more("before", move(10, 75), move(30, 45));
    expect(list.names()).toEqual(["task 20", "task 40", "task 45", "task 50"]);
  });

  test("hold each one though rows above them go on leaving", async () => {
    const list = await arrange("placed", 3);
    const leave = (place: number) => () => list.write(place, null);
    await list.more("after", leave(10), leave(20), leave(30));
    expect(list.names()).toEqual(list.stored().slice(0, 3));
    expect(list.reads).toHaveLength(4);
  });

  test.each([
    { what: "left", to: null },
    { what: "fell among them", to: rowOf(35) },
  ])("hold each one where a row above them $what as they were read, and came back", async ({ to }) => {
    const list = await arrange("placed", 2);
    await list.more("before", () => {
      list.write(10, to);
      list.read();
      list.write(35, rowOf(10));
    });
    expect(list.names()).toEqual(list.stored().slice(0, 4));
    expect(list.reads).toHaveLength(2);
  });

  test("keep what is the person's own, which an event tells as a stranger reads it", async () => {
    const list = await arrange("placed", 2);
    const tellAsStranger = () => {
      const light = rowOf(30, "a stranger's");
      list.tell({ op: "update", id: light.id, light, own: ["name"] });
    };
    await list.more("before", tellAsStranger, tellAsStranger);
    expect(list.reads).toHaveLength(2);
    expect(list.names()).toEqual(["task 10", "task 20", "task 30", "task 40"]);
  });

  test("leave the first page as long as it was where they do not come", async () => {
    const list = await arrange("latest", 2);
    const loading = list.more("before", () => {
      for (const place of [90, 100, 110]) list.write(place, rowOf(place));
      list.lose();
    });
    await loading.catch(() => undefined);
    expect(list.names()).toEqual(["task 110", "task 100"]);
    expect(list.state().hasMoreOfMoreTaskInGroup).toBe(true);
  });

  test("leave the older rows to a person who reads back among them where they do not come", async () => {
    const list = await arrange("latest", 2);
    const loading = list.more("before", () => {
      for (const place of [90, 100, 110]) list.write(place, rowOf(place));
      list.keepWhole();
      list.lose();
    });
    await loading.catch(() => undefined);
    expect(list.names()).toEqual(["task 110", "task 100", "task 90", "task 80", "task 70"]);
  });

  test.each([15, 35, 45])("hold the person's own new one at %p, before and after its event", async (place) => {
    const list = await arrange("placed", 2);
    await list.more("before", () => list.act.createMoreTask({ name: "own", place }, { sliceName: "moreTaskInGroup" }));
    const row = rowOf(place);
    list.tell({ op: "enter", id: row.id, light: row });
    expect(list.names()).toEqual(list.stored().slice(0, list.names().length));
    expect(list.state().moreTaskInsightInGroup.count).toBe(9);
  });

  test("are read once more where the page does not know the order of one that rose", async () => {
    const list = await arrange("byPlace", 2);
    await list.more("before", () => list.write(70, rowOf(35)));
    expect(list.names()).toEqual(list.stored().slice(0, 4));
    expect(list.reads).toHaveLength(2);
  });

  test("come once where they were asked for twice", async () => {
    const list = await arrange("placed", 2);
    const twice: Promise<void>[] = [];
    await list.more("before", () => {
      list.write(35, rowOf(35));
      twice.push(list.act.loadMoreOfMoreTaskInGroup());
      list.write(36, rowOf(36));
    });
    await Promise.all(twice);
    expect(list.names()).toEqual(list.stored().slice(0, list.names().length));
  });

  test("are not put behind those of another sort chosen meanwhile", async () => {
    const list = await arrange("placed", 2);
    const sorting: Promise<void>[] = [];
    await list.more("before", () => {
      list.write(35, rowOf(35));
      sorting.push(list.act.setSortOfMoreTaskInGroup("latest"));
    });
    await Promise.all(sorting);
    expect(list.names()).toEqual(["task 80", "task 70"]);
  });
});
