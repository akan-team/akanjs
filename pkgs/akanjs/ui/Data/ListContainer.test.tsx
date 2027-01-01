import "../../test/registerDom";
import { beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { DataList } from "akanjs/base";
import { Err } from "akanjs/common";
import { act, useState } from "react";
import {
  allByRole,
  byRole,
  itemFixtureOf,
  l,
  mountSuspense,
  nameOf,
  rootSliceArgs,
  setTestEnv,
  waitFor,
} from "../testHelpers.fixture";

let ListContainer: typeof import("./ListContainer").default;
let TableList: typeof import("./TableList").default;
let CardList: typeof import("./CardList").default;
let makeStore: (state?: Record<string, unknown>) => void;
let calls: Record<string, ReturnType<typeof mock>>;
let st: typeof import("akanjs/store").st;

const slice = { refName: "listContainerTestItem", sliceName: "listContainerTestItem", argLength: 2 };

beforeAll(async () => {
  setTestEnv("listcontainertest");
  const { Full, Insight, storeMaker } = await itemFixtureOf("listContainerTestItem");
  const { registerClientRuntime } = await import("akanjs/client");
  calls = {
    listContainerTestItemList: mock(async () => []),
    listContainerTestItemInsight: mock(async () => new Insight({ count: 3 })),
    listContainerTestItem: mock(async (id: string) => new Full({ id, title: "Ada" })),
  };
  registerClientRuntime({
    usePage: () => ({ path: "/", lang: "en", l }),
    fetch: {
      sortKeyMap: new Map([[slice.refName, ["latest", "oldest"]]]),
      filterQueryMap: new Map([[slice.refName, { any: [], byTitle: [] }]]),
    },
  } as never);
  makeStore = storeMaker({ root: "listContainerTestRoot", calls, sliceArgs: rootSliceArgs });
  ({ st } = await import("akanjs/store"));
  ({ default: ListContainer } = await import("./ListContainer"));
  ({ default: TableList } = await import("./TableList"));
  ({ default: CardList } = await import("./CardList"));
});

beforeEach(() => {
  makeStore();
  // A rebuilt store keeps the slice it loaded, and an init over the same query reloads nothing unless it sleeps.
  st.set({ listContainerTestItemOperation: "sleep" } as never);
});

describe("Data.ListContainer", () => {
  test("loads the listing on mount and draws its toolbar, own tools and exports included", async () => {
    const tools = [{ key: "mine", render: () => <span>own tool</span> }];
    const { container, unmount } = await mountSuspense(<ListContainer slice={slice} title="Items" tools={tools} />);

    expect(calls.listContainerTestItemInsight).toHaveBeenCalledTimes(1);
    expect(container.querySelector("h2")?.textContent).toBe("Items");
    expect(container.querySelector("h2 + span")?.textContent).toBe("3");
    const menu = document.body.textContent;
    expect(menu).toContain("own tool");
    expect(menu).toContain("base.exportCsv");
    expect(menu).toContain("base.exportJson");
    unmount();
  });

  test("switches between cards and the table through the toolbar's view toggle", async () => {
    const { container, unmount } = await mountSuspense(<ListContainer slice={slice} />);
    expect(container.querySelector("table")).toBeNull();

    const [, tableToggle] = container.querySelectorAll("button[aria-pressed]");
    await act(async () => {
      tableToggle?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(tableToggle?.getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelector("table")).not.toBeNull();
    unmount();
  });

  test("keeps its cards and table rows on screen while they are read again", async () => {
    const row = { id: "aaaaaaaaaaaaaaaaaaaaaaaa", title: "Ada" };
    calls.listContainerTestItemList?.mockImplementation(async () => [row]);
    const { container, unmount } = await mountSuspense(
      <ListContainer slice={slice} columns={["title"]} renderItem={() => <i>card</i>} />,
    );
    await waitFor(() => container.querySelector("i") !== null);
    const [, tableToggle] = container.querySelectorAll("button[aria-pressed]");
    const setLoading = async (isRefreshing: boolean) =>
      await act(async () => {
        st.set({ listContainerTestItemListLoading: true, isRefreshingOfListContainerTestItem: isRefreshing } as never);
      });

    await setLoading(true);
    expect(container.querySelector("i")?.textContent).toBe("card");
    await setLoading(false);
    expect(container.querySelector("i")).toBeNull();

    await act(async () => {
      tableToggle?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    const drawnWhileOthersLoad = container.innerHTML;
    await setLoading(true);
    expect(container.querySelector("tbody")?.textContent).toContain("Ada");
    expect(container.innerHTML).not.toBe(drawnWhileOthersLoad);
    calls.listContainerTestItemList?.mockImplementation(async () => []);
    unmount();
  });

  test("its open menu, and the focus on its sort, stay through a read of the list", async () => {
    const { container, unmount } = await mountSuspense(<ListContainer slice={slice} />);
    const more = byRole("button", "base.more", container);
    act(() => more.click());
    const exportItem = byRole("button", "base.exportCsv");
    const setLoading = async (isLoading: boolean) =>
      await act(async () => {
        st.set({
          listContainerTestItemListLoading: isLoading,
          isRefreshingOfListContainerTestItem: isLoading,
        } as never);
      });
    await setLoading(true);
    expect([more.isConnected, more.getAttribute("aria-expanded"), exportItem.isConnected]).toEqual([
      true,
      "true",
      true,
    ]);
    await setLoading(false);

    const sort = byRole("combobox", "base.sortBy", container);
    sort.focus();
    await act(async () => {
      await (st.do as unknown as { [key: string]: (sort: string) => Promise<void> }).setSortOfListContainerTestItem(
        "oldest",
      );
    });
    expect(document.activeElement).toBe(sort);
    unmount();
  });

  test("a first load that failed says so and is tried again, and is no list without rows", async () => {
    const row = { id: "aaaaaaaaaaaaaaaaaaaaaaaa", title: "Ada" };
    calls.listContainerTestItemList?.mockImplementationOnce(async () => {
      throw new Err("base.error.serverUnreachable");
    });
    const { container, unmount } = await mountSuspense(
      <ListContainer slice={slice} columns={["title"]} renderItem={() => <i>card</i>} />,
    );
    await waitFor(() => container.querySelector('[role="alert"]') !== null);
    expect(container.textContent).not.toContain("base.noData");

    calls.listContainerTestItemList?.mockImplementation(async () => [row]);
    await act(async () => container.querySelector<HTMLElement>('[role="alert"] button')?.click());
    await waitFor(() => container.querySelector("i") !== null);
    expect(container.querySelector('[role="alert"]')).toBeNull();
    calls.listContainerTestItemList?.mockImplementation(async () => []);
    unmount();
  });

  test("trying again asks for the filter on screen, and not for the one the list opened with", async () => {
    makeStore({ summary: { total: 5 }, summaryLoading: false });
    st.set({ listContainerTestItemOperation: "sleep" } as never);
    const list = calls.listContainerTestItemList;
    list?.mockImplementation(async () => {
      throw new Err("base.error.serverUnreachable");
    });
    const { container, unmount } = await mountSuspense(
      <ListContainer
        slice={slice}
        renderDashboard={({ onSelect }) => (
          <button type="button" onClick={() => onSelect({ queryKey: "byTitle", args: ["Ada"] })}>
            pick
          </button>
        )}
      />,
    );
    const retry = () => container.querySelector<HTMLElement>('[role="alert"] button');
    await waitFor(() => retry() !== null);
    await act(async () => retry()?.click());
    await waitFor(() => retry() !== null);
    expect(list?.mock.lastCall?.slice(0, 2)).toEqual([undefined, undefined]);

    list?.mockClear();
    await act(async () => byRole("button", "pick", container).click());
    await waitFor(() => list?.mock.calls.length === 1);
    list?.mockImplementation(async () => []);
    await waitFor(() => retry() !== null);
    await act(async () => retry()?.click());
    await waitFor(() => list?.mock.calls.length === 2);
    expect(list?.mock.lastCall?.slice(0, 2)).toEqual(["byTitle", ["Ada"]]);
    unmount();
  });

  test("cards or a table on their own say that their first load failed, and are tried again", async () => {
    const row = { id: "aaaaaaaaaaaaaaaaaaaaaaaa", title: "Ada" };
    const list = calls.listContainerTestItemList;
    for (const [view, asked] of [
      [
        <CardList key="cards" slice={slice} columns={["title"]} init={{ limit: 5 }} renderItem={() => <i>Ada</i>} />,
        undefined,
      ],
      [<TableList key="table" slice={slice} columns={["title"]} init={{ limit: 5 }} queryArgs={["any", []]} />, "any"],
    ] as const) {
      makeStore();
      st.set({ listContainerTestItemOperation: "sleep", listContainerTestItemList: new DataList() } as never);
      list?.mockClear();
      list?.mockImplementation(async () => {
        throw new Err("base.error.serverUnreachable");
      });
      const { container, unmount } = await mountSuspense(view);
      const retry = () => container.querySelector<HTMLElement>('[role="alert"] button');
      await waitFor(() => retry() !== null);
      expect(container.textContent).not.toContain("base.noData");

      list?.mockImplementation(async () => [row]);
      await act(async () => retry()?.click());
      await waitFor(() => container.textContent?.includes("Ada") ?? false);
      expect(container.querySelector('[role="alert"]')).toBeNull();
      expect(list?.mock.calls.map(([queryKey, , , limit]) => [queryKey, limit])).toEqual([
        [asked, 5],
        [asked, 5],
      ]);
      unmount();
    }
    list?.mockImplementation(async () => []);
  });

  test("a row that opens on a click is not opened by its own actions, nor by their confirmation", async () => {
    const row = { id: "aaaaaaaaaaaaaaaaaaaaaaaa", title: "Ada" };
    await act(async () => st.set({ listContainerTestItemList: new DataList([row]) } as never));
    const onItemClick = mock(() => undefined);
    const { container, unmount } = await mountSuspense(
      <TableList slice={slice} columns={["title"]} actions={["edit", "remove"]} onItemClick={onItemClick} />,
    );
    act(() => byRole("button", "base.edit", container).click());
    act(() => byRole("button", "base.remove", container).click());
    act(() => byRole("button", "base.cancel").click());
    expect(onItemClick).not.toHaveBeenCalled();
    act(() => container.querySelector<HTMLElement>("tbody td")?.click());
    expect(onItemClick).toHaveBeenCalledTimes(1);
    unmount();
  });

  test("the table's rows are no Tab stops of their own, and its actions follow the page's state as the cards' do", async () => {
    const row = { id: "aaaaaaaaaaaaaaaaaaaaaaaa", title: "Ada" };
    calls.listContainerTestItemList?.mockImplementation(async () => [row]);
    let setMode: (mode: string) => void = () => undefined;
    const Page = () => {
      const [mode, change] = useState("first");
      setMode = change;
      return (
        <ListContainer
          slice={slice}
          type="list"
          columns={["title"]}
          actions={() => ["edit", "view", "remove", <b key="mode">{mode}</b>]}
        />
      );
    };
    const { container, unmount } = await mountSuspense(<Page />);
    await waitFor(() => container.querySelector("tbody b") !== null);
    const tableRow = container.querySelector<HTMLElement>("tbody tr");
    expect([tableRow?.hasAttribute("tabindex"), tableRow?.className.includes("cursor-pointer")]).toEqual([
      false,
      false,
    ]);
    expect(allByRole("button", tableRow ?? undefined).map(nameOf)).toEqual(["base.edit", "base.view", "base.remove"]);
    expect(container.querySelector("tbody b")?.textContent).toBe("first");
    await act(async () => setMode("second"));
    expect(container.querySelector("tbody b")?.textContent).toBe("second");
    calls.listContainerTestItemList?.mockImplementation(async () => []);
    unmount();
  });

  test("hands the dashboard the app's summary and the listing's filter, and applies the filter it picks", async () => {
    makeStore({ summary: { total: 5 }, summaryLoading: false });
    const renderDashboard = mock((_: { onSelect: (setting: { queryKey: string }) => void; queryKey: string }) => (
      <p>dashboard</p>
    ));
    const { container, unmount } = await mountSuspense(
      <ListContainer slice={slice} renderDashboard={renderDashboard} />,
    );

    expect(container.textContent).toContain("dashboard");
    expect(renderDashboard).toHaveBeenLastCalledWith(
      expect.objectContaining({ summary: { total: 5 }, hidePresents: true, queryKey: "any" }),
    );

    calls.listContainerTestItemList?.mockClear();
    await act(async () => {
      renderDashboard.mock.lastCall?.[0].onSelect({ queryKey: "byTitle" });
      await new Promise((resolve) => setTimeout(resolve, 200));
    });

    expect(renderDashboard.mock.lastCall?.[0].queryKey).toBe("byTitle");
    expect(calls.listContainerTestItemList?.mock.lastCall?.[0]).toBe("byTitle");
    unmount();
  });

  test("the actions of an opened record have the whole line, and a second where large text leaves no room", async () => {
    const { default: ViewActions } = await import("./ViewActions");
    const actions = <ViewActions model={{ id: "a" }} slice={slice} actions={["edit"]} onEdit={() => undefined} />;
    const { container, unmount } = await mountSuspense(actions);
    const { classList } = byRole("button", "base.edit", container).parentElement as HTMLElement;
    expect(["flex-wrap", "w-full"].filter((name) => classList.contains(name))).toEqual(["flex-wrap", "w-full"]);
    unmount();
  });

  test("one editor serves a record the list does not hold and then a new form", async () => {
    const renderTemplate = ({ listContainerTestItemId }: { listContainerTestItemId?: string }) => (
      <i data-template={listContainerTestItemId ?? "new"} />
    );
    const storeDo = st.do as unknown as { [key: string]: (...args: unknown[]) => Promise<void> };
    const templates = () =>
      [...document.querySelectorAll("[data-template]")].map((el) => el.getAttribute("data-template"));
    const { unmount } = await mountSuspense(<ListContainer slice={slice} renderTemplate={renderTemplate} />);
    expect(templates()).toEqual([]);

    const unlisted = "aaaaaaaaaaaaaaaaaaaaaaaa";
    await act(async () => {
      await storeDo.editListContainerTestItem(unlisted);
    });
    await waitFor(() => templates().length > 0);
    expect(templates()).toEqual([unlisted]);
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);

    await act(async () => {
      await storeDo.resetListContainerTestItem();
    });
    await waitFor(() => templates().length === 0);
    await act(async () => {
      await storeDo.newListContainerTestItem();
    });
    await waitFor(() => templates().length > 0);
    expect(templates()).toEqual(["new"]);
    unmount();
  });
});
