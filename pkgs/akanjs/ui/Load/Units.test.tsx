import "../../test/registerDom";
import { beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { DataList } from "akanjs/base";
import type { PageActivity } from "akanjs/client";
import type { ServerInit, ServerView } from "akanjs/fetch";
import { act, Activity, type ReactNode, Suspense, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { AgenticSurface, AgentProvider } from "use-agentic";
import { LiveReads } from "../../fetch/client/liveReads";
import { itemFixtureOf, l, setTestEnv, waitFor } from "../testHelpers.fixture";

let Units: typeof import("./Units").default;
let View: typeof import("./View").default;
let ItemFull: Awaited<ReturnType<typeof itemFixtureOf<"loadTestItem">>>["Full"];
let makeStore: (state?: Record<string, unknown>) => void;
let makeProjectStore: (state?: Record<string, unknown>) => void;
let makeLiveStore: (state?: Record<string, unknown>) => void;
let makeLiveProjectStore: (state?: Record<string, unknown>) => void;
let calls: Record<string, ReturnType<typeof mock>>;
let projectCalls: Record<string, ReturnType<typeof mock>>;
let pathContext: typeof import("akanjs/client").pathContext;
let pageActivityContext: typeof import("akanjs/client").pageActivityContext;
let sliceState: {
  get: () => Record<string, unknown>;
  set: (state: Record<string, unknown>) => void;
  do: Record<string, (...args: unknown[]) => Promise<void>>;
};

const projectRows = {
  p1: { id: "aaaaaaaaaaaaaaaaaaaaaaaa", title: "One" },
  p2: { id: "bbbbbbbbbbbbbbbbbbbbbbbb", title: "Two" },
  p3: { id: "cccccccccccccccccccccccc", title: "Three" },
} as const;
type Project = keyof typeof projectRows;

beforeAll(async () => {
  setTestEnv("loadtest");
  const { Light, Full, Insight, storeMaker } = await itemFixtureOf("loadTestItem");
  ItemFull = Full;
  const client = await import("akanjs/client");
  const { st } = await import("akanjs/store");
  ({ pathContext, pageActivityContext } = client);
  sliceState = st as unknown as typeof sliceState;
  calls = {
    loadTestItemList: mock(async () => [new Light({ id: "aaaaaaaaaaaaaaaaaaaaaaaa", title: "Ada" })]),
    loadTestItemInsight: mock(async () => new Insight({ count: 1 })),
    loadTestItem: mock(async (id: string) => new Full({ id, title: "Fresh" })),
  };
  projectCalls = {
    loadTestItemList: mock(async (projectId: Project) => [new Light(projectRows[projectId])]),
    loadTestItemInsight: mock(async () => new Insight({ count: 1 })),
  };
  client.registerClientRuntime({
    usePage: () => ({ path: "/", lang: "en", l }),
    fetch: { sortKeyMap: new Map([["loadTestItem", ["latest"]]]), filterQueryMap: new Map([["loadTestItem", {}]]) },
  } as never);
  makeStore = storeMaker({ root: "loadRoot", calls });
  calls.subscribeLoadTestItemLive = mock(() => () => undefined);
  makeLiveStore = storeMaker({ root: "loadLiveRoot", calls, live: { sort: ["latest"] } });
  const sliceArgs = [{ type: "param", name: "projectId", refName: "String" }];
  makeProjectStore = storeMaker({ root: "loadProjectRoot", calls: projectCalls, sliceArgs });
  projectCalls.subscribeLoadTestItemLive = mock(() => () => undefined);
  const live = { sort: ["latest"] };
  makeLiveProjectStore = storeMaker({ root: "loadLiveProjectRoot", calls: projectCalls, sliceArgs, live });
  ({ default: Units } = await import("./Units"));
  ({ default: View } = await import("./View"));
});

interface Item {
  id: string;
  title: string;
}

interface InitOptions {
  insight?: boolean;
  args?: unknown[];
  id?: string;
  title?: string;
  initAt?: Date;
  page?: number;
  limit?: number;
  sort?: string;
}

const serverInit = ({
  insight = true,
  args = [],
  id = "aaaaaaaaaaaaaaaaaaaaaaaa",
  title = "Ada",
  initAt = new Date(),
  page = 1,
  limit = 0,
  sort = "latest",
}: InitOptions = {}): ServerInit<"loadTestItem", Item> => ({
  refName: "loadTestItem",
  sliceName: "loadTestItem",
  argLength: args.length,
  loadTestItemObjList: [{ id, title }],
  loadTestItemObjInsight: insight ? { count: 1 } : null,
  pageOfLoadTestItem: page,
  lastPageOfLoadTestItem: page,
  limitOfLoadTestItem: limit,
  hasMoreOfLoadTestItem: false,
  queryArgsOfLoadTestItem: args,
  sortOfLoadTestItem: sort,
  loadTestItemInitAt: initAt,
});

interface ViewOptions {
  id?: string;
  title?: string;
  viewAt?: Date;
}

const serverView = ({
  id = "aaaaaaaaaaaaaaaaaaaaaaaa",
  title = "Ada",
  viewAt = new Date(),
}: ViewOptions = {}): ServerView<"loadTestItem", Item> => ({
  refName: "loadTestItem",
  loadTestItemObj: { id, title },
  loadTestItemViewAt: viewAt,
});

const wrap = (node: ReactNode, surface: AgenticSurface) => (
  <AgentProvider surface={surface}>
    <Suspense>{node}</Suspense>
  </AgentProvider>
);

const handleOf = (container: HTMLElement, root: ReturnType<typeof createRoot>, surface: AgenticSurface) => ({
  container,
  flush: async () => {
    await act(async () => {});
  },
  /** Same root, same surface, same element position — so React updates the mounted instance instead of remounting it. */
  rerender: async (node: ReactNode) => {
    await act(async () => {
      root.render(wrap(node, surface));
    });
  },
  unmount: async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  },
});

/** Synchronous, so a fallback that appeared and was replaced within one flush would still fail the assertion. */
const mount = (node: ReactNode) => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const surface = new AgenticSurface();
  act(() => root.render(wrap(node, surface)));
  return handleOf(container, root, surface);
};

