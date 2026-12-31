import { describe, expect, test } from "bun:test";
import { type DataList, Int } from "akanjs/base";
import { ConstantRegistry, MAX_PAGE_SIZE, via } from "akanjs/constant";
import type { ClientSignal } from "akanjs/fetch";
import type { SerializedSignal } from "akanjs/signal";
import { store } from "./store";
import { setTestEnv, stubSignal } from "./store.fixture";
import { StoreInstance } from "./storeInstance";
import { StoreRegistry } from "./storeRegistry";

setTestEnv("pushedout");

const PushedInput = via((f) => ({ title: f(String) }));
const PushedObject = via(PushedInput, () => ({}));
const PushedLight = via(PushedObject, ["title"] as const, () => ({}));
const PushedFull = via(PushedObject, PushedLight, () => ({}));
const PushedInsight = via(PushedFull, (f) => ({ count: f(Int, { default: 0 }) }));
const constant = ConstantRegistry.buildModel(
  "pushedItem",
  PushedInput,
  PushedObject,
  PushedFull,
  PushedLight,
  PushedInsight,
  { PushedInput, PushedObject, PushedFull, PushedLight, PushedInsight },
);
const serializedSignal: SerializedSignal = {
  prefix: "pushedItem",
  endpoint: {},
  slice: {
    inRoom: {
      args: [{ type: "search", name: "room", refName: "String", nullable: true }],
      live: { sort: ["latest", "oldest"] },
    },
  },
};
const { live: _live, ...still } = serializedSignal.slice.inRoom;
const stillSignal: SerializedSignal = { ...serializedSignal, slice: { inRoom: still } };

interface PushedState {
  pushedItemListInRoom: DataList<{ id: string; title: string }>;
  pushedItemSelectionInRoom: DataList<{ id: string }>;
  pushedItemInsightInRoom: { count: number };
  hasMoreOfPushedItemInRoom: boolean;
}

const idOf = (nth: number) => nth.toString(16).padStart(24, "0");
const upTo = (count: number, from = 0) => Array.from({ length: count }, (_, idx) => from + idx + 1);

let roots = 0;
/** A room of `count` rows, the newest first, whose page has loaded `held` of them. */
const roomOf = async (count: number, held: number, { grown = true, sort = "latest", live = true } = {}) => {
  const signal = stubSignal(
    "pushedItem",
    constant,
    live ? serializedSignal : stillSignal,
  ) as ClientSignal<"pushedItem">;
  const server = { rows: upTo(count), asked: [] as [number, number][], during: [] as ((() => void) | undefined)[] };
  Object.assign(signal.fetch, {
    pushedItemListInRoom: async (_room: string, skip: number, take: number, order: string, option: FetchOption) => {
      server.asked.push([skip, take]);
      const inOrder = order === "oldest" ? server.rows : server.rows.toReversed();
      const answer = inOrder.slice(skip, skip + Math.min(take, MAX_PAGE_SIZE));
      server.during.shift()?.();
      await Bun.sleep(0);
      option.signal.throwIfAborted();
      return answer.map((nth) => new PushedLight({ id: idOf(nth), title: `${nth}` }));
    },
    pushedItemInsightInRoom: async () => new PushedInsight({ count: server.rows.length }),
  });
  class PushedStore extends store(signal, () => ({})) {}
  StoreRegistry.register(PushedStore);
  const instance = new StoreInstance(StoreRegistry.merge(`pushedRoot${++roots}`, PushedStore));
  const run = (action: string, ...args: unknown[]) =>
    instance.do[`${action}PushedItemInRoom`](...args) as Promise<void>;
  const state = () => instance.get() as unknown as PushedState;
  const shown = () => [...state().pushedItemListInRoom].map(({ title }) => Number(title));
  await run("init", "a", { sort, limit: grown ? held / 2 : held });
  if (grown) await run("loadMoreOf");
  const drawn: number[][] = [];
  instance.subscribe(() => void drawn.push(shown()));
  server.asked.length = 0;
  const write = (more: number) => {
    server.rows = [...server.rows, ...upTo(more, server.rows.at(-1))];
  };
  return { server, state, shown, run, drawn, write, refresh: () => run("refresh", { invalidate: true }) };
};
interface FetchOption {
  signal: AbortSignal;
}
const newest = (last: number, count: number) => upTo(count, last - count).toReversed();

