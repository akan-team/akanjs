import { afterEach, beforeEach, describe, expect, jest, mock, spyOn, test } from "bun:test";
import { DataList, type Dayjs, Int, resetEnvCache } from "akanjs/base";
import { AbortSignals } from "akanjs/common";
import { ConstantRegistry, via } from "akanjs/constant";
import type { ClientSignal } from "akanjs/fetch";
import type { LiveEventPayload, SerializedSignal } from "akanjs/signal";
import { ownFieldsKey, ownRowsKey } from "../common/ownFieldsAsk";
import type { OwnReadPolicy } from "../fetch/client/liveReads";
import { store } from "./store";
import { setTestEnv, stubSignal } from "./store.fixture";
import { StoreInstance } from "./storeInstance";
import { StoreRegistry } from "./storeRegistry";

setTestEnv("liveownreads");
process.env.AKAN_PUBLIC_RENDER_ENV = "ssr";
await import("./liveOwnReads");
const { CookiePage } = await import("../client/cookiePage.fixture");
const { fetch: pageFetch, registerClientRuntime } = await import("../client/clientRuntime");
const { initAuth, resetAuth, setAuth } = await import("../client/cookie");

const NoteInput = via((f) => ({ text: f(String), place: f(Int, { default: 0 }) }));
const NoteObject = via(NoteInput, () => ({}));
const NoteLight = via(NoteObject, ["text", "place"] as const, (f) => ({
  likes: f(Int, { default: 0 }),
  seenAt: f(Date).optional(),
}));
const NoteFull = via(NoteObject, NoteLight, () => ({}));
const NoteInsight = via(NoteFull, (f) => ({ count: f(Int, { default: 0 }) }));
const constant = ConstantRegistry.buildModel("ownNote", NoteInput, NoteObject, NoteFull, NoteLight, NoteInsight, {
  NoteInput,
  NoteObject,
  NoteFull,
  NoteLight,
  NoteInsight,
});
const serializedSignal: SerializedSignal = {
  prefix: "ownNote",
  endpoint: {},
  slice: { inGroup: { args: [{ type: "param", name: "group", refName: "String" }], live: { sort: ["placed"] } } },
};

interface Note {
  id: string;
  text: string;
  place: number;
  likes: number;
  seenAt?: Dayjs | null;
}
type Do = Record<string, (...args: unknown[]) => Promise<void>>;
const idOf = (place: number) => place.toString(16).padStart(24, "0");
const tokenOf = (id: string, claims: object = { self: { id } }) =>
  `header.${Buffer.from(JSON.stringify({ ...claims, exp: 4_000_000_000 })).toString("base64url")}.signature`;
/** Moves the clock the test holds, and lets what became due finish. */
const pass = async (ms: number) => void (await jest.advanceTimersByTimeAsync(ms));

let page: InstanceType<typeof CookiePage>;
let random: ReturnType<typeof spyOn<Math, "random">>;
beforeEach(() => {
  page = new CookiePage(tokenOf("ann"));
  resetEnvCache();
  const instance = { jwt: null as string | null };
  registerClientRuntime({ fetch: { instance, setJwt: (jwt: string | null) => void (instance.jwt = jwt) } });
  initAuth();
  jest.useFakeTimers();
  //? The shortest wait that may be drawn: 200 ms at first.
  random = spyOn(Math, "random").mockReturnValue(1);
});
afterEach(() => {
  random.mockRestore();
  jest.useRealTimers();
  resetAuth();
  page.leave();
});