/** A suspending first render has to settle inside an awaited `act`, or React warns and commits nothing. */
const mountAsync = async (node: ReactNode) => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const surface = new AgenticSurface();
  await act(async () => {
    root.render(wrap(node, surface));
  });
  return handleOf(container, root, surface);
};

describe("Load.Units", () => {
  test("renders an awaited init in the first commit, with no fallback", async () => {
    makeStore();
    const { container, unmount } = mount(
      <Units<"loadTestItem", Item> init={serverInit()} renderItem={(item: Item) => <span>{item.title}</span>} />,
    );
    expect(container.textContent).toContain("Ada");
    await unmount();
  });

  test("keeps the order the server sent in Firefox too, whose sort swaps two rows a comparator calls greater", async () => {
    makeStore();
    const sort = Array.prototype.sort;
    Array.prototype.sort = function <T>(this: T[], compare?: (a: T, b: T) => number) {
      if (!compare) return sort.call(this) as T[];
      for (let end = 1; end < this.length; end += 1)
        for (let at = end; at > 0 && compare(this[at - 1] as T, this[at] as T) > 0; at -= 1)
          [this[at - 1], this[at]] = [this[at] as T, this[at - 1] as T];
      return this;
    };
    try {
      const rows = ["Ada", "Ben", "Cyd"].map((title, idx) => ({ id: `${idx}`.repeat(24), title }));
      const { container, unmount } = mount(
        <Units<"loadTestItem", Item>
          init={{ ...serverInit(), loadTestItemObjList: rows }}
          renderItem={(item: Item) => <span key={item.id}>{item.title}</span>}
        />,
      );
      expect(container.textContent).toBe("AdaBenCyd");
      await unmount();
    } finally {
      Array.prototype.sort = sort;
    }
  });

  test("renders the fallback for an unawaited init, then the items", async () => {
    makeStore();
    let release!: (value: ReturnType<typeof serverInit>) => void;
    const held = new Promise<ReturnType<typeof serverInit>>((resolve) => {
      release = resolve;
    });
    const { container, flush, unmount } = await mountAsync(
      <Units<"loadTestItem", Item>
        init={held}
        loading={<span>loading-units</span>}
        renderItem={(item: Item) => <span>{item.title}</span>}
      />,
    );
    expect(container.textContent).toBe("loading-units");

    release(serverInit());
    await flush();
    expect(container.textContent).toContain("Ada");
    await unmount();
  });

  test("renders an init whose caller opted out of the insight", async () => {
    makeStore();
    const { container, unmount } = mount(
      <Units init={serverInit({ insight: false })} renderItem={(item: Item) => <span>{item.title}</span>} />,
    );
    expect(container.textContent).toContain("Ada");
    await unmount();
  });

  test("refetches without the insight an init opted out of", async () => {
    makeStore();
    const { flush, unmount } = mount(
      <Units<"loadTestItem", Item>
        init={serverInit({ insight: false, initAt: new Date(Date.now() - 1000) })}
        staleTime={0}
        renderItem={(item: Item) => <span>{item.title}</span>}
      />,
    );
    await flush();
    expect(calls.loadTestItemList).toHaveBeenCalled();
    expect(calls.loadTestItemInsight).not.toHaveBeenCalled();
    await unmount();
  });

  test("rehydrates when a route change hands the mounted instance an init with different query args", async () => {
    makeStore();
    const renderItem = (item: Item) => <span>{item.title}</span>;
    const { container, rerender, unmount } = mount(
      <Units<"loadTestItem", Item> init={serverInit({ args: ["a"] })} renderItem={renderItem} />,
    );
    expect(container.textContent).toContain("Ada");

    await rerender(
      <Units<"loadTestItem", Item>
        init={serverInit({ args: ["b"], id: "bbbbbbbbbbbbbbbbbbbbbbbb", title: "Grace" })}
        renderItem={renderItem}
      />,
    );
    expect(container.textContent).toContain("Grace");
    expect(container.textContent).not.toContain("Ada");
    await unmount();
  });

  test("keeps client-side slice state when the same query args arrive again", async () => {
    makeStore();
    const renderItem = (item: Item) => <span>{item.title}</span>;
    const { container, rerender, unmount } = mount(
      <Units<"loadTestItem", Item> init={serverInit({ args: ["a"] })} renderItem={renderItem} />,
    );
    await act(async () => {
      sliceState.set({ pageOfLoadTestItem: 3 });
    });

    await rerender(<Units<"loadTestItem", Item> init={serverInit({ args: ["a"] })} renderItem={renderItem} />);
    expect(sliceState.get().pageOfLoadTestItem).toBe(3);
    expect(container.textContent).toContain("Ada");
    await unmount();
  });

  test.each([
    ["page", { page: 2 }, "pageOfLoadTestItem", 1, 2],
    ["limit", { limit: 50 }, "limitOfLoadTestItem", 0, 50],
    ["sort", { sort: "oldest" }, "sortOfLoadTestItem", "latest", "oldest"],
  ])(
    "follows a route that hands another %s of the same query, there and back",
    async (_, view, name, before, after) => {
      makeStore();
      const renderItem = (item: Item) => <span>{item.title}</span>;
      const first = serverInit({ args: ["a"], initAt: new Date(Date.now() - 1000) });
      const { container, rerender, unmount } = mount(
        <Units<"loadTestItem", Item> init={first} renderItem={renderItem} />,
      );
      const other = serverInit({ args: ["a"], id: "bbbbbbbbbbbbbbbbbbbbbbbb", title: "Grace", ...view });
      await rerender(<Units<"loadTestItem", Item> init={other} renderItem={renderItem} />);
      expect(container.textContent).toBe("Grace");
      expect(sliceState.get()[name]).toBe(after);

      await rerender(<Units<"loadTestItem", Item> init={first} renderItem={renderItem} />);
      expect(container.textContent).toBe("Ada");
      expect(sliceState.get()[name]).toBe(before);
      await unmount();
    },
  );

  test("lets the chosen rows go that a route's other query does not show, and keeps them over another page", async () => {
    makeStore();
    const renderItem = (item: Item) => <span>{item.title}</span>;
    const chosen = () => [...(sliceState.get().loadTestItemSelection as DataList<Item>)].map(({ title }) => title);
    const { rerender, unmount } = mount(
      <Units<"loadTestItem", Item> init={serverInit({ args: ["a"] })} renderItem={renderItem} />,
    );
    await act(async () => {
      await sliceState.do.selectLoadTestItem([...(sliceState.get().loadTestItemList as DataList<Item>)]);
    });
    await rerender(<Units<"loadTestItem", Item> init={serverInit({ args: ["a"], page: 2 })} renderItem={renderItem} />);
    expect(chosen()).toEqual(["Ada"]);

    await rerender(<Units<"loadTestItem", Item> init={serverInit({ args: ["b"] })} renderItem={renderItem} />);
    expect(chosen()).toEqual(["Ada"]);

    const other = serverInit({ args: ["c"], id: "bbbbbbbbbbbbbbbbbbbbbbbb", title: "Grace" });
    await rerender(<Units<"loadTestItem", Item> init={other} renderItem={renderItem} />);
    expect(chosen()).toEqual([]);
    await unmount();
  });

  test("draws the reload overlay only when loading is omitted, never for null", async () => {
    makeStore();
    const renderItem = (item: Item) => <span>{item.title}</span>;
    const silent = mount(<Units<"loadTestItem", Item> init={serverInit()} loading={null} renderItem={renderItem} />);
    await act(async () => {
      sliceState.set({ loadTestItemListLoading: true });
    });
    expect(silent.container.querySelector(".backdrop-blur-sm")).toBeNull();
    await silent.unmount();

    makeStore();
    const fallback = mount(<Units<"loadTestItem", Item> init={serverInit()} renderItem={renderItem} />);
    await act(async () => {
      sliceState.set({ loadTestItemListLoading: true });
    });
    expect(fallback.container.querySelector(".backdrop-blur-sm")).not.toBeNull();
    await fallback.unmount();
  });

  test("hands renderList the same list while the store list, filter and sort are unchanged", async () => {
    makeStore();
    const lists: DataList<Item>[] = [];
    const renderList = (list: DataList<Item>) => {
      lists.push(list);
      return <span>{list.length}</span>;
    };
    const filter = () => true;
    const sort = () => 0;
    const init = serverInit();
    const { rerender, flush, unmount } = mount(
      <Units<"loadTestItem", Item> init={init} className="a" filter={filter} sort={sort} renderList={renderList} />,
    );
    await flush();
    const settled = lists.at(-1);
    expect(settled).toBeDefined();

    await rerender(
      <Units<"loadTestItem", Item> init={init} className="b" filter={filter} sort={sort} renderList={renderList} />,
    );
    expect(lists.at(-1)).toBe(settled);

    await rerender(<Units<"loadTestItem", Item> init={init} className="c" renderList={renderList} />);
    const withDefaults = lists.at(-1);
    await rerender(<Units<"loadTestItem", Item> init={init} className="d" renderList={renderList} />);
    expect(lists.at(-1)).toBe(withDefaults);

    await act(async () => {
      sliceState.set({ loadTestItemList: new DataList(sliceState.get().loadTestItemList as DataList<Item>) });
    });
    expect(lists.at(-1)).not.toBe(withDefaults);
    expect(lists.at(-1)?.length).toBe(1);
    await unmount();
  });

  test("draws nothing over its rows while they are read again, and still counts as loading for the agent", async () => {
    makeStore();
    const { container, unmount } = mount(
      <Units<"loadTestItem", Item>
        init={serverInit({ initAt: new Date(1) })}
        loading={<b>loading-units</b>}
        renderItem={(item) => <span>{item.title}</span>}
      />,
    );
    let answer = () => {};
    calls.loadTestItemList?.mockImplementationOnce(
      async () =>
        await new Promise((resolve) => (answer = () => resolve([{ id: "aaaaaaaaaaaaaaaaaaaaaaaa", title: "Eve" }]))),
    );
    let refreshed: Promise<void> | undefined;
    await act(async () => {
      refreshed = sliceState.do.refreshLoadTestItem?.();
    });
    expect(sliceState.get().loadTestItemListLoading).toBe(true);
    expect(container.textContent).toBe("Ada");
    expect(container.querySelector("[data-akan-loading]")).not.toBeNull();

    await act(async () => {
      answer();
      await refreshed;
    });
    expect(container.textContent).toBe("Eve");
    expect(container.querySelector("[data-akan-loading]")).toBeNull();
    await unmount();
  });

  test("keeps each row mounted when the slice re-renders", async () => {
    makeStore();
    const { container, unmount } = mount(
      <Units<"loadTestItem", Item> init={serverInit()} renderItem={(item: Item) => <span>{item.title}</span>} />,
    );
    const row = container.querySelector("span");
    expect(row?.textContent).toBe("Ada");

    await act(async () => {
      sliceState.set({ pageOfLoadTestItem: 2 });
    });
    expect(container.querySelector("span")).toBe(row);
    await unmount();
  });

  /** The RSC navigation cache replays the payload a route was first rendered with, mutation or no mutation. */
  test("refetches when it re-hydrates from a payload older than the last local write", async () => {
    makeStore();
    const renderItem = (item: Item) => <span>{item.title}</span>;
    const cachedInit = serverInit({ args: ["a"], initAt: new Date(Date.now() - 1000) });
    const { rerender, flush, unmount } = mount(
      <Units<"loadTestItem", Item> init={cachedInit} renderItem={renderItem} />,
    );
    expect(calls.loadTestItemList).not.toHaveBeenCalled();

    await act(async () => {
      sliceState.set({ loadTestItemStaleAt: new Date() });
    });
    await rerender(
      <Units<"loadTestItem", Item>
        init={serverInit({ args: ["b"], id: "bbbbbbbbbbbbbbbbbbbbbbbb", title: "Grace" })}
        renderItem={renderItem}
      />,
    );
    expect(calls.loadTestItemList).not.toHaveBeenCalled();

    await rerender(<Units<"loadTestItem", Item> init={cachedInit} renderItem={renderItem} />);
    await flush();
    expect(calls.loadTestItemList).toHaveBeenCalled();
    await unmount();
  });

  test("hands the rows it seeds the cursors its init was read with, but not from a replayed navigation", async () => {
    for (const replayed of [false, true]) {
      makeStore();
      sliceState.set({ loadTestItemStaleAt: new Date(0) });
      globalThis.__AKAN_RSC_IS_FROM_CACHE__ = () => replayed;
      const init = {
        ...serverInit({ initAt: new Date(Date.now() + Number(replayed)) }),
        liveReads: ["list-1", "insight-1"],
      };
      const { flush, unmount } = mount(
        <Units<"loadTestItem", Item> init={init} renderItem={(item: Item) => <span>{item.title}</span>} />,
      );
      const seeded = sliceState.get().loadTestItemInitList;
      globalThis.__AKAN_RSC_IS_FROM_CACHE__ = undefined;
      expect(LiveReads.of(seeded)).toEqual(replayed ? undefined : ["list-1", "insight-1"]);
      await flush();
      await unmount();
    }
  });

  test("refetches the rows it seeds from a replayed navigation, stamp or no stamp", async () => {
    makeStore();
    sliceState.set({ loadTestItemStaleAt: new Date(0) });
    const renderItem = (item: Item) => <span>{item.title}</span>;
    const firstVisit = serverInit({ args: ["a"], initAt: new Date(Date.now() - 1000) });
    const { rerender, flush, unmount } = mount(
      <Units<"loadTestItem", Item> init={firstVisit} renderItem={renderItem} />,
    );
    await rerender(
      <Units<"loadTestItem", Item>
        init={serverInit({ args: ["b"], id: "bbbbbbbbbbbbbbbbbbbbbbbb", title: "Grace" })}
        renderItem={renderItem}
      />,
    );
    expect(calls.loadTestItemList).not.toHaveBeenCalled();

    globalThis.__AKAN_RSC_IS_FROM_CACHE__ = () => true;
    try {
      await rerender(<Units<"loadTestItem", Item> init={firstVisit} renderItem={renderItem} />);
      await flush();
    } finally {
      globalThis.__AKAN_RSC_IS_FROM_CACHE__ = undefined;
    }
    expect(calls.loadTestItemList).toHaveBeenCalled();
    await unmount();
  });
});

