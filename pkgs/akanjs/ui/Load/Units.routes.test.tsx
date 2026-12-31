import "../../test/registerDom";
import { afterEach, beforeAll, beforeEach, expect, mock, test } from "bun:test";
import { DataList } from "akanjs/base";
import type { ServerInit } from "akanjs/fetch";
import { act, Activity, type ReactNode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { itemFixtureOf, l, setTestEnv } from "../testHelpers.fixture";

interface Item {
  id: string;
  title: string;
}
interface View {
  shop?: string;
  page?: number;
  sort?: string;
}
type Init = ServerInit<"routedItem", Item>;

let Units: typeof import("./Units").default;
let Pagination: typeof import("./Pagination").default;
let makeStore: () => void;
let slice: {
  get: () => Record<string, unknown>;
  set: (state: Record<string, unknown>) => void;
  do: Record<string, (...args: unknown[]) => Promise<void>>;
};
let held: (() => void)[] | null = null;
const reads: string[] = [];
let isReplayed = false;
let answeredAt = Date.now() - 60_000;

const rowOf = ({ shop = "a", page = 1, sort = "latest" }: View): Item => {
  const title = `${shop} ${sort} ${page}`;
  return { id: Buffer.from(title).toString("hex").padEnd(24, "0").slice(-24), title };
};
const initOf = (view: View = {}): Init => ({
  refName: "routedItem",
  sliceName: "routedItem",
  argLength: 1,
  routedItemObjList: [rowOf(view)],
  routedItemObjInsight: { count: 3 },
  pageOfRoutedItem: view.page ?? 1,
  lastPageOfRoutedItem: 3,
  limitOfRoutedItem: 1,
  hasMoreOfRoutedItem: (view.page ?? 1) < 3,
  queryArgsOfRoutedItem: [view.shop ?? "a"],
  sortOfRoutedItem: view.sort ?? "latest",
  routedItemInitAt: new Date((answeredAt += 1000)),
});

beforeAll(async () => {
  setTestEnv("routedtest");
  const { Full, Light, Insight, storeMaker } = await itemFixtureOf("routedItem");
  const client = await import("akanjs/client");
  const { st } = await import("akanjs/store");
  slice = st as unknown as typeof slice;
  client.registerClientRuntime({
    usePage: () => ({ path: "/", lang: "en", l }),
    fetch: { sortKeyMap: new Map([["routedItem", ["latest"]]]), filterQueryMap: new Map([["routedItem", {}]]) },
  } as never);
  globalThis.__AKAN_RSC_IS_FROM_CACHE__ = () => isReplayed;
  const calls = {
    sortValueMap: Object.assign(mock(), { get: () => undefined }),
    routedItemList: mock(async (shop: string, skip: number, _limit: number, sort: string) => {
      reads.push(rowOf({ shop, page: skip + 1, sort }).title);
      if (held) await new Promise<void>((resolve) => held?.push(resolve));
      return [new Light(rowOf({ shop, page: skip + 1, sort }))];
    }),
    routedItemInsight: mock(async () => new Insight({ count: 3 })),
    removeRoutedItem: mock(async (id: string) => Object.assign(new Full({ id, title: "" }), { removedAt: new Date() })),
  };
  const sliceArgs = [{ type: "param", name: "shop", refName: "String" }];
  makeStore = storeMaker({ root: "routedRoot", calls, sliceArgs });
  ({ default: Units } = await import("./Units"));
  ({ default: Pagination } = await import("./Pagination"));
});
beforeEach(() => {
  globalThis.__AKAN_SLICE_CLAIMS__?.holders.clear();
  isReplayed = false;
  held = null;
  makeStore();
});
let close = async () => {};
afterEach(async () => await close());

const listOf = (init: Init, staleTime?: number) => (
  <Units<"routedItem", Item>
    init={init}
    staleTime={staleTime}
    pagination={false}
    renderItem={(item) => <p>{item.title}</p>}
  />
);
const open = () => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  close = async () => {
    await act(async () => root.unmount());
    container.remove();
  };
  const draw = (page: ReactNode) => act(async () => root.render(<Suspense>{page}</Suspense>));
  return {
    /** The page of the list, as the server answered the address or, `isKept`, as the browser kept it. */
    show: async (
      init: Init,
      { isKept = false, staleTime = undefined as number | undefined, beside = null as ReactNode } = {},
    ) => {
      isReplayed = isKept;
      await draw(
        <main key="list">
          <section>{listOf(init, staleTime)}</section>
          <Pagination init={init} />
          {beside}
        </main>,
      );
    },
    leave: () => draw(<main key="detail" />),
    press: (page: string) =>
      act(async () => {
        const buttons = [...container.querySelectorAll<HTMLButtonElement>("main > div button")];
        buttons.find((button) => button.textContent === page)?.click();
      }),
    seen: () => ({
      rows: [...container.querySelectorAll("section p")].map((row) => row.textContent),
      page: container.querySelector('[aria-current="page"]')?.textContent,
    }),
  };
};
const holdReads = () => {
  held = [];
  return () =>
    act(async () => {
      const answers = held ?? [];
      held = null;
      for (const answer of answers) answer();
      await Bun.sleep(1);
    });
};