let opened = 0;
/** A list of `many` rows, each with as many likes of the viewer's own as `server.likes` says. */
const open = async (many: number, limit = 20) => {
  const notes = Array.from({ length: many }, (_, idx) => ({ id: idOf(idx + 1), text: "old", place: idx + 1 }));
  const held = { seenAt: null as string | null, hold: null as Promise<unknown> | null };
  const server = { notes, likes: 1, ...held, isOld: false, isAway: false, limitedSeconds: 0 };
  const reads: (string[] | "whole")[] = [];
  let tell: (event: LiveEventPayload) => void = () => undefined;
  const signal = stubSignal("ownNote", constant, serializedSignal) as ClientSignal<"ownNote">;
  const list = mock(async (_group: string, skip: number, take: number, _sort: string, option: OwnReadPolicy = {}) => {
    const asked = new URLSearchParams(option.beside);
    const ids = asked.get(ownRowsKey)?.split(",");
    reads.push(ids ?? "whole");
    if (ids && server.isAway) throw new Error("away");
    if (ids && server.limitedSeconds)
      throw Object.assign(new Error("limited"), {
        error: "base.error.tooManyRequests",
        data: { seconds: server.limitedSeconds },
      });
    const { likes, seenAt } = server;
    const own = Object.fromEntries(
      Object.entries({ likes, seenAt }).filter(([key]) => asked.get(ownFieldsKey)?.split(",").includes(key)),
    );
    const answer =
      ids && !server.isOld
        ? server.notes.filter(({ id }) => ids.includes(id)).map(({ id }) => ({ id, ...own }))
        : server.notes
            .toSorted((a, b) => a.place - b.place)
            .slice(skip, skip + take)
            .map((note) => new NoteLight({ ...note, likes, seenAt } as never));
    await AbortSignals.race(Promise.resolve(server.hold), option.signal);
    return answer;
  });
  const count = mock(async () => new NoteInsight({ count: server.notes.length }));
  Object.assign(signal.fetch, {
    ownNoteListInGroup: list,
    ownNoteInsightInGroup: count,
    subscribeOwnNoteLiveInGroup: (...args: unknown[]) => {
      tell = args.at(-2) as typeof tell;
      return () => undefined;
    },
    sortValueMap: new Map([["ownNote", { placed: { place: 1 } }]]),
  });
  class NoteStore extends store(signal, () => ({})) {}
  StoreRegistry.register(NoteStore);
  const instance = new StoreInstance(StoreRegistry.merge(`ownNoteRoot${(opened += 1)}`, NoteStore));
  const act = instance.do as unknown as Do;
  await act.initOwnNoteInGroup("a", { sort: "placed", limit });
  await act.watchLiveOwnNoteInGroup(["a"]);
  await pass(2);
  reads.length = 0;
  count.mockClear();
  const rows = () => (instance.get() as unknown as { ownNoteListInGroup: DataList<Note> }).ownNoteListInGroup;
  /** Tells everybody of a new text, and nobody of the likes each of them has. */
  const change = (place: number, { own = ["likes"], ...told }: Partial<LiveEventPayload> = {}) => {
    const note = server.notes[place - 1];
    note.text = "new";
    tell({ op: "update", id: note.id, light: { ...note, likes: 0 }, own, ...told });
  };
  return {
    ...{ act, count, list, reads, rows, server, change },
    tell: (event: LiveEventPayload) => tell(event),
    likes: () => [...rows()].map(({ text, likes }) => `${text} ${likes}`),
    set: (note: Partial<Note>, id: string) =>
      instance.set({
        ownNoteListInGroup: new DataList(rows()).set(
          new NoteLight().set(rows().get(id) as never).set(note as never) as unknown as Note,
        ),
      } as never),
  };
};

