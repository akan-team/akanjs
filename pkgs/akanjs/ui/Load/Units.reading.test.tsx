import "../../test/registerDom";
import { afterEach, beforeAll, expect, mock, test } from "bun:test";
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

const Upward = ({ children }: { children: ReactNode }) => {
  const hasMore = st.use.hasMoreOfReadItem();
  return (
    <InfiniteScroll reverse hasMore={hasMore} onLoadMore={() => st.do.loadMoreOfReadItem()}>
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

const show = async (inside: (list: ReactNode) => ReactNode, stored = 5) => {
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
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(
      inside(<Units<"readItem", Item> init={init} pagination={false} renderItem={(item) => <p>{item.title}</p>} />),
    );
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
const upward = (list: ReactNode) => <Upward>{list}</Upward>;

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

test("a list holds one page again once its end is back in sight, but keeps what was loaded meanwhile", async () => {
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

test("a chat with fewer rows than its page keeps the place as well, once it fills up", async () => {
  const { rows, scrollTo } = await show(upward, 2);
  await scrollTo(200);
  await say(6);
  await say(7);
  expect(rows()).toEqual(["m7", "m6", "m5", "m4"]);
});