test.each([
  ["page", { page: 2 }],
  ["sort", { sort: "oldest" }],
])("a link back to the list's first address shows it, after another %s and a detail page", async (_, view) => {
  const app = open();
  const first = initOf();
  await app.show(first);
  await app.show(initOf(view));
  await app.leave();
  await app.show(first, { isKept: true });
  expect(app.seen()).toEqual({ rows: ["a latest 1"], page: "1" });
});

test("the pager beside the list follows a press made while the rows of a route are read again", async () => {
  const app = open();
  const first = initOf();
  await app.show(first);
  await app.show(initOf({ page: 2 }));
  const answer = holdReads();
  await app.show(first, { isKept: true });
  await app.press("3");
  await answer();
  expect(app.seen()).toEqual({ rows: ["a latest 3"], page: "3" });
});

const tickAll = () => act(async () => void slice.do.selectRoutedItem([...(slice.get().routedItemList as Item[])]));
const ticked = () => [...(slice.get().routedItemSelection as Item[])].map(({ title }) => title);

test("the rows ticked in a list are ticked again once a drawer with another list of the slice is closed", async () => {
  const app = open();
  const first = initOf();
  await app.show(first);
  await tickAll();
  await app.show(first, { beside: <aside>{listOf(initOf({ shop: "b" }))}</aside> });
  await app.show(first);
  expect(app.seen().rows).toEqual(["a latest 1"]);
  expect(ticked()).toEqual(["a latest 1"]);
});

test("the rows ticked in a drawer are none of the list under it", async () => {
  const app = open();
  const first = initOf();
  await app.show(first);
  await app.show(first, { beside: <aside>{listOf(initOf({ shop: "b" }))}</aside> });
  await tickAll();
  await app.show(first);
  expect(app.seen().rows).toEqual(["a latest 1"]);
  expect(ticked()).toEqual([]);
});

test("a page the reader asked for before the route moved on and back is not shown under the route's", async () => {
  const app = open();
  const first = initOf();
  await app.show(first);
  const answer = holdReads();
  await app.press("3");
  await app.show(initOf({ page: 2 }));
  await app.show(first, { isKept: true });
  await answer();
  expect(app.seen().rows).toEqual(["a latest 1"]);
});

test("the page a reader turned to by the list's own pager stands after a detail page and back", async () => {
  const app = open();
  const first = initOf();
  await app.show(first);
  await app.press("3");
  await app.leave();
  await app.show(first, { isKept: true });
  expect(app.seen()).toEqual({ rows: ["a latest 3"], page: "3" });
});

test("another page of the same query that the browser kept is read again once", async () => {
  const app = open();
  const first = initOf();
  await app.show(first);
  await app.show(initOf({ page: 2 }));
  reads.length = 0;
  await app.show(first, { isKept: true });
  await app.show(first, { isKept: true });
  expect(reads).toEqual(["a latest 1"]);
});

test("another query writes no selection where nothing is ticked", async () => {
  const app = open();
  await app.show(initOf());
  const { routedItemSelection } = slice.get();
  await app.show(initOf({ shop: "b" }));
  expect(slice.get().routedItemSelection).toBe(routedItemSelection);
});

