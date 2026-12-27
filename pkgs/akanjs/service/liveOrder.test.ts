import { beforeEach, describe, expect, test } from "bun:test";
import { LiveOrder } from "./liveOrder";
import { type LiveRoomTarget, LiveSyncHub } from "./liveSyncHub";

interface Task extends Record<string, unknown> {
  id: string;
  status: string;
  title: string;
  updatedAt: Date;
  removedAt?: Date;
}
type Write = [next: Task, previous?: Task];

const task = (minute: number, status: string, title = `at ${minute}`): Task => ({
  id: "a",
  status,
  title,
  updatedAt: new Date(minute * 60_000),
  ...(status === "removed" ? { removedAt: new Date(minute * 60_000) } : {}),
});
const ordersOf = <T>(items: T[]): T[][] =>
  items.length < 2
    ? [items]
    : items.flatMap((item, idx) => ordersOf(items.toSpliced(idx, 1)).map((rest) => [item, ...rest]));

describe("LiveOrder", () => {
  let hub: LiveSyncHub;
  let stored: Task | null;
  let reads: number;
  let told: string[];
  let shown: Map<string, string>;
  let order: LiveOrder;
  let reading: () => Promise<void>;

  const tell = async (row: Record<string, unknown>, targets: LiveRoomTarget[]) => {
    for (const { roomId, op, invalidate } of targets) {
      told.push(`${roomId} ${invalidate ? "invalidate" : op} ${String(row.title)}`);
      if (invalidate) {
        const title = listed(stored).get(roomId);
        if (title === undefined) shown.delete(roomId);
        else shown.set(roomId, title);
      } else if (op === "leave") shown.delete(roomId);
      else if ((op === "enter") !== shown.has(roomId)) shown.set(roomId, String(row.title));
    }
  };
  const hear = async ([next, previous]: Write) => await order.hear(next, previous, tell);
  const listed = (row: Task | null) => {
    const rooms = row && !row.removedAt ? [row.status, "every"].filter((roomId) => hub.roomIds().includes(roomId)) : [];
    return new Map(rooms.map((roomId) => [roomId, String(row?.title)]));
  };

  beforeEach(() => {
    hub = new LiveSyncHub();
    for (const status of ["open", "done"])
      hub.join({ refName: "task", roomId: status, query: { status }, fallback: null });
    hub.join({ refName: "task", roomId: "every", query: {}, fallback: null });
    [stored, reads, told] = [null, 0, []];
    reading = async () => undefined;
    order = new LiveOrder({
      hub,
      refName: "task",
      read: async () => {
        reads += 1;
        const row = stored;
        await reading();
        return row;
      },
    });
  });

  const start = task(0, "open");
  test.each([
    ["one after the other", [0, 1, 2, 3]],
    ["within one millisecond", [0, 0, 0, 0]],
    ["the first two within one", [0, 0, 1, 2]],
    ["the middle two within one", [0, 1, 1, 2]],
    ["the last two within one", [0, 1, 2, 2]],
    ["by clocks that differ", [2, 1, 3, 2]],
  ])("lists end as the row is stored, whatever order its writes are heard in and began in: %s", async (_, times) => {
    const wrong: unknown[] = [];
    const statuses = ["open", "done", "removed"];
    const states = statuses.flatMap((a) => statuses.flatMap((b) => statuses.map((c) => ["open", a, b, c])));
    for (const isCreated of [true, false])
      for (const state of states)
        for (const [second, third] of isCreated
          ? [
              [1, 1],
              [1, 2],
            ]
          : [
              [0, 0],
              [0, 1],
              [0, 2],
              [1, 0],
              [1, 1],
              [1, 2],
            ]) {
          const rows = state.map((status, idx) => task(times[idx] as number, status, `${idx} ${status}`));
          const first = isCreated ? undefined : rows[0];
          const from = [first, rows[second as number], rows[third as number]];
          const writes = from.map((previous, idx): Write => [rows[idx + 1] as Task, previous]);
          for (const heard of ordersOf([0, 1, 2]))
            for (const isAtOnce of [true, false]) {
              order = new LiveOrder({ hub, refName: "task", read: async () => stored });
              shown = listed(first ?? null);
              told = [];
              stored = rows[3] as Task;
              if (isAtOnce) await Promise.all(heard.map((idx) => hear(writes[idx] as Write)));
              else
                for (const [turn, idx] of heard.entries()) {
                  stored = rows[Math.max(...heard.slice(0, turn + 1)) + 1] as Task;
                  await hear(writes[idx] as Write);
                }
              const expected = listed(rows[3] as Task);
              if (!Bun.deepEquals(shown, expected)) wrong.push({ writes, heard, isAtOnce, told, shown, expected });
            }
        }
    expect(wrong.slice(0, 1)).toEqual([]);
  });

  test.each(
    [true, false].flatMap((isNew) =>
      ["0 1 2 3", "0 0 0 0", "0 0 1 2", "0 1 1 2", "0 1 2 2", "2 1 3 2"].map(
        (times) => [isNew ? "a new row" : "a row that was there", times] as const,
      ),
    ),
  )(
    "lists opened between the writes end as the row is stored, whatever they held then: %s, written at %s",
    async (kind, minutes) => {
      const wrong: unknown[] = [];
      const isNew = kind === "a new row";
      const times = minutes.split(" ").map(Number);
      const statuses = ["open", "done", "removed"];
      const states = statuses.flatMap((a) => statuses.flatMap((b) => statuses.map((c) => ["open", a, b, c])));
      const begins = [0, 1].flatMap((second) => [0, 1, 2].map((third) => [second, third] as const));
      for (const state of states)
        for (const [second, third] of begins.filter((from) => !isNew || from.every(Boolean))) {
          const rows = state.map((status, idx) => task(times[idx] as number, status, `${idx} ${status}`));
          const from = [isNew ? undefined : rows[0], rows[second], rows[third]];
          const writes = from.map((previous, idx): Write => [rows[idx + 1] as Task, previous]);
          for (const heard of ordersOf([0, 1, 2]))
            for (const openedAt of [0, 1, 2])
              for (let held = Math.max(-1, ...heard.slice(0, openedAt)) + 1; held < rows.length; held++) {
                if (isNew && !held) continue;
                hub = new LiveSyncHub();
                hub.join({ refName: "task", roomId: "always", query: {}, fallback: null });
                order = new LiveOrder({ hub, refName: "task", read: async () => stored });
                [shown, told] = [new Map(), []];
                for (const [turn, idx] of heard.entries()) {
                  if (turn === openedAt) {
                    for (const status of ["open", "done"])
                      hub.join({ refName: "task", roomId: status, query: { status }, fallback: null });
                    hub.join({ refName: "task", roomId: "every", query: {}, fallback: null });
                    shown = listed(rows[held] as Task);
                    told.push(`opened at ${held}`);
                  }
                  const written = heard.slice(0, turn + 1).map((at) => at + 1);
                  stored = rows[Math.max(turn < openedAt ? 0 : held, ...written)] as Task;
                  await hear(writes[idx] as Write);
                }
                shown.delete("always");
                const expected = listed(stored);
                if (!Bun.deepEquals(shown, expected))
                  wrong.push({ state, second, third, heard, told, shown, expected });
              }
        }
      expect(wrong.slice(0, 1)).toEqual([]);
    },
  );

  test("a row is read again only where a write does not go on from the one heard before it", async () => {
    shown = listed(start);
    stored = task(3, "done");
    await hear([task(1, "open"), start]);
    await hear([task(2, "open"), task(1, "open")]);
    expect(reads).toBe(0);
    await hear([task(3, "done"), task(1, "open")]);
    expect(reads).toBe(1);
    expect(shown).toEqual(listed(stored));
    await hear([task(4, "done"), stored]);
    expect(reads).toBe(1);
  });

  test("writes of one millisecond that went on from each other are read no more than others", async () => {
    shown = listed(start);
    const [first, second] = [task(1, "open", "first"), task(1, "open", "second")];
    await hear([first, start]);
    await hear([second, { ...first, note: null } as Task]);
    expect(reads).toBe(0);
    expect(shown.get("open")).toBe("second");
  });

  test("a list is told nothing twice when overlapping writes were heard in their order after all", async () => {
    shown = listed(start);
    await hear([task(1, "open"), start]);
    stored = task(2, "open");
    await hear([stored, start]);
    expect(reads).toBe(1);
    expect(told).toEqual(["open update at 1", "every update at 1", "open update at 2", "every update at 2"]);
  });

  test("a list opened between two writes takes the values of the second", async () => {
    shown = listed(start);
    stored = task(1, "done");
    await hear([stored, start]);
    hub.join({ refName: "task", roomId: "late", query: { status: "done" }, fallback: null });
    shown.set("late", "at 1");
    stored = task(2, "done");
    await hear([stored, start]);
    expect(shown.get("late")).toBe("at 2");
  });

  test("a list that was closed and opened again is told of a row by what it holds then", async () => {
    const reopen = async (whileClosed: Write) => {
      hub.leave("open");
      shown.delete("open");
      await hear(whileClosed);
      hub.join({ refName: "task", roomId: "open", query: { status: "open" }, fallback: null });
      shown = listed(stored);
    };
    shown = new Map();
    const rows = ["open", "done", "open", "open", "done", "open"].map((status, idx) => task(idx, status));
    const write = (at: number): Write => [(stored = rows[at] as Task), rows[at - 1]];
    await hear(write(0));
    await hear(write(1));
    await reopen(write(2));
    await hear(write(3));
    expect(shown.get("open")).toBe("at 3");
    await reopen(write(4));
    await hear(write(5));
    expect(shown.get("open")).toBe("at 5");
    expect(reads).toBe(0);
  });

  test("two writes within one millisecond that differ in a Map alone end as the row is stored", async () => {
    const voted = (votes: Record<string, number>, title: string) =>
      ({ ...task(1, "open", title), votes: new Map(Object.entries(votes)) }) as Task;
    const began = voted({}, "votes");
    stored = voted({ first: 1, second: 1 }, "votes");
    shown = listed(began);
    let last: unknown;
    const tellVotes = async (row: Record<string, unknown>) => {
      last = row.votes;
    };
    await order.hear(stored, began, tellVotes);
    await order.hear(voted({ first: 1 }, "votes"), began, tellVotes);
    expect(last).toEqual(stored.votes);
  });

  test("a write heard while the row is read has it read again, whatever it began from", async () => {
    shown = listed(start);
    stored = task(2, "open");
    const { promise, resolve } = Promise.withResolvers<void>();
    reading = () => promise;
    await hear([task(2, "open"), start]);
    const settling = hear([task(1, "open"), start]);
    stored = task(3, "done");
    const going = hear([task(3, "done"), task(1, "open")]);
    resolve();
    await Promise.all([settling, going]);
    expect(reads).toBe(2);
    expect(shown).toEqual(listed(stored));
  });

  test("a row that is gone leaves its lists, and one that cannot be read has them read again", async () => {
    shown = listed(start);
    await hear([task(2, "open"), start]);
    await hear([task(1, "open"), start]);
    expect(shown).toEqual(new Map());

    stored = task(4, "open");
    await hear([stored, task(3, "open")]);
    reading = () => Promise.reject(new Error("no database"));
    await expect(hear([task(5, "open"), start])).rejects.toThrow("no database");
    expect(told.slice(-2)).toEqual(["open invalidate at 5", "every invalidate at 5"]);
  });

  test("a model nobody watches is not read", async () => {
    order = new LiveOrder({ hub: new LiveSyncHub(), refName: "task", read: () => Promise.reject(new Error("read")) });
    await hear([task(2, "open"), start]);
    await hear([task(1, "open"), start]);
    expect(told).toEqual([]);
  });

  test("many writes of large documents are remembered up to a size, not all of them", async () => {
    const rowOf = (idx: number, minute: number) => ({
      ...task(minute, "open", `${idx} ${"x".repeat(200_000)}`),
      id: `doc-${idx}`,
    });
    const write = async (idx: number) => await order.hear(rowOf(idx, 2), rowOf(idx, 1), async () => undefined);
    for (let idx = 0; idx < 400; idx++) await write(idx);
    expect(reads).toBe(0);
    //? One that is remembered is read again, as the same write does not go on from itself.
    for (let idx = 399; idx >= 0; idx--) {
      await write(idx);
      if (reads !== 400 - idx) break;
    }
    expect(reads).toBeGreaterThan(1);
    expect(reads).toBeLessThan(120);
  });
});
