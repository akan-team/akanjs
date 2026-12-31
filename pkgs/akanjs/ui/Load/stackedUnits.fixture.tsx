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
}
export interface PageOption extends ListOptions {
  transition?: TransitionType;
  /** How long the page's own render reads before it draws anything. */
  drawMs?: number;
}

export const idOf = (title: string) => Bun.hash(title).toString(16).padStart(24, "0");
export const rowsOf = (...titles: string[]): Item[] => titles.map((title) => ({ id: idOf(title), title }));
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
  const { Light, Insight, storeMaker } = await itemFixtureOf("stackItem");
  const { client } = frame;
  const { default: Units } = await import("./Units");
  const lab = {
    db: {} as Record<string, Item[]>,
    /** How long the server takes for a list. */
    readMs: 20,
    rooms: [] as Room[],
  };
  const rowsIn = (project: string) => lab.db[project] ?? [];
  const calls = {
    sortValueMap: Object.assign(mock(), { get: () => undefined }),
    stackItemList: mock(
      async (project: string, skip: number, limit: number, _sort: unknown, option?: { signal?: AbortSignal }) => {
        const rows = rowsIn(project);
        await waitOf(lab.readMs);
        option?.signal?.throwIfAborted();
        return rows.slice(skip, limit ? skip + limit : undefined).map((row) => new Light(row));
      },
    ),
    stackItemInsight: mock(async (project: string) => {
      const count = rowsIn(project).length;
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
  };
  client.registerClientRuntime({
    usePage: () => ({ path: "/", lang: "en", l }),
    fetch: {
      sortKeyMap: new Map([["stackItem", ["latest"]]]),
      filterQueryMap: new Map([["stackItem", {}]]),
      instance: { jwt: null },
      setJwt: () => undefined,
      setOrigin: () => undefined,
    },
  } as never);
  const sliceArgs = [{ type: "param", name: "projectId", refName: "String" }];
  const makeStore = storeMaker({ root: "stackRoot", calls, sliceArgs });
  const makeLiveStore = storeMaker({ root: "stackLiveRoot", calls, sliceArgs, live: { sort: ["latest"] } });

  const initOf = async (project: string, { limit = 0 }: ListOptions) => {
    const initAt = new Date();
    const rows = rowsIn(project);
    await waitOf(lab.readMs);
    return {
      refName: "stackItem",
      sliceName: "stackItem",
      argLength: 1,
      stackItemObjList: limit ? rows.slice(0, limit) : rows,
      stackItemObjInsight: { count: rows.length },
      pageOfStackItem: 1,
      lastPageOfStackItem: limit ? Math.max(Math.ceil(rows.length / limit), 1) : 1,
      limitOfStackItem: limit,
      hasMoreOfStackItem: !!limit && rows.length > limit,
      queryArgsOfStackItem: [project],
      sortOfStackItem: "latest",
      stackItemInitAt: initAt,
    } as ServerInit<"stackItem", Item>;
  };
  const listOf = (init: unknown) => (
    <Units<"stackItem", Item>
      init={init as ServerInit<"stackItem", Item>}
      loading={<b>reading</b>}
      empty={<i>nothing yet</i>}
      renderItem={(item) => <p>{item.title}</p>}
    />
  );
  const Side = ({ project, options }: { project: string; options: ListOptions }) => {
    const [init] = useState(() => initOf(project, options));
    return <aside>{listOf(init)}</aside>;
  };
  /** A page under a layout of its own that has a list beside it, as most layouts are drawn anew for each page. */
  const besideOf = (screen: Screen, project: string, options: ListOptions = {}): Screen => ({
    ...screen,
    wrap: (page) => (
      <section>
        <Side project={project} options={options} />
        {page}
      </section>
    ),
  });
  const screenOf = (segment: string, projects: string[], options: PageOption = {}): Screen => ({
    segment,
    draw: async () => {
      if (options.drawMs) await waitOf(options.drawMs);
      return (
        <main data-page={segment}>
          {projects.map((project) => (
            <div key={project}>{listOf(initOf(project, options))}</div>
          ))}
        </main>
      );
    },
    config: { transition: options.transition ?? "stack", cache: false },
  });

  const open = (path: string, screens: Screen[], isLive = false) => {
    (isLive ? makeLiveStore : makeStore)();
    globalThis.__AKAN_SLICE_CLAIMS__?.holders.clear();
    lab.rooms = [];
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
      on: (segment: string) => textsOf(pageOf(segment)),
      front: () => front().map((at) => [at.dataset.page, ...textsOf(at)]),
      state: () => {
        const { phase, pendingLocation } = mounted.seen.latest as CsrContextType;
        return { phase, pending: pendingLocation?.href };
      },
      push: (href: string) => go(() => client.router.push(href)),
      back: () => go(() => client.router.back()),
      pressIn: (segment: string, name: string) =>
        act(async () => {
          const buttons = [...(pageOf(segment)?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
          buttons.find((button) => button.textContent === name)?.click();
        }),
    };
  };
  const elapse = async (ms: number) => {
    for (let waited = 0; waited < ms; waited += 10) await frame.elapse(Math.min(10, ms - waited));
  };
  return { ...frame, lab, screenOf, besideOf, open, elapse };
};
export type StackedUnits = Awaited<ReturnType<typeof stackedUnits>>;