const tooSlow = () => Object.assign(new Error("base.error.gatewayTimeout"), { error: "base.error.gatewayTimeout" });
const comesBack = async () => {
  await act(async () => {
    window.dispatchEvent(new Event("online"));
    await Bun.sleep(5);
  });
};

describe("Load.Units read again by itself, and given up", () => {
  test("a stale list is owed its read until the line is back, once, and only while it is on screen", async () => {
    makeStore();
    const list = calls.loadTestItemList;
    const stale = (
      <Units<"loadTestItem", Item>
        init={serverInit({ initAt: new Date(0) })}
        staleTime={0}
        renderItem={(item: Item) => <span>{item.title}</span>}
      />
    );
    list.mockClear();
    list.mockImplementationOnce(async () => {
      throw tooSlow();
    });
    const { container, unmount } = mount(stale);
    await waitFor(() => list.mock.calls.length === 1);
    await comesBack();
    await comesBack();
    expect(list).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain("Ada");
    expect(sliceState.get().messages).toEqual([]);

    await unmount();
    list.mockClear();
    list.mockImplementationOnce(async () => {
      throw tooSlow();
    });
    makeStore();
    const left = mount(stale);
    await waitFor(() => list.mock.calls.length === 1);
    await left.unmount();
    await comesBack();
    expect(list).toHaveBeenCalledTimes(1);
  });
});