test("the rows ticked in a list stay ticked as its route comes again with arguments made of the clock", async () => {
  const app = open();
  const since = (at: string) => ({ ...initOf(), queryArgsOfRoutedItem: [at] }) as unknown as Init;
  await app.show(since("10:00:00"));
  await tickAll();
  await app.show(since("10:00:07"));
  expect(ticked()).toEqual(["a latest 1"]);
});

test("a ticked row that was removed in a drawer is not ticked again once that is closed", async () => {
  const app = open();
  const first = initOf();
  await app.show(first);
  const gone = { id: "f".repeat(24), title: "gone" } as Item;
  await act(async () => slice.set({ routedItemList: new DataList([...(slice.get().routedItemList as Item[]), gone]) }));
  await tickAll();
  await app.show(first, { beside: <aside>{listOf(initOf({ shop: "b" }))}</aside> });
  await app.show(first);
  expect(ticked()).toEqual(["a latest 1"]);
});

test("a link to the page the reader had turned to, and one back to the first, each show their own", async () => {
  const app = open();
  const [first, second] = [initOf(), initOf({ page: 2 })];
  await app.show(first);
  await app.press("2");
  await app.leave();
  await app.show(second, { isKept: true });
  await app.leave();
  await app.show(first, { isKept: true });
  expect(app.seen()).toEqual({ rows: ["a latest 1"], page: "1" });
});

test("the last of two lists of one query has its own rows again after a detail page and back", async () => {
  const app = open();
  const [first, last] = [initOf({ sort: "oldest" }), initOf()];
  const beside = <aside>{listOf(last)}</aside>;
  await app.show(first, { beside });
  expect(app.seen().rows).toEqual(["a latest 1"]);
  await app.leave();
  await app.show(first, { beside, isKept: true });
  expect(app.seen().rows).toEqual(["a latest 1"]);
});

test("a route that moves on to the page the reader had turned to is followed back from a detail page", async () => {
  const app = open();
  const [first, second] = [initOf(), initOf({ page: 2 })];
  await app.show(first);
  await act(async () => await slice.do.refreshRoutedItem({ page: 2 }));
  await app.show(second, { isKept: true });
  await app.leave();
  await app.show(first, { isKept: true });
  expect(app.seen()).toEqual({ rows: ["a latest 1"], page: "1" });
});

test("a row ticked on another page of the list is ticked again once a drawer over it is closed", async () => {
  const app = open();
  const first = initOf();
  await app.show(first);
  await tickAll();
  await app.press("2");
  await app.show(first, { beside: <aside>{listOf(initOf({ shop: "b" }))}</aside> });
  await app.show(first);
  expect(app.seen().rows).toEqual(["a latest 2"]);
  expect(ticked()).toEqual(["a latest 1"]);
});

test("going back to a page of the list shows it, after another query and a filter of the reader's own", async () => {
  const app = open();
  const second = initOf({ page: 2 });
  await app.show(second);
  await app.show(initOf({ shop: "b" }));
  await act(async () => await slice.do.setQueryArgsOfRoutedItem("a"));
  await app.show(second, { isKept: true });
  expect(app.seen()).toEqual({ rows: ["a latest 2"], page: "2" });
});

test("the ticks changed in a drawer with the same query, sorted another way, stay as they were left there", async () => {
  const app = open();
  const first = initOf();
  await app.show(first);
  await tickAll();
  await app.show(first, { beside: <aside>{listOf(initOf({ sort: "oldest" }))}</aside> });
  await act(
    async () => void slice.do.selectRoutedItem([...(slice.get().routedItemSelection as Item[])], { remove: true }),
  );
  await app.show(first);
  expect(app.seen().rows).toEqual(["a latest 1"]);
  expect(ticked()).toEqual([]);
});

test("the ticks of a list are not put on another drawer that opens while its rows are read again", async () => {
  const app = open();
  const first = initOf();
  const drawerOf = (shop: string) => ({ beside: <aside key={shop}>{listOf(initOf({ shop }))}</aside> });
  await app.show(first);
  await tickAll();
  await app.show(first, drawerOf("b"));
  const answer = holdReads();
  await app.show(first);
  await app.show(first, drawerOf("c"));
  await tickAll();
  await answer();
  expect(ticked()).toEqual(["c latest 1"]);
});

