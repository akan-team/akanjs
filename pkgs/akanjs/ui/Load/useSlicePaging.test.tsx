import "../../test/registerDom";
import { beforeAll, describe, expect, mock, test } from "bun:test";
import type { ServerInit } from "akanjs/fetch";
import { act } from "react";
import { itemFixtureOf, l, mountSuspense, setTestEnv, waitFor } from "../testHelpers.fixture";

let Units: typeof import("./Units").default;
let LoadPagination: typeof import("./Pagination").default;
let DataPagination: typeof import("../Data/Pagination").default;
let useSlicePaging: typeof import("./useSlicePaging").useSlicePaging;
let makeStore: (state?: Record<string, unknown>) => void;
let storeDo: Record<string, (...args: unknown[]) => Promise<void>>;

interface Item {
  id: string;
  title: string;
}
const rows = [
  { id: "aaaaaaaaaaaaaaaaaaaaaaaa", title: "Ada" },
  { id: "bbbbbbbbbbbbbbbbbbbbbbbb", title: "Bea" },
];
const slice = { refName: "pagingTestItem", sliceName: "pagingTestItem", argLength: 0 };

beforeAll(async () => {
  setTestEnv("pagingtest");
  const { Light, Insight, storeMaker } = await itemFixtureOf("pagingTestItem");
  const client = await import("akanjs/client");
  const { st } = await import("akanjs/store");
  storeDo = st.do as unknown as typeof storeDo;
  client.registerClientRuntime({
    usePage: () => ({ path: "/", lang: "en", l }),
    fetch: {
      sortKeyMap: new Map([["pagingTestItem", ["latest"]]]),
      filterQueryMap: new Map([["pagingTestItem", {}]]),
    },
  } as never);
  makeStore = storeMaker({
    root: "pagingRoot",
    calls: {
      pagingTestItemList: mock(async () => rows.map((row) => new Light(row))),
      pagingTestItemInsight: mock(async () => new Insight({ count: 25 })),
    },
  });
  ({ default: Units } = await import("./Units"));
  ({ default: LoadPagination } = await import("./Pagination"));
  ({ default: DataPagination } = await import("../Data/Pagination"));
  ({ useSlicePaging } = await import("./useSlicePaging"));
});

interface InitOptions {
  count?: number | null;
  limit?: number;
  page?: number;
}
const serverInit = ({ count = 25, limit = 10, page = 2 }: InitOptions = {}): ServerInit<"pagingTestItem", Item> => ({
  ...slice,
  refName: "pagingTestItem",
  pagingTestItemObjList: rows,
  pagingTestItemObjInsight: count === null ? null : { count },
  pageOfPagingTestItem: page,
  lastPageOfPagingTestItem: count && limit ? Math.ceil(count / limit) : 1,
  limitOfPagingTestItem: limit,
  hasMoreOfPagingTestItem: false,
  queryArgsOfPagingTestItem: [],
  sortOfPagingTestItem: "latest",
  pagingTestItemInitAt: new Date(),
});

type Paging = Pick<ReturnType<typeof useSlicePaging>, "page" | "lastPage" | "total" | "limit" | "paged">;
const seen: Record<string, Paging> = {};
const Probe = ({ name, source }: { name: string; source: Parameters<typeof useSlicePaging>[0] }) => {
  const { page, lastPage, total, limit, paged } = useSlicePaging(source);
  seen[name] = { page, lastPage, total, limit, paged };
  return null;
};

const pagersOf = (container: HTMLElement) =>
  [...container.querySelectorAll('[aria-label="base.nextPage"]')].map((next) => {
    const pages = [...(next.parentElement?.querySelectorAll("button:not([aria-label])") ?? [])];
    return {
      pages: pages.map((button) => button.textContent),
      current: pages.find((button) => button.getAttribute("aria-current") === "page")?.textContent,
    };
  });

const mountAll = (init: ServerInit<"pagingTestItem", Item>) =>
  mountSuspense(
    <>
      <Units init={init} renderItem={(item: Item) => <i>{item.title}</i>} />
      <LoadPagination init={init} />
      <DataPagination slice={slice} />
      <Probe name="init" source={init} />
      <Probe name="slice" source={slice} />
    </>,
  );

describe("useSlicePaging", () => {
  test("the three pagers of one slice draw the same pages and the same current page", async () => {
    makeStore();
    const { container, unmount } = await mountAll(serverInit());
    await waitFor(() => pagersOf(container).length === 3);

    const pager = { pages: ["1", "2", "3"], current: "2" };
    expect(pagersOf(container)).toEqual([pager, pager, pager]);
    expect(seen.init).toEqual({ page: 2, lastPage: 3, total: 25, limit: 10, paged: true });
    expect(seen.slice).toEqual(seen.init);

    await act(async () => {
      await storeDo.setPageOfPagingTestItem(3);
    });
    const turned = { pages: ["1", "2", "3"], current: "3" };
    expect(pagersOf(container)).toEqual([turned, turned, turned]);
    expect(seen.slice).toEqual(seen.init);
    expect(seen.init.page).toBe(3);
    unmount();
  });

  test("a pager that no Load.Units stands beside draws the page the store is on", async () => {
    makeStore();
    const init = serverInit();
    const first = await mountAll(init);
    await waitFor(() => seen.slice.page === 2);
    first.unmount();
    globalThis.__AKAN_SLICE_CLAIMS__?.holders.clear();
    await act(async () => {
      await storeDo.setPageOfPagingTestItem(3);
    });
    const { container, unmount } = await mountSuspense(<LoadPagination init={init} />);
    expect(pagersOf(container)).toEqual([{ pages: ["1", "2", "3"], current: "3" }]);
    unmount();
  });

  test("a list that fits one page draws no pager in any of the three", async () => {
    makeStore();
    const { container, unmount } = await mountAll(serverInit({ count: 2, page: 1 }));
    await waitFor(() => seen.slice.total === 2);
    expect(pagersOf(container)).toEqual([]);
    expect(seen.init).toEqual({ page: 1, lastPage: 1, total: 2, limit: 10, paged: false });
    expect(seen.slice).toEqual(seen.init);
    unmount();
  });

  test("an init without the insight counts the rows in hand, and limit 0 is one page", async () => {
    makeStore();
    const noInsight = await mountAll(serverInit({ count: null, page: 1 }));
    await waitFor(() => seen.slice.total === 2);
    expect(seen.init).toEqual({ page: 1, lastPage: 1, total: 2, limit: 10, paged: false });
    expect(seen.slice).toEqual(seen.init);
    noInsight.unmount();

    makeStore();
    const everyRow = await mountAll(serverInit({ count: 25, limit: 0, page: 1 }));
    await waitFor(() => seen.slice.total === 25);
    expect(pagersOf(everyRow.container)).toEqual([]);
    expect(seen.init).toEqual({ page: 1, lastPage: 1, total: 25, limit: 0, paged: false });
    expect(seen.slice).toEqual(seen.init);
    everyRow.unmount();
  });
});