describe("a live Load.Units shown again", () => {
  test.each([
    ["agrees with", 0],
    ["is a minute behind", 60_000],
    ["is a minute ahead of", -60_000],
  ])("reads its list once, on a device whose clock %s the server's", async (_, aheadMs) => {
    makeLiveStore();
    const init = serverInit({ initAt: new Date(Date.now() + aheadMs) });
    const page = (mode: "visible" | "hidden") => (
      <Activity mode={mode}>
        <Units<"loadTestItem", Item> init={init} renderItem={(item: Item) => <span>{item.title}</span>} />
      </Activity>
    );
    const { flush, rerender, unmount } = mount(page("visible"));
    await flush();
    calls.loadTestItemList.mockClear();
    await rerender(page("hidden"));
    expect(calls.loadTestItemList).not.toHaveBeenCalled();
    await rerender(page("visible"));
    await flush();
    expect(calls.loadTestItemList).toHaveBeenCalledTimes(1);
    await unmount();
  });
});

describe("Load.Units sharing a slice with another list", () => {
  let inits: Record<Project, ServerInit<"loadTestItem", Item>>;
  beforeEach(() => {
    makeProjectStore();
    inits = Object.fromEntries(
      Object.entries(projectRows).map(([project, row]) => [project, serverInit({ args: [project], ...row })]),
    ) as typeof inits;
  });
  const listOf = (project: Project) => (
    <Units<"loadTestItem", Item> init={inits[project]} renderItem={(item: Item) => <span>{item.title}</span>} />
  );
  const pageOf = (pageKey: string, activity: PageActivity, children: ReactNode) => (
    <Activity key={pageKey} mode={activity === "hidden" ? "hidden" : "visible"}>
      <pathContext.Provider value={{ pageKey } as never}>
        <pageActivityContext.Provider value={{ activity, focused: activity === "current" }}>
          <div id={pageKey}>{children}</div>
        </pageActivityContext.Provider>
      </pathContext.Provider>
    </Activity>
  );
  const stackOf = (pages: [pageKey: string, activity: PageActivity, project: Project | null][]) => (
    <>{pages.map(([pageKey, activity, project]) => pageOf(pageKey, activity, project ? listOf(project) : null))}</>
  );
  const textOf = (container: HTMLElement, id: string) => container.querySelector(`#${id}`)?.textContent;
  const listedProjects = () => projectCalls.loadTestItemList.mock.calls.map(([project]) => project);

  const failTakingBack = async () => {
    const page = mount(stackOf([["a", "current", "p1"]]));
    await page.rerender(
      stackOf([
        ["a", "hidden", "p1"],
        ["b", "current", "p2"],
      ]),
    );
    projectCalls.loadTestItemList.mockClear();
    projectCalls.loadTestItemList.mockImplementationOnce(async () => {
      throw tooSlow();
    });
    await page.rerender(stackOf([["a", "current", "p1"]]));
    await waitFor(() => listedProjects().length === 1);
    return page;
  };

  test("a page that could not take its list back is owed it until the line is back", async () => {
    const { container, unmount } = await failTakingBack();
    await comesBack();
    await waitFor(() => textOf(container, "a") === "One");
    expect(listedProjects()).toEqual(["p1", "p1"]);
    await comesBack();
    expect(listedProjects()).toHaveLength(2);
    await unmount();
  });

  test("a page the reader gave another view meanwhile is not owed the old one", async () => {
    const { container, unmount } = await failTakingBack();
    await act(async () => void (await sliceState.do.refreshLoadTestItem({ queryArgs: ["p3"] })));
    expect(textOf(container, "a")).toBe("Three");
    await comesBack();
    expect(listedProjects()).toEqual(["p1", "p3"]);
    expect(textOf(container, "a")).toBe("Three");
    await unmount();
  });

  test.each(["hidden", "prev"] as const)(
    "a page shown again from %s takes back the slice a page pushed over it replaced",
    async (under) => {
      const { container, rerender, unmount } = mount(stackOf([["a", "current", "p1"]]));
      expect(textOf(container, "a")).toBe("One");

      await rerender(
        stackOf([
          ["a", "current", "p1"],
          ["b", "pending", "p2"],
        ]),
      );
      await rerender(
        stackOf([
          ["a", under, "p1"],
          ["b", "current", "p2"],
        ]),
      );
      expect(textOf(container, "b")).toBe("Two");
      expect(listedProjects()).toEqual([]);

      await rerender(stackOf([["a", "current", "p1"]]));
      await waitFor(() => textOf(container, "a") === "One");
      expect(textOf(container, "a")).toBe("One");
      expect(listedProjects()).toEqual(["p1"]);
      expect(sliceState.get().queryArgsOfLoadTestItem).toEqual(["p1"]);
      await unmount();
    },
  );

  test("a page shown again takes a live slice back with one call, though its room was closed for another list", async () => {
    makeLiveProjectStore();
    const { container, rerender, flush, unmount } = mount(stackOf([["a", "current", "p1"]]));
    await rerender(
      stackOf([
        ["a", "hidden", "p1"],
        ["b", "current", "p2"],
      ]),
    );
    await rerender(
      stackOf([
        ["a", "hidden", "p1"],
        ["b", "hidden", "p2"],
        ["c", "current", null],
      ]),
    );
    expect(listedProjects()).toEqual([]);
    await rerender(stackOf([["a", "current", "p1"]]));
    await waitFor(() => textOf(container, "a") === "One");
    await flush();
    expect(listedProjects()).toEqual(["p1"]);
    await unmount();
  });

  test("a page shown again keeps the filter it showed, and makes no call while still in step", async () => {
    const { container, rerender, flush, unmount } = mount(stackOf([["a", "current", "p1"]]));
    await act(async () => {
      await sliceState.do.setQueryArgsOfLoadTestItem("p3");
    });
    expect(textOf(container, "a")).toBe("Three");

    await rerender(
      stackOf([
        ["a", "hidden", "p1"],
        ["c", "current", null],
      ]),
    );
    await rerender(stackOf([["a", "current", "p1"]]));
    await flush();
    expect(listedProjects()).toEqual(["p3"]);

    await rerender(
      stackOf([
        ["a", "hidden", "p1"],
        ["b", "current", "p2"],
      ]),
    );
    await rerender(stackOf([["a", "current", "p1"]]));
    await waitFor(() => textOf(container, "a") === "Three");
    expect(listedProjects()).toEqual(["p3", "p3"]);
    await unmount();
  });

  test("lists take the slice back with one call once the list that replaced them on their screen unmounts", async () => {
    const both = (showsSecond: boolean) => (
      <>
        <div id="first">{listOf("p1")}</div>
        <div id="twin">{listOf("p1")}</div>
        {showsSecond ? <div id="second">{listOf("p2")}</div> : null}
      </>
    );
    const { container, rerender, unmount } = mount(both(false));
    await rerender(both(true));
    expect(textOf(container, "second")).toBe("Two");

    await rerender(both(false));
    await waitFor(() => textOf(container, "first") === "One");
    expect(textOf(container, "twin")).toBe("One");
    expect(listedProjects()).toEqual(["p1"]);
    await unmount();
  });

  test("two lists of one slice on a page shown again leave it to the one that seeded it last", async () => {
    const page = (activity: PageActivity) =>
      pageOf(
        "a",
        activity,
        <>
          <div id="first">{listOf("p1")}</div>
          <div id="second">{listOf("p2")}</div>
        </>,
      );
    const { container, rerender, flush, unmount } = mount(page("current"));
    await rerender(page("hidden"));
    await rerender(page("current"));
    await flush();
    await flush();
    expect(listedProjects()).toEqual([]);
    expect(textOf(container, "first")).toBe("Two");
    await unmount();
  });
});