describe("the viewer's own fields of the rows that a live room tells of", () => {
  test("are asked for alone, and no other row is touched", async () => {
    const { change, count, likes, reads, rows, server } = await open(3);
    const untouched = rows().get(idOf(2));
    server.likes = 5;
    change(1);
    change(3);
    change(1);
    expect(likes()).toEqual(["new 1", "old 1", "new 1"]);
    await pass(250);
    expect(likes()).toEqual(["new 5", "old 1", "new 5"]);
    expect(rows().get(idOf(2))).toBe(untouched as Note);
    await pass(60_000);
    expect(reads).toEqual([[idOf(1), idOf(3)]]);
    expect(count).not.toHaveBeenCalled();
  });

  test("come for a row that enters, and for one that a change lifts into the window", async () => {
    const { change, count, likes, reads, server, tell } = await open(3, 2);
    server.likes = 5;
    server.notes[2].place = 0;
    change(3);
    expect(likes()).toEqual(["new 0", "old 1"]);
    await pass(250);
    expect(likes()).toEqual(["new 5", "old 1"]);
    const entered = { id: idOf(9), text: "first", place: -1 };
    server.notes.push(entered);
    tell({ op: "enter", id: entered.id, light: { ...entered, likes: 0 }, own: ["likes"] });
    await pass(2_000);
    expect(likes()).toEqual(["first 5", "new 5"]);
    expect(reads).toEqual([[idOf(3)], [idOf(9)]]);
    expect(count).not.toHaveBeenCalled();
  });

  test("come for rows that enter among those that are being loaded further", async () => {
    const { act, likes, reads, server, tell } = await open(6, 2);
    const enter = (digit: number, place: number) => {
      const entered = { id: idOf(digit), text: "new", place };
      server.notes.push(entered);
      tell({ op: "enter", id: entered.id, light: { ...entered, likes: 0 }, own: ["likes"] });
    };
    const answers = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    server.hold = answers[0].promise;
    const loaded = act.loadMoreOfOwnNoteInGroup();
    enter(7, 3);
    await pass(2);
    server.hold = answers[1].promise;
    answers[0].resolve();
    await pass(2);
    enter(8, 2);
    Object.assign(server, { likes: 5, hold: null });
    answers[1].resolve();
    await loaded;
    expect(likes()).toEqual(["old 1", "old 1", "new 0", "old 1", "new 1"]);
    await pass(2_000);
    expect(likes()).toEqual(["old 1", "old 1", "new 5", "old 1", "new 5"]);
    expect(reads).toEqual(["whole", "whole", [idOf(7), idOf(8)]]);
  });

  test("are not asked for a row that is on another page", async () => {
    const { reads, server, tell } = await open(2, 2);
    const entered = { id: idOf(9), text: "last", place: 9 };
    server.notes.push(entered);
    tell({ op: "enter", id: entered.id, light: { ...entered, likes: 0 }, own: ["likes"] });
    await pass(60_000);
    expect(reads).toEqual([]);
  });

  test("are read as what their field holds", async () => {
    const { change, rows, server } = await open(1);
    server.seenAt = "2027-01-02T00:00:00.000Z";
    change(1, { own: ["likes", "seenAt"] });
    await pass(250);
    expect(rows().get(idOf(1))?.seenAt?.toISOString()).toBe(server.seenAt);
    server.seenAt = "2027-01-03T00:00:00.000Z";
    change(1, { own: ["seenAt"] });
    await pass(2_000);
    expect(rows().get(idOf(1))?.seenAt?.toISOString()).toBe(server.seenAt);
  });

  test("stay as the app has set them while the answer was on its way", async () => {
    const { change, likes, server, set } = await open(2);
    const { promise, resolve } = Promise.withResolvers<void>();
    server.hold = promise;
    change(1);
    change(2);
    await pass(250);
    server.likes = 5;
    set({ likes: 2 }, idOf(1));
    resolve();
    await pass(2);
    expect(likes()).toEqual(["new 2", "new 1"]);
  });

  test("are asked for again where an event told everybody's value while the answer was on its way", async () => {
    const { likes, server, tell } = await open(1);
    const { promise, resolve } = Promise.withResolvers<void>();
    server.notes[0].text = "new";
    const told = { op: "update", id: idOf(1), light: { ...server.notes[0], likes: 1 } } as const;
    Object.assign(server, { likes: 5, hold: promise });
    tell({ ...told, own: ["likes"] });
    await pass(250);
    Object.assign(server, { likes: 1, hold: null });
    tell(told);
    resolve();
    await pass(10_000);
    expect(likes()).toEqual(["new 1"]);
  });

  test("are asked for again where the app has set one and set it back while the answer was on its way", async () => {
    const { change, likes, server, set } = await open(1);
    const { promise, resolve } = Promise.withResolvers<void>();
    server.hold = promise;
    change(1);
    server.likes = 2;
    await pass(250);
    set({ likes: 2 }, idOf(1));
    set({ likes: 1 }, idOf(1));
    Object.assign(server, { likes: 1, hold: null });
    resolve();
    await pass(2);
    expect(likes()).toEqual(["new 1"]);
    await pass(10_000);
    expect(likes()).toEqual(["new 1"]);
  });

  test("give way to a whole read that began later and came first", async () => {
    const { act, change, likes, server } = await open(1);
    const { promise, resolve } = Promise.withResolvers<void>();
    server.hold = promise;
    change(1);
    await pass(250);
    Object.assign(server, { likes: 5, hold: null });
    await act.refreshOwnNoteInGroup();
    resolve();
    await pass(2);
    expect(likes()).toEqual(["new 5"]);
  });

  test("are asked for anew where the list was read while an older question still waits for its server", async () => {
    const { act, change, likes, reads, server } = await open(2);
    server.hold = Promise.withResolvers<void>().promise;
    change(1);
    await pass(250);
    Object.assign(server, { likes: 5, hold: null });
    await act.refreshOwnNoteInGroup();
    server.likes = 6;
    change(2);
    await pass(5_000);
    expect(likes()).toEqual(["new 5", "new 6"]);
    expect(reads).toEqual([[idOf(1)], "whole", [idOf(2)]]);
  });

  test("are not waited for where a hand is on the page, as no row moves, and wait for a hidden tab", async () => {
    const { change, likes, reads, server } = await open(1);
    const tab = document as unknown as EventTarget & { visibilityState: string };
    server.likes = 5;
    change(1);
    for (const _ of [1, 2, 3, 4, 5]) {
      tab.dispatchEvent(new Event("scroll"));
      await pass(50);
    }
    expect(likes()).toEqual(["new 5"]);
    Object.assign(tab, { visibilityState: "hidden" });
    for (const _ of [1, 2, 3]) {
      change(1);
      await pass(60_000);
    }
    expect(reads).toHaveLength(1);
    Object.assign(tab, { visibilityState: "visible" });
    tab.dispatchEvent(new Event("visibilitychange"));
    await pass(2);
    expect(reads).toEqual([[idOf(1)], [idOf(1)]]);
  });

  test("come within two seconds in a room of a thousand, and later in one of more", async () => {
    random.mockReturnValue(0);
    for (const [viewers, longestMs] of [
      [2, 2_000],
      [1_000, 2_000],
      [5_000, 10_000],
    ]) {
      const { change, reads } = await open(1);
      for (const _ of [1, 2, 3, 4]) {
        change(1, { viewers });
        await pass(longestMs + 2);
      }
      expect(reads).toHaveLength(4);
      change(1, { viewers });
      await pass(longestMs - 100);
      expect(reads).toHaveLength(4);
    }
  });

  test("come with the whole list where asking for them alone fails, and alone once it was read", async () => {
    const { change, likes, reads, server } = await open(2);
    Object.assign(server, { likes: 5, isAway: true });
    change(1);
    await pass(10_000);
    expect(likes()).toEqual(["new 5", "old 5"]);
    expect(reads).toEqual([[idOf(1)], "whole"]);
    Object.assign(server, { likes: 6, isAway: false });
    change(1);
    await pass(10_000);
    expect(likes()).toEqual(["new 6", "old 5"]);
    expect(reads).toEqual([[idOf(1)], "whole", [idOf(1)]]);
  });

  test("come once the wait a limiting server names is over, in one request for all told of by then", async () => {
    const { act, change, likes, reads, server } = await open(4);
    Object.assign(server, { likes: 5, limitedSeconds: 20 });
    change(1);
    await pass(300);
    Object.assign(server, { likes: 6, limitedSeconds: 0 });
    for (const place of [2, 3, 2, 1, 2]) {
      change(place);
      await pass(3_000);
    }
    expect(likes()).toEqual(["new 1", "new 1", "new 1", "old 1"]);
    expect(reads).toEqual([[idOf(1)]]);
    await pass(8_000);
    expect(likes()).toEqual(["new 6", "new 6", "new 6", "old 1"]);
    expect(reads.map((ids) => [...ids].toSorted())).toEqual([[idOf(1)], [idOf(1), idOf(2), idOf(3)]]);

    server.limitedSeconds = 20;
    change(4);
    await pass(3_000);
    Object.assign(server, { likes: 7, limitedSeconds: 0 });
    reads.length = 0;
    await act.refreshOwnNoteInGroup();
    await pass(60_000);
    expect(likes()).toEqual(["new 7", "new 7", "new 7", "new 7"]);
    expect(reads).toEqual(["whole"]);
  });

  test("are asked for as rarely as a whole list for ten minutes after a server limited them", async () => {
    random.mockReturnValue(0);
    const { change, reads, server } = await open(1);
    const askedIn = async (seconds: number) => {
      reads.length = 0;
      for (let second = 0; second < seconds; second += 1) {
        change(1);
        await pass(1_000);
      }
      return reads.length;
    };
    await askedIn(20);
    expect(await askedIn(60)).toBeGreaterThanOrEqual(19);
    server.limitedSeconds = 1;
    await askedIn(5);
    server.limitedSeconds = 0;
    await askedIn(20);
    expect(await askedIn(60)).toBeLessThanOrEqual(12);
    await pass(600_000);
    await askedIn(20);
    expect(await askedIn(60)).toBeGreaterThanOrEqual(19);
  });

  test("come with the whole list for ten minutes from a server that answers with its page", async () => {
    const { change, likes, reads, server } = await open(2);
    server.isOld = true;
    for (const count of [5, 6]) {
      server.likes = count;
      change(2);
      await pass(10_000);
      expect(likes()).toEqual([`old ${count}`, `new ${count}`]);
    }
    expect(reads).toEqual([[idOf(2)], "whole", "whole"]);
    Object.assign(server, { likes: 7, isOld: false });
    await pass(600_000);
    change(2);
    await pass(10_000);
    expect(likes()).toEqual(["old 6", "new 7"]);
  });

  test("come with the whole list where more rows are told of than one request takes", async () => {
    const { change, likes, reads, server } = await open(60, 60);
    server.likes = 5;
    for (const { place } of server.notes.slice(0, 51)) change(place);
    await pass(10_000);
    expect(reads).toEqual(["whole"]);
    expect(new Set(likes())).toEqual(new Set(["new 5", "old 5"]));
  });

  test.each([
    { when: "before they are asked for" },
    { when: "before they are answered" },
    { when: "to one that no usual claim names", claims: { badge: "ben" } },
  ])("come once with the whole list where the account changed $when", async ({ when, claims }) => {
    const { change, likes, reads, server } = await open(2);
    const { promise, resolve } = Promise.withResolvers<void>();
    server.hold = promise;
    change(1);
    if (when === "before they are answered") await pass(250);
    page.jwt = tokenOf("ben", claims);
    setAuth({});
    Object.assign(server, { likes: 5, hold: null });
    resolve();
    await pass(10_000);
    expect(likes()).toEqual(["new 5", "old 5"]);
    expect(reads.filter((read) => read === "whole")).toHaveLength(1);
    reads.length = 0;
    server.likes = 6;
    change(1);
    await pass(10_000);
    expect(likes()).toEqual(["new 6", "old 5"]);
    expect(reads).toEqual([[idOf(1)]]);
  });

  test("do not keep another account waiting for as long as a limiting server told the one before", async () => {
    const { change, likes, reads, server } = await open(2);
    Object.assign(server, { likes: 5, limitedSeconds: 3_600 });
    change(1);
    await pass(300);
    page.jwt = tokenOf("ben");
    setAuth({});
    Object.assign(server, { likes: 6, limitedSeconds: 0 });
    await pass(15_000);
    expect(likes()).toEqual(["new 6", "old 6"]);
    server.likes = 7;
    change(2);
    await pass(10_000);
    expect(likes()).toEqual(["new 6", "new 7"]);
    expect(reads).toEqual([[idOf(1)], "whole", [idOf(2)]]);
  });

  test("come with the whole list where a key that holds no claims took the place of another", async () => {
    pageFetch.setJwt("key-of-ann");
    const { change, likes, reads, server } = await open(2);
    pageFetch.setJwt("key-of-ben");
    server.likes = 5;
    change(1);
    await pass(10_000);
    expect(likes()).toEqual(["new 5", "old 5"]);
    change(1);
    await pass(10_000);
    expect(reads).toEqual(["whole", [idOf(1)]]);
  });

  test("come with the whole list where it was read for another account that has left again", async () => {
    const { act, change, likes, reads, server } = await open(2);
    const signIn = (id: string, count: number) => {
      page.jwt = tokenOf(id);
      setAuth({});
      server.likes = count;
    };
    signIn("ben", 7);
    await act.refreshOwnNoteInGroup();
    expect(likes()).toEqual(["old 7", "old 7"]);
    signIn("ann", 1);
    change(1);
    await pass(10_000);
    expect(likes()).toEqual(["new 1", "old 1"]);
    change(1);
    await pass(10_000);
    expect(reads).toEqual(["whole", "whole", [idOf(1)]]);
  });

  test("are left where nobody watches the list any more", async () => {
    const { act, change, likes, list, server } = await open(1);
    const { promise, resolve } = Promise.withResolvers<void>();
    server.hold = promise;
    server.likes = 5;
    change(1);
    await pass(250);
    await act.watchLiveOwnNoteInGroup(null);
    await pass(2);
    expect(list.mock.lastCall?.at(-1)).toMatchObject({ signal: { aborted: true } });
    resolve();
    await pass(10_000);
    expect(likes()).toEqual(["new 1"]);
  });
});
