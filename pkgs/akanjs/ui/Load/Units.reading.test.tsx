import "../../test/registerDom";
import { afterEach, beforeAll, beforeEach, describe, expect, jest, mock, test } from "bun:test";
import type { ServerInit } from "akanjs/fetch";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { itemFixtureOf, l, setTestEnv } from "../testHelpers.fixture";

interface Item {
  id: string;
  title: string;
}
type Tell = (event: object) => void;

let Units: typeof import("./Units").default;
let InfiniteScroll: typeof import("../InfiniteScroll").InfiniteScroll;
let st: {
  use: Record<string, () => boolean>;
  do: Record<string, (...args: unknown[]) => Promise<void>>;
};
let open: () => void;
let tell: Tell = () => undefined;
let written: Item[] = [];
let root: Root | null = null;

let onTheirWay: Promise<void> | undefined;
let reachTop: () => void = () => undefined;
class TopObserver {
  constructor(seen: (entries: { isIntersecting: boolean }[]) => void) {
    reachTop = () => seen([{ isIntersecting: true }]);
  }
  observe = () => undefined;
  unobserve = () => undefined;
  disconnect = () => undefined;
}
globalThis.IntersectionObserver = TopObserver as unknown as typeof IntersectionObserver;

const Scrolled = ({ children, reverse }: { children: ReactNode; reverse: boolean }) => {
  const hasMore = st.use.hasMoreOfReadItem();
  return (
    <InfiniteScroll reverse={reverse} hasMore={hasMore} onLoadMore={() => onTheirWay ?? st.do.loadMoreOfReadItem()}>
      {children}
    </InfiniteScroll>
  );
};

const itemOf = (nth: number): Item => ({ id: String(nth).padStart(24, "0"), title: `m${nth}` });
const say = (nth: number) =>
  act(async () => {
    written = [itemOf(nth), ...written];
    tell({ op: "enter", id: itemOf(nth).id, light: itemOf(nth) });
  });

beforeAll(async () => {
  setTestEnv("readingtest");
  const { Light, Insight, storeMaker } = await itemFixtureOf("readItem");
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({
    usePage: () => ({ path: "/", lang: "en", l }),
    fetch: { sortKeyMap: new Map([["readItem", ["newest"]]]), filterQueryMap: new Map([["readItem", {}]]) },
  } as never);
  const calls = {
    sortValueMap: Object.assign(mock(), { get: () => ({ newest: { title: -1 } }) }),
    readItemList: mock(async (skip: number, limit: number) =>
      written.slice(skip, skip + limit).map((row) => new Light(row)),
    ),
    readItemInsight: mock(async () => new Insight({ count: written.length })),
    subscribeReadItemLive: mock((told: Tell) => {
      tell = told;
      return () => undefined;
    }),
  };
  open = storeMaker({ root: "readingRoot", calls, live: { sort: ["newest"] } });
  ({ default: Units } = await import("./Units"));
  ({ InfiniteScroll } = await import("../InfiniteScroll"));
  ({ st } = (await import("akanjs/store")) as unknown as { st: typeof st });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.replaceChildren();
});

const show = async (inside: (list: ReactNode) => ReactNode, stored = 5, props: object = { pagination: false }) => {
  open();
  globalThis.__AKAN_SLICE_CLAIMS__?.holders.clear();
  written = [5, 4, 3, 2, 1].map(itemOf).slice(0, stored);
  const init: ServerInit<"readItem", Item> = {
    refName: "readItem",
    sliceName: "readItem",
    argLength: 0,
    readItemObjList: written.slice(0, 3),
    readItemObjInsight: { count: stored },
    pageOfReadItem: 1,
    lastPageOfReadItem: 2,
    limitOfReadItem: 3,
    hasMoreOfReadItem: stored > 3,
    queryArgsOfReadItem: [],
    sortOfReadItem: "newest",
    readItemInitAt: new Date(),
  };
  const container = document.createElement("div");
  container.style.overflowY = "auto";
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(inside(<Units<"readItem", Item> init={init} {...props} renderItem={(item) => <p>{item.title}</p>} />));
  });
  const box = Object.defineProperties(container, {
    scrollHeight: { value: 1000 },
    clientHeight: { value: 400 },
    scrollTop: { value: 0, writable: true },
  });
  const scrollTo = (top: number) =>
    act(async () => {
      box.scrollTop = top;
      box.dispatchEvent(new Event("scroll"));
    });
  await scrollTo(600);
  return { box, scrollTo, rows: () => [...container.querySelectorAll("p")].map((row) => row.textContent) };
};
const upward = (list: ReactNode) => <Scrolled reverse>{list}</Scrolled>;
const downward = (list: ReactNode) => <Scrolled reverse={false}>{list}</Scrolled>;