//? A tab left open over a release draws the next page with that release's chunks, which bring their own copy of the
//? module; a query string makes the loader read it again.
describe("Load.Units sharing a slice with a list of another release", () => {
  let NextSliceClaim: typeof import("./sliceClaim").SliceClaim;
  beforeAll(async () => {
    const nextRelease: string = "./sliceClaim?release=next";
    ({ SliceClaim: NextSliceClaim } = (await import(nextRelease)) as typeof import("./sliceClaim"));
  });
  beforeEach(() => {
    makeProjectStore();
  });

  const initOf = (project: Project) => serverInit({ args: [project], ...projectRows[project] });
  const OwnList = ({ project }: { project: Project }) => (
    <Units<"loadTestItem", Item> init={initOf(project)} renderItem={(item: Item) => <span>{item.title}</span>} />
  );
  const NextList = ({ project }: { project: Project }) => {
    const [claim] = useState(() => new NextSliceClaim(initOf(project), undefined));
    const [title, setTitle] = useState("");
    useEffect(() => {
      sliceState.set({ loadTestItemList: new DataList([projectRows[project]]), queryArgsOfLoadTestItem: [project] });
      claim.seeded({ queryArgs: [project] as unknown as object[], page: 1, limit: 0, sort: "latest", insight: true });
      claim.sync("current");
      const leave = claim.show();
      const poll = () => {
        const rows = sliceState.get().loadTestItemList as DataList<Item>;
        setTitle(rows.map((item) => item.title).join());
      };
      poll();
      const timer = setInterval(poll, 1);
      return () => {
        clearInterval(timer);
        leave();
      };
    }, []);
    return <span>{title}</span>;
  };
  const textOf = (container: HTMLElement, id: string) => container.querySelector(`#${id}`)?.textContent;
  const listedProjects = () => projectCalls.loadTestItemList.mock.calls.map(([project]) => project);
  const screenOf = (first: ReactNode, second: ReactNode) => (
    <>
      <div id="first">{first}</div>
      <div id="second">{second}</div>
    </>
  );

  test("the two copies of the module are two classes", async () => {
    expect(NextSliceClaim).not.toBe((await import("./sliceClaim")).SliceClaim);
  });

  test("a list takes the slice back once the next release's list, which replaced it, unmounts", async () => {
    const { container, rerender, unmount } = mount(screenOf(<OwnList project="p1" />, null));
    await rerender(screenOf(<OwnList project="p1" />, <NextList project="p2" />));
    expect(textOf(container, "first")).toBe("Two");

    await rerender(screenOf(<OwnList project="p1" />, null));
    await waitFor(() => textOf(container, "first") === "One");
    expect(textOf(container, "first")).toBe("One");
    expect(listedProjects()).toEqual(["p1"]);
    await unmount();
  });

  test("the next release's list takes the slice back once a list of the release before it unmounts", async () => {
    const { container, rerender, unmount } = mount(screenOf(<NextList project="p1" />, null));
    await rerender(screenOf(<NextList project="p1" />, <OwnList project="p2" />));
    await waitFor(() => textOf(container, "first") === "Two");

    await rerender(screenOf(<NextList project="p1" />, null));
    await waitFor(() => textOf(container, "first") === "One");
    expect(textOf(container, "first")).toBe("One");
    expect(listedProjects()).toEqual(["p1"]);
    await unmount();
  });

  test("an older release's registry, whose lists no other copy can read, stops nobody", async () => {
    const registry = globalThis.__AKAN_SLICE_CLAIMS__;
    if (!registry) throw new Error("no list has claimed a slice yet");
    registry.shown.set("loadTestItem", new Set([{}]));
    const { container, rerender, unmount } = mount(screenOf(<OwnList project="p1" />, null));
    await rerender(screenOf(<OwnList project="p1" />, <OwnList project="p2" />));
    await rerender(screenOf(<OwnList project="p1" />, null));
    await waitFor(() => textOf(container, "first") === "One");
    expect(listedProjects()).toEqual(["p1"]);
    expect(registry.shown.get("loadTestItem")?.size).toBe(2);
    registry.shown.clear();
    await unmount();
  });
});

