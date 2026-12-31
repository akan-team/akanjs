import "../../test/registerDom";
import { afterEach, beforeAll, beforeEach, mock } from "bun:test";
import type { PageActivity } from "akanjs/client";
import type { ServerInit } from "akanjs/fetch";
import { act, Activity, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type { LiveSubscribePolicy } from "../../fetch/client/liveReads";
import { itemFixtureOf, l, setTestEnv } from "../testHelpers.fixture";

interface Item {
  id: string;
  title: string;
}
type Project = "p1" | "p2" | "p3";
interface LiveEvent {
  op: "enter" | "update" | "leave";
  id: string;
  light?: Item;
}
interface Room {
  project: Project;
  tell: (event: LiveEvent) => void;
  isOpen: boolean;
  /** Which read of the list it was asked to go on from. */
  cursors?: string[];
}
type Page = [pageKey: string, activity: PageActivity, content: ReactNode];
interface Lab {
  client: typeof import("akanjs/client");
  slice: {
    get: () => Record<string, unknown>;
    set: (state: Record<string, unknown>) => void;
    do: Record<string, (...args: unknown[]) => Promise<void>>;
  };
  makeLiveStore: () => void;
  /** The rows the server holds, by the argument of the list. */
  db: Record<Project, Item[]>;
  rooms: Room[];
  /** Each row as a page drew it: `page:title`. */
  drawn: string[];
  session: { jwt: string | null };
}

export const idOf = (title: string) => Buffer.from(title).toString("hex").padEnd(24, "0");
export const rowsOf = (...titles: string[]): Item[] => titles.map((title) => ({ id: idOf(title), title }));
export const jwtOf = (sub: string, claims = {}) =>
  `x.${Buffer.from(JSON.stringify({ appName: "kepttest", sub, ...claims })).toString("base64url")}.y`;
export const tooSlow = () =>
  Object.assign(new Error("base.error.gatewayTimeout"), { error: "base.error.gatewayTimeout" });
export const refused = () => Object.assign(new Error("base.error.forbidden"), { statusCode: 403 });

const projects = ["p1", "p2", "p3"] as const;
const dbOf = () => ({ p1: rowsOf("One", "Shared"), p2: rowsOf("Two", "Shared"), p3: rowsOf("Three") });
/** What one test reads and moves; anew for each. */
export const lab = { db: dbOf(), rooms: [], drawn: [], session: { jwt: null } } as unknown as Lab;

/** What the next reads of a list wait for, or fail with. */
let nextReads: (() => Promise<void>)[] = [];
let calls: Record<string, ReturnType<typeof mock>>;
let Units: typeof import("./Units").default;
let makeStore: () => void;

const setUp = async () => {
  setTestEnv("kepttest");
  process.env.AKAN_PUBLIC_RENDER_ENV = "csr";
  const { Light, Full, Insight, storeMaker } = await itemFixtureOf("keptItem");
  lab.client = await import("akanjs/client");
  const { st } = await import("akanjs/store");
  lab.slice = st as unknown as Lab["slice"];
  const inEach = (change: (rows: Item[]) => Item[]) => {
    for (const project of projects) lab.db[project] = change(lab.db[project]);
  };
  calls = {
    // The store asks `fetch` for the sorts the filter declares; this one declares none.
    sortValueMap: Object.assign(mock(), { get: () => undefined }),
    keptItemList: mock(async (project: Project, skip: number, limit: number) => {
      await nextReads.shift()?.();
      return lab.db[project].slice(skip, limit ? skip + limit : undefined).map((row) => new Light(row));
    }),
    keptItemInsight: mock(async (project: Project) => new Insight({ count: lab.db[project].length })),
    subscribeKeptItemLive: mock((project: Project, tell: Room["tell"], policy?: LiveSubscribePolicy) => {
      const room = { project, tell, isOpen: true, cursors: policy?.reads?.cursors() };
      lab.rooms.push(room);
      return () => {
        room.isOpen = false;
      };
    }),
    removeKeptItem: mock(async (id: string) => {
      inEach((rows) => rows.filter((row) => row.id !== id));
      return Object.assign(new Full({ id, title: "" }), { removedAt: new Date() });
    }),
    updateKeptItem: mock(async (id: string, { title }: Item) => {
      inEach((rows) => rows.map((row) => (row.id === id ? { id, title } : row)));
      return new Full({ id, title });
    }),
  };
  lab.client.registerClientRuntime({
    usePage: () => ({ path: "/", lang: "en", l }),
    fetch: {
      sortKeyMap: new Map([["keptItem", ["latest"]]]),
      filterQueryMap: new Map([["keptItem", {}]]),
      instance: lab.session,
      setJwt: (jwt: string | null) => {
        lab.session.jwt = jwt;
      },
    },
  } as never);
  const sliceArgs = [{ type: "param", name: "projectId", refName: "String" }];
  makeStore = storeMaker({ root: "keptRoot", calls, sliceArgs });
  lab.makeLiveStore = storeMaker({ root: "keptLiveRoot", calls, sliceArgs, live: { sort: ["latest"] } });
  ({ default: Units } = await import("./Units"));
};
let isSetUp: Promise<void> | undefined;

/** The lab as each test finds it. */
export const startAnew = () => {
  lab.session.jwt = jwtOf("mina");
  Object.assign(lab, { db: dbOf(), rooms: [], drawn: [] });
  nextReads = [];
  globalThis.__AKAN_SLICE_CLAIMS__?.holders.clear();
  makeStore();
};

/** Two files share it in one run, and a model is registered once. */
export const setUpKeptUnits = () => {
  beforeAll(async () => {
    isSetUp ??= setUp();
    await isSetUp;
  });
  beforeEach(startAnew);
  afterEach(async () => {
    for (const close of opened.splice(0)) await close();
  });
};
const opened: (() => Promise<void>)[] = [];

interface ListOptions {
  limit?: number;
  page?: number;
  staleTime?: number;
  /** What a live list has the server go on from, as of its read. */
  cursor?: string;
}
const initOf = (project: Project, { limit = 0, page = 1, cursor }: ListOptions): ServerInit<"keptItem", Item> => {
  const rows = lab.db[project];
  return {
    refName: "keptItem",
    sliceName: "keptItem",
    argLength: 1,
    keptItemObjList: limit ? rows.slice((page - 1) * limit, page * limit) : rows,
    keptItemObjInsight: { count: rows.length },
    pageOfKeptItem: page,
    lastPageOfKeptItem: limit ? Math.max(Math.ceil(rows.length / limit), 1) : 1,
    limitOfKeptItem: limit,
    hasMoreOfKeptItem: !!limit && rows.length > page * limit,
    queryArgsOfKeptItem: [project],
    sortOfKeptItem: "latest",
    keptItemInitAt: new Date(),
    ...(cursor ? { liveReads: [cursor] } : {}),
  };
};

const Row = ({ on, title }: { on: string; title: string }) => {
  lab.drawn.push(`${on}:${title}`);
  return <p>{title}</p>;
};
/** One element for each page and list, as a route's render hands it over once. */
export const listOf = (on: string, project: Project, options: ListOptions = {}) => (
  <Units<"keptItem", Item>
    init={initOf(project, options)}
    staleTime={options.staleTime}
    loading={<b>reading</b>}
    empty={<i>nothing yet</i>}
    renderItem={(item) => <Row on={on} title={item.title} />}
  />
);

/** What stands on a page, by the names it has in the stack. */
export const PageOf = ({
  pageKey,
  activity,
  children,
}: {
  pageKey: string;
  activity: PageActivity;
  children: ReactNode;
}) => (
  <lab.client.pathContext.Provider value={{ pageKey } as never}>
    <lab.client.pageActivityContext.Provider value={{ activity, focused: activity === "current" }}>
      <div id={pageKey}>{children}</div>
    </lab.client.pageActivityContext.Provider>
  </lab.client.pathContext.Provider>
);
const stackOf = (pages: Page[]) => (
  <>
    {pages.map(([pageKey, activity, content]) => (
      <Activity key={pageKey} mode={activity === "hidden" ? "hidden" : "visible"}>
        <PageOf pageKey={pageKey} activity={activity}>
          {content}
        </PageOf>
      </Activity>
    ))}
  </>
);

/** A stack of pages, of which `show` draws the next state; `on(page)` is what is on that page. */
export const open = async (pages: Page[], around: (stack: ReactNode) => ReactNode = (stack) => stack) => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const show = (next: Page[]) =>
    act(async () => {
      lab.drawn = [];
      root.render(around(stackOf(next)));
    });
  await show(pages);
  opened.push(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  const at = (id: string) => container.querySelector(`#${id}`);
  return {
    show,
    at,
    on: (id: string) => [...(at(id)?.querySelectorAll("p, i, b, [role=alert]") ?? [])].map((el) => el.textContent),
    pagesOn: (id: string) =>
      [...(at(id)?.querySelectorAll("button:not([aria-label])") ?? [])].map((button) =>
        button.getAttribute("aria-current") === "page" ? `[${button.textContent}]` : button.textContent,
      ),
    press: (id: string, name: string) =>
      act(async () => {
        const buttons = [...(at(id)?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
        buttons.find((button) => button.textContent === name)?.click();
      }),
  };
};

export const reads = () => calls.keptItemList.mock.calls.map(([project]) => project as Project);
export const counts = () => ({ lists: reads(), insights: calls.keptItemInsight.mock.calls.length });
export const forgetCalls = () => {
  for (const call of Object.values(calls)) call.mockClear();
};
/** Holds the next read of a list until it is let go. */
export const holdRead = () => {
  let answer: () => void = () => undefined;
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  nextReads.push(() => answered);
  return async () => {
    await act(async () => {
      answer();
      await Bun.sleep(1);
    });
  };
};
export const failRead = (error: Error) => nextReads.push(() => Promise.reject(error));
export const drawnOn = (page: string) => [...new Set(lab.drawn.filter((row) => row.startsWith(`${page}:`)))];
export const lineReturns = () => act(async () => void window.dispatchEvent(new Event("online")));