test("a list that loads upward keeps the rows above the one being read as new ones come", async () => {
  const { rows, scrollTo } = await show(upward);
  expect(rows()).toEqual(["m5", "m4", "m3"]);
  await scrollTo(200);
  await say(6);
  await say(7);
  expect(rows()).toEqual(["m7", "m6", "m5", "m4", "m3"]);
  await act(async () => await st.do.loadMoreOfReadItem());
  expect(rows()).toEqual(["m7", "m6", "m5", "m4", "m3", "m2", "m1"]);
});

test("and again after it was read for other arguments", async () => {
  const { rows, scrollTo } = await show(upward);
  await scrollTo(200);
  await act(async () => await st.do.initReadItem({ sort: "newest", limit: 2 }));
  expect(rows()).toEqual(["m5", "m4"]);
  await say(6);
  expect(rows()).toEqual(["m6", "m5", "m4"]);
});

test("a list whose end is in sight keeps to its page, as one that does not load upward does", async () => {
  const atEnd = await show(upward);
  await say(6);
  expect(atEnd.rows()).toEqual(["m6", "m5", "m4"]);
  await act(async () => root?.unmount());
  const plain = await show((list) => list);
  await plain.scrollTo(200);
  await say(6);
  expect(plain.rows()).toEqual(["m6", "m5", "m4"]);
});

test("a chat that glides to its newest row keeps to its page, though Chrome moves it up for a row that was dropped", async () => {
  const { rows, scrollTo, box } = await show(upward);
  for (const [nth, padding] of [
    [6, 0],
    [7, 0],
    [8, 16],
    [9, 16],
  ]) {
    box.style.paddingBottom = `${padding}px`;
    await say(nth);
    await scrollTo(570);
    await scrollTo(600 - padding);
  }
  expect(rows()).toEqual(["m9", "m8", "m7"]);
});

test("a list holds one page again once its end is back in sight, but not yet what was loaded meanwhile", async () => {
  const { rows, scrollTo } = await show(upward);
  await scrollTo(200);
  await say(6);
  await say(7);
  await scrollTo(600);
  expect(rows()).toEqual(["m7", "m6", "m5", "m4", "m3"]);
  await say(8);
  expect(rows()).toEqual(["m8", "m7", "m6"]);
  await scrollTo(200);
  await act(async () => await st.do.loadMoreOfReadItem());
  await scrollTo(600);
  await say(9);
  expect(rows()).toEqual(["m9", "m8", "m7", "m6", "m5", "m4", "m3"]);
});

test("the list that a phone scrolls by itself keeps the row being read as well", async () => {
  const userAgent = Object.getOwnPropertyDescriptor(navigator, "userAgent");
  Object.defineProperty(navigator, "userAgent", { value: "iPhone", configurable: true });
  const { rows, scrollTo } = await show((list) => list, 5, { reverse: true });
  await scrollTo(200);
  await say(6);
  Reflect.deleteProperty(navigator, "userAgent");
  if (userAgent) Object.defineProperty(navigator, "userAgent", userAgent);
  expect(rows()).toEqual(["m3", "m4", "m5", "m6"]);
});

test("a chat with fewer rows than its page keeps the place as well, once it fills up", async () => {
  const { rows, scrollTo } = await show(upward, 2);
  await scrollTo(200);
  await say(6);
  await say(7);
  expect(rows()).toEqual(["m7", "m6", "m5", "m4"]);
});