describe("a list that has loaded more rows, read again after others came", () => {
  test.each([
    [90, 10],
    [90, 40],
    [30, 40],
    [30, 300],
    [600, 10],
  ])("still holds the oldest of its %p rows after %p new ones", async (held, missed) => {
    const { state, shown, drawn, write, refresh, server } = await roomOf(1_000, held);
    write(missed);
    await refresh();
    expect(shown()).toEqual(newest(1_000 + missed, held + missed));
    expect(drawn.every((rows) => rows.includes(1_001 - held))).toBe(true);
    expect(state().pushedItemInsightInRoom.count).toBe(1_000 + missed);
    expect(state().hasMoreOfPushedItemInRoom).toBe(true);
    expect(server.asked.length).toBe(held > MAX_PAGE_SIZE ? 3 : 2);
    await refresh();
    expect(shown().length).toBe(held + missed);
  });

  test("knows whether older ones are left", async () => {
    const { state, shown, run, write, refresh } = await roomOf(40, 30);
    await run("loadMoreOf");
    expect([shown().length, state().hasMoreOfPushedItemInRoom]).toEqual([40, false]);
    write(5);
    await refresh();
    expect([shown().length, state().hasMoreOfPushedItemInRoom]).toEqual([45, false]);
  });

  test("keeps the rows a person ticked", async () => {
    const { state, run, write, refresh } = await roomOf(100, 30);
    await run("select", state().pushedItemListInRoom.get(idOf(71)));
    write(10);
    await refresh();
    expect(state().pushedItemSelectionInRoom.has(idOf(71))).toBe(true);
  });

  test("asks for nothing more where rows left and none were pushed out", async () => {
    const { server, shown, refresh, write } = await roomOf(100, 30);
    await refresh();
    expect(server.asked).toEqual([[0, 30]]);
    server.asked.length = 0;
    server.rows = server.rows.filter((nth) => nth !== 71 && nth !== 85);
    await refresh();
    expect(server.asked).toEqual([[0, 30]]);
    expect(shown()).toHaveLength(30);
    server.asked.length = 0;
    server.rows = server.rows.filter((nth) => nth < 69);
    write(32);
    await refresh();
    expect(server.asked).toEqual([[0, 30]]);
  });

  test("asks for nothing more where new ones come last, or the list keeps to its page", async () => {
    const forward = await roomOf(30, 30, { sort: "oldest" });
    forward.write(10);
    await forward.refresh();
    expect(forward.server.asked).toEqual([[0, 30]]);
    const paged = await roomOf(100, 30, { grown: false });
    paged.write(10);
    await paged.refresh();
    expect(paged.server.asked).toEqual([[0, 30]]);
    expect(paged.shown()).toEqual(newest(110, 30));
  });

  test("asks for nothing more where it is opened for other arguments", async () => {
    const { server, run, write } = await roomOf(100, 30);
    write(10);
    await run("init", "b");
    expect(server.asked).toHaveLength(1);
  });

  test("has none twice and no gap where rows are written between the two answers", async () => {
    const { server, shown, write, refresh } = await roomOf(100, 30);
    write(10);
    server.during = [() => write(3)];
    await refresh();
    expect(shown()).toEqual(newest(110, 40));
  });

  test("has no gap where a row is removed between the two answers", async () => {
    const { server, shown, write, refresh } = await roomOf(100, 30);
    write(10);
    server.during = [() => void (server.rows = server.rows.filter((nth) => nth !== 108))];
    await refresh();
    const rows = shown();
    expect(rows).toEqual(newest(110, rows.length));
  });

  test("gives up on its oldest rows where more were written than one answer holds", async () => {
    const { server, shown, write, refresh } = await roomOf(1_000, 30);
    write(MAX_PAGE_SIZE + 100);
    await refresh();
    expect(shown()).toEqual(newest(1_600, 30));
    expect(server.asked).toEqual([[0, 30]]);
  });

  test("does not grow by itself where it is not live, however often it is read again", async () => {
    const { server, shown, refresh, write } = await roomOf(100, 30, { live: false });
    for (let turn = 0; turn < 5; turn += 1) {
      write(10);
      await refresh();
    }
    expect(shown()).toEqual(newest(150, 30));
    expect(server.asked).toHaveLength(5);
  });

  test("shows the first answer where two more do not bring the rest", async () => {
    const { server, shown, refresh, write } = await roomOf(300, 60);
    write(30);
    server.during = [() => write(10), () => write(5), () => write(5)];
    await refresh();
    expect(server.asked).toHaveLength(3);
    expect(shown()).toEqual(newest(330, 60));
  });

  test("asks at most once more where none of its rows is left", async () => {
    const { server, refresh } = await roomOf(300, 40);
    server.rows = upTo(301, 300);
    await refresh();
    expect(server.asked.length).toBeLessThanOrEqual(2);
  });

  test("drops both answers where another view is asked for meanwhile", async () => {
    const { server, shown, run, write, refresh } = await roomOf(100, 30);
    write(10);
    let filtered: Promise<void> | undefined;
    server.during = [undefined, () => void (filtered = run("setQueryArgsOf", "b"))];
    await refresh();
    await filtered;
    expect(shown()).toEqual(newest(110, 15));
  });

  test("shows the first answer where the second one fails", async () => {
    const { server, shown, write, refresh } = await roomOf(100, 30);
    write(10);
    server.during = [
      undefined,
      () => {
        throw new Error("network gone");
      },
    ];
    await refresh();
    expect(shown()).toEqual(newest(110, 30));
  });
});
