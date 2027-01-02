import "../../test/registerDom";
import { afterEach, beforeAll, beforeEach, expect, mock, test } from "bun:test";
import type { ServerInit } from "akanjs/fetch";
import { act, Activity, type CSSProperties, type ReactNode, useState } from "react";
import { itemFixtureOf, l, mountSuspense, setTestEnv } from "../testHelpers.fixture";

interface Line {
  id: string;
  title: string;
}

const limit = 3;
const titleOf = (nth: number) => `line ${String(nth).padStart(4, "0")}`;
const lineOf = (nth: number): Line => ({ id: String(nth).padStart(24, "0"), title: titleOf(nth) });
let stored: Line[] = [];
let tell: (event: object) => void = () => undefined;
let Units: typeof import("./Units").default;
let InfiniteScroll: typeof import("../InfiniteScroll").InfiniteScroll;
let makeStore: () => void;
let loadMore: () => Promise<void>;
let firstRowTop = 0;

beforeAll(async () => {
  setTestEnv("growingtest");
  const { Light, Insight, storeMaker } = await itemFixtureOf("line");
  const { registerClientRuntime } = await import("akanjs/client");
  const { st } = await import("akanjs/store");
  loadMore = () => (st.do as unknown as Record<string, () => Promise<void>>).loadMoreOfLine();
  registerClientRuntime({
    usePage: () => ({ path: "/", lang: "en", l }),
    fetch: { sortKeyMap: new Map([["line", ["latest"]]]), filterQueryMap: new Map([["line", {}]]) },
  } as never);
  makeStore = storeMaker({
    root: "growingRoot",
    live: { sort: ["latest"] },
    calls: {
      sortValueMap: Object.assign(mock(), { get: () => ({ latest: { title: -1 } }) }),
      lineList: mock(async (skip: number, take: number) =>
        stored.slice(skip, skip + take).map((line) => new Light(line)),
      ),
      lineInsight: mock(async () => new Insight({ count: stored.length })),
      subscribeLineLive: mock((told: typeof tell) => {
        tell = told;
        return () => undefined;
      }),
    },
  } as never);
  ({ default: Units } = await import("./Units"));
  ({ InfiniteScroll } = await import("../InfiniteScroll"));
});
let close = () => undefined as void;
let show: (mode: "hidden" | "visible") => Promise<void>;
/** `above` stands beside the rows, which then have no box of their own. */
const open = async (above?: ReactNode) => {
  close();
  globalThis.__AKAN_SLICE_CLAIMS__?.holders.clear();
  firstRowTop = 0;
  stored = Array.from({ length: 30 }, (_, idx) => lineOf(130 - idx));
  makeStore();
  const init = {
    refName: "line",
    sliceName: "line",
    argLength: 0,
    lineObjList: stored.slice(0, limit),
    lineObjInsight: { count: stored.length },
    pageOfLine: 1,
    lastPageOfLine: 10,
    limitOfLine: limit,
    hasMoreOfLine: true,
    queryArgsOfLine: [],
    sortOfLine: "latest",
    lineInitAt: new Date(),
  } as unknown as ServerInit<"line", Line>;
  const place = (row: HTMLElement | null) => {
    if (row)
      row.getBoundingClientRect = () =>
        new DOMRect(0, row.previousElementSibling?.matches("[data-line]") ? 0 : firstRowTop, 300, 20);
  };
  const Page = () => {
    const [mode, setMode] = useState<"hidden" | "visible">("visible");
    show = (next) => act(async () => setMode(next));
    return (
      <Activity mode={mode}>
        {above}
        <InfiniteScroll hasMore onLoadMore={loadMore}>
          <Units<"line", Line>
            init={init}
            noDiv={!!above}
            pagination={false}
            renderItem={(line) => (
              <p ref={place} data-line>
                {line.title}
              </p>
            )}
          />
        </InfiniteScroll>
      </Activity>
    );
  };
  ({ unmount: close } = await mountSuspense(<Page />));
  await act(async () => await loadMore());
  await act(async () => await loadMore());
};
beforeEach(() => open());
afterEach(() => close());

const shown = () => [...document.querySelectorAll("[data-line]")].map((line) => line.textContent);
const titles = (newest: number, count: number) => Array.from({ length: count }, (_, idx) => titleOf(newest - idx));
const hear = (count: number) =>
  act(async () => {
    for (let turn = 0; turn < count; turn += 1) {
      const light = lineOf(Number(stored[0].id) + 1);
      stored.unshift(light);
      tell({ op: "enter", id: light.id, light });
    }
  });
const leave = (nths: number[]) =>
  act(async () => {
    const ids = nths.map((nth) => lineOf(nth).id);
    stored = stored.filter(({ id }) => !ids.includes(id));
    for (const id of ids) tell({ op: "leave", id, light: null });
  });
const rest = () => act(async () => await Bun.sleep(700));

test("a live list left open at its top goes back to as many rows as were loaded, each time 500 came", async () => {
  expect(shown()).toEqual(titles(130, 9));
  await hear(500);
  await rest();
  expect(shown()).toEqual(titles(630, 509));
  await hear(10);
  await rest();
  expect(shown()).toEqual(titles(640, 9));
  await act(async () => await loadMore());
  expect(shown()).toEqual(titles(640, 12));
  await hear(510);
  await rest();
  expect(shown()).toEqual(titles(1150, 12));
});

test("who reads further down keeps every row until they are back at the top", async () => {
  firstRowTop = -200;
  await hear(510);
  await rest();
  expect(shown()).toHaveLength(519);
  firstRowTop = 0;
  await act(async () => void document.dispatchEvent(new Event("scroll")));
  await rest();
  expect(shown()).toEqual(titles(640, 9));
});

test("a live list whose loaded rows have all left is short again once 500 others came", async () => {
  await hear(20);
  await leave(Array.from({ length: 9 }, (_, idx) => 130 - idx));
  await hear(510);
  await rest();
  expect(shown().length).toBeLessThan(10);
});

test("counts the rows that came in on each visit, and not as loaded when its person comes back", async () => {
  for (let visit = 0; visit < 3; visit += 1) {
    await hear(200);
    await show("hidden");
    await show("visible");
  }
  await rest();
  expect(shown()).toEqual(titles(730, 9));
});

test.each<[string, CSSProperties]>([
  ["sticks to the top", { position: "sticky" }],
  ["is fixed there", { position: "fixed" }],
  ["is not shown", { display: "none" }],
])("who reads further down keeps every row under a heading that %s", async (_, style) => {
  await open(<h1 style={style}>Log</h1>);
  firstRowTop = -200;
  await hear(510);
  await rest();
  expect(shown()).toHaveLength(519);
});