describe("once the person stands still where new rows come in", () => {
  const given = Element.prototype.getBoundingClientRect;
  let rowHeight = 400;
  const wait = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
  const touch = (type: string, touches: number) =>
    act(async () => void document.dispatchEvent(Object.assign(new Event(type), { touches: { length: touches } })));
  const loadMore = () => act(async () => await st.do.loadMoreOfReadItem());

  beforeEach(() => {
    jest.useFakeTimers();
    rowHeight = 400;
    //? Rows stand on one another from the end of a box that is 400 high, the newest one last.
    Element.prototype.getBoundingClientRect = function (this: Element) {
      const nth = this.tagName === "P" ? [...(this.parentElement?.children ?? [])].indexOf(this) : 0;
      const bottom = 400 - nth * rowHeight;
      return { top: this.tagName === "P" ? bottom - rowHeight : 0, bottom } as DOMRect;
    };
  });
  afterEach(() => {
    onTheirWay = undefined;
    Element.prototype.getBoundingClientRect = given;
    jest.useRealTimers();
    getSelection()?.removeAllRanges();
  });
  const readBack = async (props: object = {}) => {
    const list = await show(upward, 5, { pagination: false, ...props });
    await list.scrollTo(200);
    await loadMore();
    await say(6);
    return list;
  };
  const all = ["m6", "m5", "m4", "m3", "m2", "m1"];

  test("the older rows they loaded go, and come again in order as they read up again", async () => {
    const { rows, scrollTo } = await readBack();
    await wait(2_000);
    expect(rows()).toEqual(all);
    await scrollTo(600);
    await wait(400);
    expect(rows()).toEqual(all);
    await wait(200);
    expect(rows()).toEqual(["m6", "m5", "m4"]);
    await scrollTo(200);
    await loadMore();
    expect(rows()).toEqual(all);
    await say(7);
    await scrollTo(600);
    await wait(600);
    await say(8);
    expect(rows()).toEqual(["m8", "m7", "m6"]);
  });

  test("as many stay as the screen and the one before it show", async () => {
    rowHeight = 170;
    const { rows, scrollTo } = await readBack();
    await scrollTo(600);
    await wait(600);
    expect(rows()).toEqual(["m6", "m5", "m4", "m3", "m2"]);
    for (const nth of [7, 8, 9]) await say(nth);
    await wait(600);
    expect(rows()).toEqual(["m9", "m8", "m7", "m6", "m5"]);
    await scrollTo(200);
    await loadMore();
    await scrollTo(600);
    await wait(2_000);
    expect(rows()).toHaveLength(8);
  });

  test("none goes under a finger, nor in the fling that follows it", async () => {
    const { rows, scrollTo } = await readBack();
    await touch("touchstart", 1);
    await scrollTo(600);
    await wait(2_250);
    await touch("touchend", 0);
    //? It comes to its end, bounces past it as on iOS, and is back there at last.
    for (const top of [500, 580, 620, 640, 620, 610, 600]) {
      await wait(100);
      await scrollTo(top);
    }
    await wait(200);
    expect(rows()).toEqual(all);
    await wait(600);
    expect(rows()).toEqual(["m6", "m5", "m4"]);
  });

  test("none goes while words are marked, or while older rows are on their way", async () => {
    const { box, rows, scrollTo } = await readBack();
    await scrollTo(600);
    getSelection()?.selectAllChildren(box);
    await wait(2_000);
    expect(rows()).toEqual(all);
    getSelection()?.removeAllRanges();
    const older = Promise.withResolvers<void>();
    onTheirWay = older.promise;
    await act(async () => reachTop());
    await wait(2_000);
    expect(rows()).toEqual(all);
    await act(async () => older.resolve());
    await wait(600);
    expect(rows()).toEqual(["m6", "m5", "m4"]);
  });

  test("what they loaded stays as long as nothing new came, though the newest row was removed", async () => {
    const { rows, scrollTo } = await show(upward);
    await scrollTo(200);
    await loadMore();
    await scrollTo(600);
    await wait(2_000);
    expect(rows()).toEqual(["m5", "m4", "m3", "m2", "m1"]);
    await act(async () => tell({ op: "leave", id: itemOf(5).id }));
    await scrollTo(600);
    await wait(2_000);
    expect(rows()).toEqual(["m4", "m3", "m2", "m1"]);
  });

  test("a list that loads downward keeps what they loaded, for they go on down from its start", async () => {
    const { rows, scrollTo } = await show(downward);
    await loadMore();
    await say(6);
    for (const top of [0, 600]) {
      await scrollTo(top);
      await wait(2_000);
      expect(rows()).toEqual(all);
    }
  });

  test("none goes where the last ones drawn need not be the oldest: in the app's own order, or in groups", async () => {
    const isPinned = ({ title }: Item) => Number(title === "m1");
    const inGroups = (items: Item[]) =>
      [0, 3].map((at) => (
        <div key={at}>
          {[...items].slice(at, at + 3).map(({ id, title }) => (
            <p key={id}>{title}</p>
          ))}
        </div>
      ));
    for (const props of [
      { sort: (a: Item, b: Item) => isPinned(b) - isPinned(a) },
      { renderList: inGroups },
      { filter: ({ title }: Item) => !["m6", "m5", "m4"].includes(title) },
    ]) {
      const { rows, scrollTo } = await readBack(props);
      await scrollTo(600);
      const before = rows();
      await wait(2_000);
      expect(rows()).toEqual(before);
      await act(async () => root?.unmount());
      document.body.replaceChildren();
    }
  });

  test("none goes while the focus, a text they typed or something that plays is in one of them", async () => {
    const withField = ({ id, title }: Item) => (
      <p key={id}>
        {title}
        <textarea />
        <video />
      </p>
    );
    const { box, rows, scrollTo } = await readBack({ renderList: (items: Item[]) => [...items].map(withField) });
    const field = box.querySelectorAll("textarea")[5];
    const film = box.querySelectorAll("video")[5];
    const comeBack = async () => {
      await scrollTo(600);
      await wait(600);
    };
    field.focus();
    await comeBack();
    expect(rows()).toEqual(all);
    field.value = "half an answer";
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.blur();
    await comeBack();
    expect(rows()).toEqual(all);
    field.value = "";
    Object.defineProperty(film, "paused", { value: false, configurable: true });
    await comeBack();
    expect(rows()).toEqual(all);
    Object.defineProperty(film, "paused", { value: true });
    await comeBack();
    expect(rows()).toEqual(["m6", "m5", "m4"]);
  });
});