test("a ticked row that was removed in a drawer, and is on another page of the list, is not ticked again", async () => {
  const app = open();
  const first = initOf();
  await app.show(first);
  await tickAll();
  await app.press("2");
  await app.show(first, { beside: <aside>{listOf(initOf({ shop: "b" }))}</aside> });
  await act(async () => await slice.do.removeRoutedItem(rowOf({}).id));
  await app.show(first);
  expect(app.seen().rows).toEqual(["a latest 2"]);
  expect(ticked()).toEqual([]);
});

test("of two lists drawn from one init, the one that stays keeps the page the reader turned to", async () => {
  const app = open();
  const first = initOf();
  await app.show(first, { beside: <aside>{listOf(first)}</aside> });
  await app.press("2");
  await app.show(first);
  expect(app.seen()).toEqual({ rows: ["a latest 2"], page: "2" });
});

test("a list in a tab that is shown again has its own rows, where the other tab sorts the same query another way", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  close = async () => await act(async () => root.unmount());
  const [latest, oldest] = [listOf(initOf()), listOf(initOf({ sort: "oldest" }))];
  const showTab = (name: "latest" | "oldest") =>
    act(async () => {
      root.render(
        <>
          <Activity mode={name === "latest" ? "visible" : "hidden"}>
            <section id="latest">{latest}</section>
          </Activity>
          <Activity mode={name === "oldest" ? "visible" : "hidden"}>
            <section id="oldest">{oldest}</section>
          </Activity>
        </>,
      );
      await Bun.sleep(1);
    });
  await showTab("latest");
  await showTab("oldest");
  expect(container.querySelector("#oldest p")?.textContent).toBe("a oldest 1");
  await showTab("latest");
  expect(container.querySelector("#latest p")?.textContent).toBe("a latest 1");
});

test("a ticked row of a list that loaded more stays ticked once a drawer over it is closed", async () => {
  const app = open();
  const first = initOf();
  await app.show(first);
  await act(async () => await slice.do.loadMoreOfRoutedItem());
  await tickAll();
  expect(ticked()).toEqual(["a latest 1", "a latest 2"]);
  await app.show(first, { beside: <aside>{listOf(initOf({ shop: "b" }))}</aside> });
  await app.show(first);
  expect(ticked()).toEqual(["a latest 1", "a latest 2"]);
});

test("what is ticked in two lists of one query is ticked again once a drawer over them is closed", async () => {
  const app = open();
  const [first, last] = [initOf(), initOf({ sort: "oldest" })];
  const under = (drawer?: ReactNode) => (
    <>
      <aside>{listOf(last)}</aside>
      {drawer}
    </>
  );
  await app.show(first, { beside: under() });
  await act(async () => await slice.do.setSortOfRoutedItem("latest"));
  await tickAll();
  const before = ticked();
  await app.show(first, { beside: under(listOf(initOf({ shop: "b" }))) });
  await app.show(first, { beside: under() });
  expect([before, ticked()]).toEqual([["a latest 1"], ["a latest 1"]]);
});

test("going back to a page of the list shows it, though a drawer that is closed had that page too", async () => {
  const app = open();
  const first = initOf();
  await app.show(first);
  const second = initOf({ page: 2 });
  await app.show(second);
  await app.press("1");
  await app.show(second, { beside: <aside>{listOf(initOf())}</aside> });
  await app.show(second);
  await app.press("3");
  await app.show(first, { isKept: true });
  expect(app.seen()).toEqual({ rows: ["a latest 1"], page: "1" });
});

test("the pager beside the list follows a filter chosen while the rows of a route are read again", async () => {
  const app = open();
  const answer = holdReads();
  await app.show(initOf({ page: 2 }), { staleTime: 0 });
  await act(async () => void slice.do.setQueryArgsOfRoutedItem("b"));
  await answer();
  expect(app.seen()).toEqual({ rows: ["b latest 1"], page: "1" });
});

test("a list opened again shows its route, though a page pressed before it was left is still being read", async () => {
  const app = open();
  const first = initOf();
  await app.show(first);
  const answer = holdReads();
  await app.press("3");
  await app.leave();
  await app.show(first);
  await answer();
  expect(app.seen()).toEqual({ rows: ["a latest 1"], page: "1" });
});
