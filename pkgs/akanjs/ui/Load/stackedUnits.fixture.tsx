import { mock } from "bun:test";
import { resetEnvCache } from "akanjs/base";
import type { CsrContextType, TransitionType } from "akanjs/client";
import type { ServerInit } from "akanjs/fetch";
import { act, type ReactNode, useState } from "react";
import { VisitorMove } from "../../client/visitorMove";
import { type CsrFrame, loadCsrFrame, type Screen } from "../../webkit/csrFrame.fixture";
import { WalkHistory } from "../../webkit/walkHistory.fixture";
import { itemFixtureOf, l } from "../testHelpers.fixture";

interface Item {
  id: string;
  title: string;
}
interface Room {
  project: string;
  tell: (event: object) => void;
  isOpen: boolean;
}
export interface ListOptions {
  limit?: number;
  staleTime?: number;
  insight?: boolean;
}
export interface PageOption extends ListOptions {
  transition?: TransitionType;
  cache?: boolean;
  /** How long the page's own render reads before it draws anything. */
  drawMs?: number;
  /** How long a part beside the list takes, which keeps the page out of sight. */
  besideMs?: number;
  /** Reads the list in the render instead of handing the promise to the list. */
  awaits?: boolean;
  search?: string;
}

export const idOf = (title: string) => Bun.hash(title).toString(16).padStart(24, "0");
export const rowsOf = (...titles: string[]): Item[] => titles.map((title) => ({ id: idOf(title), title }));
export const jwtOf = (sub: string, claims = {}) =>
  `x.${Buffer.from(JSON.stringify({ appName: "csrvaluestest", sub, ...claims })).toString("base64url")}.y`;
export const refused = () => Object.assign(new Error("base.error.forbidden"), { statusCode: 403 });
const waitOf = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const animatedByTheClock: Element["animate"] = (_, options) => {
  const { promise, resolve, reject } = Promise.withResolvers<Animation>();
  promise.catch(() => undefined);
  const timer = setTimeout(() => resolve(animation), typeof options === "number" ? options : Number(options?.duration));
  const cancel = () => {
    clearTimeout(timer);
    reject(new DOMException("cancelled", "AbortError"));
  };
  const animation = { finished: promise, cancel } as unknown as Animation;
  return animation;
};