describe("Load.View", () => {
  test("renders an awaited view in the first commit", async () => {
    makeStore();
    const { container, unmount } = mount(
      <View<"loadTestItem", Item> view={serverView()} renderView={(item: Item) => <span>{item.title}</span>} />,
    );
    expect(container.textContent).toContain("Ada");
    await unmount();
  });

  test("renders the fallback for an unawaited view, then the model", async () => {
    makeStore();
    let release!: (value: ReturnType<typeof serverView>) => void;
    const held = new Promise<ReturnType<typeof serverView>>((resolve) => {
      release = resolve;
    });
    const { container, flush, unmount } = await mountAsync(
      <View<"loadTestItem", Item>
        view={held}
        loading={<span>loading-view</span>}
        renderView={(item: Item) => <span>{item.title}</span>}
      />,
    );
    expect(container.textContent).toBe("loading-view");

    release(serverView());
    await flush();
    expect(container.textContent).toContain("Ada");
    await unmount();
  });

  test("refetches when it re-hydrates from a view payload older than the last local write", async () => {
    makeStore();
    const renderView = (item: Item) => <span>{item.title}</span>;
    const cachedView = serverView({ viewAt: new Date(Date.now() - 1000) });
    const { container, rerender, flush, unmount } = mount(
      <View<"loadTestItem", Item> view={cachedView} renderView={renderView} />,
    );
    expect(calls.loadTestItem).not.toHaveBeenCalled();

    await act(async () => {
      sliceState.set({ loadTestItemStaleAt: new Date() });
    });
    await rerender(
      <View<"loadTestItem", Item>
        view={serverView({ id: "bbbbbbbbbbbbbbbbbbbbbbbb", title: "Grace" })}
        renderView={renderView}
      />,
    );
    expect(calls.loadTestItem).not.toHaveBeenCalled();

    await rerender(<View<"loadTestItem", Item> view={cachedView} renderView={renderView} />);
    await flush();
    expect(calls.loadTestItem).toHaveBeenCalled();
    expect(container.textContent).toContain("Fresh");
    await unmount();
  });

  test("a refreshed page's newer record replaces the one on screen, an older one does not", async () => {
    makeStore();
    sliceState.set({ loadTestItem: null, loadTestItemViewAt: new Date(0), loadTestItemStaleAt: new Date(0) });
    calls.loadTestItem?.mockClear();
    const renderView = (item: Item) => <span>{item.title}</span>;
    const now = Date.now();
    const { container, rerender, unmount } = mount(
      <View<"loadTestItem", Item> view={serverView({ viewAt: new Date(now - 2000) })} renderView={renderView} />,
    );
    expect(container.textContent).toBe("Ada");
    await act(async () => {
      sliceState.set({ loadTestItemModal: "edit" });
    });

    await rerender(
      <View<"loadTestItem", Item>
        view={serverView({ title: "Ada L.", viewAt: new Date(now) })}
        renderView={renderView}
      />,
    );
    expect(container.textContent).toBe("Ada L.");
    expect(sliceState.get()).toMatchObject({ loadTestItem: { title: "Ada L." }, loadTestItemModal: "edit" });

    await rerender(
      <View<"loadTestItem", Item>
        view={serverView({ title: "Old Ada", viewAt: new Date(now - 1000) })}
        renderView={renderView}
      />,
    );
    expect(container.textContent).toBe("Ada L.");
    expect(calls.loadTestItem).not.toHaveBeenCalled();
    await unmount();
  });

  const [ada, grace] = ["aaaaaaaaaaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbbbbbbbbbb"];
  const renderTitle = (item: Item) => <span>{item.title}</span>;
  const holdEndpoint = async (endpoint: string, run: (land: (record: Item) => Promise<void>) => Promise<void>) => {
    const held = calls[endpoint];
    let answer: (record: Item) => void = () => undefined;
    calls[endpoint] = mock(
      () =>
        new Promise((resolve) => {
          answer = (record) => resolve(new ItemFull().set(record as never));
        }),
    );
    try {
      await run((record) =>
        act(async () => {
          answer(record);
          await new Promise((resolve) => setTimeout(resolve, 0));
        }),
      );
    } finally {
      if (held) calls[endpoint] = held;
      else Reflect.deleteProperty(calls, endpoint);
    }
  };
  const writesDuringHydration: [string, string, () => Promise<void>][] = [
    ["a create<Model>", "createLoadTestItem", () => sliceState.do.createLoadTestItem({ title: "written" })],
    ["an update<Model>", "updateLoadTestItem", () => sliceState.do.updateLoadTestItem(ada, { title: "written" })],
    ["a view<Model>", "loadTestItem", () => sliceState.do.viewLoadTestItem(ada)],
  ];
  for (const [action, endpoint, write] of writesDuringHydration)
    test(`${action} landing after it hydrated another record leaves that record and its view modal`, async () => {
      makeStore();
      const { container, rerender, unmount } = mount(
        <View<"loadTestItem", Item> view={serverView()} renderView={renderTitle} />,
      );
      await holdEndpoint(endpoint, async (land) => {
        let writing: Promise<void> = Promise.resolve();
        await act(async () => {
          writing = write();
        });
        await rerender(
          <View<"loadTestItem", Item> view={serverView({ id: grace, title: "Grace" })} renderView={renderTitle} />,
        );
        await land({ id: endpoint === "createLoadTestItem" ? "cccccccccccccccccccccccc" : ada, title: "written" });
        await writing;
      });
      expect(sliceState.get()).toMatchObject({
        loadTestItem: { id: grace, title: "Grace" },
        loadTestItemModal: "view",
      });
      expect(container.textContent).toBe("Grace");
      await unmount();
    });

  test("an update<Model> landing after it hydrated the same record writes the answer and keeps the view modal", async () => {
    makeStore();
    await act(async () => {
      await sliceState.do.viewLoadTestItem(ada);
    });
    await holdEndpoint("updateLoadTestItem", async (land) => {
      let writing: Promise<void> = Promise.resolve();
      await act(async () => {
        writing = sliceState.do.updateLoadTestItem(ada, { title: "written" });
      });
      const { container, unmount } = mount(<View<"loadTestItem", Item> view={serverView()} renderView={renderTitle} />);
      expect(sliceState.get()).toMatchObject({ loadTestItem: { title: "Ada" }, loadTestItemLoading: false });
      await land({ id: ada, title: "written" });
      await writing;
      expect(sliceState.get()).toMatchObject({
        loadTestItem: { id: ada, title: "written" },
        loadTestItemModal: "view",
      });
      expect(container.textContent).toBe("written");
      await unmount();
    });
  });
});