export const stackedUnits = async () => {
  const frame: CsrFrame = await loadCsrFrame();
  process.env.AKAN_PUBLIC_RENDER_ENV = "csr";
  Element.prototype.animate = animatedByTheClock;
  resetEnvCache();
  const history = new WalkHistory();
  const { CSR } = await import("../System/CSR");
  const { Light, Full, Insight, storeMaker } = await itemFixtureOf("stackItem");
  const { client } = frame;
  const { st } = await import("akanjs/store");
  const { default: Units } = await import("./Units");
  const slice = st as unknown as {
    get: () => Record<string, unknown>;
    set: (state: Record<string, unknown>) => void;
    do: Record<string, (...args: unknown[]) => Promise<void>>;
  };
  const session = { jwt: null as string | null };
  const lab = {
    db: {} as Record<string, Item[]>,
    /** How long the server takes for a list. */
    readMs: 20,
    /** How long it takes to save a form, `0` for an answer at once. */
    saveMs: 0,
    fails: [] as Error[],
    rooms: [] as Room[],
    drawn: [] as string[],
    /** List reads, `read:` for one of the store and `init:` for one of a page's render. */
    asked: [] as string[],
    insights: 0,
    refresh: () => slice.do.refreshStackItem(),
  };
  const inEach = (change: (rows: Item[]) => Item[]) => {
    for (const key of Object.keys(lab.db)) lab.db[key] = change(lab.db[key]);
  };
  const seenBy = (project: string) => {
    const who = session.jwt ? (JSON.parse(atob(session.jwt.split(".")[1])) as { sub: string }).sub : "anon";
    return lab.db[`${who}/${project}`] ?? lab.db[project] ?? [];
  };
  const calls = {
    sortValueMap: Object.assign(mock(), { get: () => undefined }),
    stackItemList: mock(
      async (project: string, skip: number, limit: number, _sort: unknown, option?: { signal?: AbortSignal }) => {
        lab.asked.push(`read:${project}`);
        const rows = seenBy(project);
        await waitOf(lab.readMs);
        option?.signal?.throwIfAborted();
        const failure = lab.fails.shift();
        if (failure) throw failure;
        return rows.slice(skip, limit ? skip + limit : undefined).map((row) => new Light(row));
      },
    ),
    stackItemInsight: mock(async (project: string) => {
      lab.insights += 1;
      const count = seenBy(project).length;
      await waitOf(lab.readMs);
      return new Insight({ count });
    }),
    subscribeStackItemLive: mock((project: string, tell: Room["tell"]) => {
      const room = { project, tell, isOpen: true };
      lab.rooms.push(room);
      return () => {
        room.isOpen = false;
      };
    }),
    removeStackItem: mock(async (id: string) => {
      inEach((rows) => rows.filter((row) => row.id !== id));
      return Object.assign(new Full({ id, title: "" }), { removedAt: new Date() });
    }),
    createStackItem: mock(async ({ title }: Item) => {
      if (lab.saveMs) await waitOf(lab.saveMs);
      return new Full({ id: idOf(title), title });
    }),
    updateStackItem: mock(async (id: string, { title }: Item) => {
      if (lab.saveMs) await waitOf(lab.saveMs);
      inEach((rows) => rows.map((row) => (row.id === id ? { id, title } : row)));
      return new Full({ id, title });
    }),
  };
  client.registerClientRuntime({
    usePage: () => ({ path: "/", lang: "en", l }),
    fetch: {
      sortKeyMap: new Map([["stackItem", ["latest"]]]),
      filterQueryMap: new Map([["stackItem", {}]]),
      instance: session,
      setJwt: (jwt: string | null) => {
        session.jwt = jwt;
      },
      setOrigin: () => undefined,
    },
  } as never);
  const sliceArgs = [{ type: "param", name: "projectId", refName: "String" }];
  const makeStore = storeMaker({ root: "stackRoot", calls, sliceArgs });
  const makeLiveStore = storeMaker({ root: "stackLiveRoot", calls, sliceArgs, live: { sort: ["latest"] } });

  const initOf = async (project: string, { limit = 0, insight = true }: ListOptions) => {
    lab.asked.push(`init:${project}`);
    const initAt = new Date();
    const rows = seenBy(project);
    await waitOf(lab.readMs);
    return {
      refName: "stackItem",
      sliceName: "stackItem",
      argLength: 1,
      stackItemObjList: limit ? rows.slice(0, limit) : rows,
      stackItemObjInsight: insight ? { count: rows.length } : null,
      pageOfStackItem: 1,
      lastPageOfStackItem: limit ? Math.max(Math.ceil(rows.length / limit), 1) : 1,
      limitOfStackItem: limit,
      hasMoreOfStackItem: !!limit && rows.length > limit,
      queryArgsOfStackItem: [project],
      sortOfStackItem: "latest",
      stackItemInitAt: initAt,
    } as ServerInit<"stackItem", Item>;
  };
  const Row = ({ on, title }: { on: string; title: string }) => {
    lab.drawn.push(`${on}:${title}`);
    return <p>{title}</p>;
  };
  const listOf = (on: string, init: unknown, options: ListOptions = {}) => (
    <Units<"stackItem", Item>
      init={init as ServerInit<"stackItem", Item>}
      staleTime={options.staleTime}
      loading={<b>reading</b>}
      empty={<i>nothing yet</i>}
      renderItem={(item) => <Row on={on} title={item.title} />}
    />
  );
  const { default: Stream } = await import("./Stream");
  let mounts = 0;
  const Main = ({ segment, children }: { segment: string; children: ReactNode }) => {
    const [mount] = useState(() => ++mounts);
    return (
      <main data-page={segment} data-mount={mount}>
        {children}
      </main>
    );
  };
  const Side = ({ on, project, options }: { on: string; project: string; options: ListOptions }) => {
    const [init] = useState(() => initOf(project, options));
    return <aside data-side={on}>{listOf(`${on}-side`, init, options)}</aside>;
  };
  /** A page under a layout of its own that has a list beside it, as most layouts are drawn anew for each page. */
  const besideOf = (screen: Screen, project: string, options: ListOptions = {}): Screen => ({
    ...screen,
    wrap: (page) => (
      <section>
        <Side on={screen.segment} project={project} options={options} />
        {page}
      </section>
    ),
  });
  /** A page at `/segment`, or with `search` at `/segment?q=project`. */
  const screenOf = (segment: string, projects: string[], options: PageOption = {}): Screen => ({
    segment,
    search: options.search,
    draw: async ({ q }: { q?: string }) => {
      if (options.drawMs) await waitOf(options.drawMs);
      const lists: ReactNode[] = [];
      for (const [idx, project] of (q ? [q] : projects).entries()) {
        const init = initOf(project, options);
        lists.push(<div key={idx}>{listOf(segment, options.awaits ? await init : init, options)}</div>);
      }
      return (
        <Main segment={segment}>
          {lists}
          {options.besideMs ? (
            <Stream of={waitOf(options.besideMs)} fallback={null}>
              {() => <hr />}
            </Stream>
          ) : null}
        </Main>
      );
    },
    config: { transition: options.transition ?? "stack", cache: !!options.cache },
  });

  const open = (path: string, screens: Screen[], isLive = false) => {
    (isLive ? makeLiveStore : makeStore)();
    globalThis.__AKAN_SLICE_CLAIMS__?.holders.clear();
    Object.assign(lab, { rooms: [], drawn: [], asked: [], insights: 0, fails: [], saveMs: 0 });
    window.dispatchEvent(new Event("pointerdown"));
    history.open(`/en${path}`);
    const { csrContext } = client;
    const mounted = frame.mountFrame(`/en${path}`, screens, {
      draws: (values) => (
        <csrContext.Provider value={values}>
          <CSR.Wrapper appName="csrvaluestest" lang="en">
            {null}
          </CSR.Wrapper>
        </csrContext.Provider>
      ),
    });
    const pageOf = (segment: string) =>
      [...document.querySelectorAll<HTMLElement>(`main[data-page="${segment}"]`)].at(-1) ?? null;
    const textsOf = (at: ParentNode | null) =>
      [...(at?.querySelectorAll("p, i, b, [role=alert]") ?? [])].map((el) => el.textContent ?? "");
    const isSeen = (element: Element) => {
      for (let at: Element | null = element; at; at = at.parentElement) {
        if (at.hasAttribute("inert") || at.getAttribute("aria-hidden") === "true") return false;
        if (at instanceof HTMLElement && at.style.display === "none") return false;
      }
      return true;
    };
    const front = () => [...document.querySelectorAll<HTMLElement>("main[data-page]")].filter(isSeen);
    const go = (move: () => unknown) =>
      act(async () => {
        window.dispatchEvent(new Event("pointerdown"));
        VisitorMove.make(() => void move());
      });
    return {
      ...mounted,
      pageOf,
      on: (segment: string) => textsOf(pageOf(segment)),
      frontMount: () =>
        front()
          .map((at) => at.dataset.mount)
          .join(),
      front: () => front().map((at) => [at.dataset.page, ...textsOf(at.closest("section") ?? at)]),
      side: (segment: string) => textsOf(document.querySelector(`aside[data-side="${segment}"]`)),
      pressBeside: (segment: string, name: string) =>
        act(async () => {
          const side = document.querySelector(`aside[data-side="${segment}"]`);
          const buttons = [...(side?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
          buttons.find((button) => button.textContent === name)?.click();
        }),
      state: () => {
        const { history: stack, phase, pendingLocation } = mounted.seen.latest as CsrContextType;
        return { idx: stack.current.idx, phase, pending: pendingLocation?.href };
      },
      push: (href: string) => go(() => client.router.push(href)),
      replace: (href: string) => go(() => client.router.replace(href)),
      back: () => go(() => client.router.back()),
      pressIn: (segment: string, name: string) =>
        act(async () => {
          const page = pageOf(segment);
          const buttons = [
            ...((page?.closest("section") ?? page)?.querySelectorAll<HTMLButtonElement>("button") ?? []),
          ];
          buttons.find((button) => button.textContent === name)?.click();
        }),
    };
  };
  const elapse = async (ms: number) => {
    for (let waited = 0; waited < ms; waited += 10) await frame.elapse(Math.min(10, ms - waited));
  };
  return {
    ...frame,
    lab,
    slice,
    screenOf,
    besideOf,
    open,
    elapse,
    session,
    setAuth: client.setAuth,
    resetAuth: client.resetAuth,
  };
};
export type StackedUnits = Awaited<ReturnType<typeof stackedUnits>>;
