import "../../test/registerDom";
import { beforeAll, describe, expect, test } from "bun:test";
import type { CsrContextType, RouterInstance } from "akanjs/client";
import { act, type ReactNode, useEffect, useState } from "react";
import { CsrInstances } from "../../webkit/CsrInstances";
import { mount, setTestEnv } from "../testHelpers.fixture";

let CSR: typeof import("./CSR").CSR;
let client: typeof import("akanjs/client");

beforeAll(async () => {
  setTestEnv("csrtest");
  ({ CSR } = await import("./CSR"));
  client = await import("akanjs/client");
});

const frameOf = (name: string, calls: string[], idx: number, stackEntries: unknown[] = [], state: object = {}) => {
  const router: RouterInstance = {
    push: (href) => void calls.push(`${name} push ${href}`),
    replace: (href) => void calls.push(`${name} replace ${href}`),
    back: () => void calls.push(`${name} back`),
    refresh: () => void calls.push(`${name} refresh`),
  };
  const csr = {
    router,
    history: { current: { idx } },
    pathRoutes: [],
    stackEntries,
    frameRootRef: { current: null },
    topSafeAreaRef: { current: null },
    bottomSafeAreaRef: { current: null },
    frameLayout: { keyboard: { sticky: false, visible: false }, keyboardAccessory: { top: 0, height: 0 } },
    ...state,
  };
  return (
    <client.csrContext.Provider value={csr as unknown as CsrContextType}>
      <CSR.Wrapper appName="csrtest" lang="en">
        {null}
      </CSR.Wrapper>
    </client.csrContext.Provider>
  );
};

describe("CSR.Wrapper", () => {
  test("a frame mounted afresh, as a view's reload mounts one, is the frame the router drives", () => {
    const calls: string[] = [];
    const first = mount(frameOf("first", calls, 0));
    expect(client.router.canGoBack()).toBe(false);
    first.unmount();
    const second = mount(frameOf("second", calls, 1));

    client.router.push("/next");

    expect(calls).toEqual(["second push /en/next"]);
    expect(client.router.canGoBack()).toBe(true);
    second.unmount();
  });

  test("an empty top-left slot lets a click through to the chrome under it, and a filled one takes it", () => {
    const pathRoute = {
      path: "/:lang/a",
      pageState: { ...client.defaultPageState, topInset: 48 },
      renderRootLayouts: [],
      renderLayouts: [],
      renderPage: { kind: "page", render: () => null },
    };
    const location = { href: "/en/a", pathname: "/en/a", params: {}, searchParams: {}, pathRoute };
    const entries = [{ key: "a", location, pageType: "current", zIndex: 1 }];
    const frame = mount(frameOf("frame", [], 0, entries));
    const container = document.getElementById("topLeftActionContainer");
    const target = document.getElementById("topLeftActionContent-a");

    expect(container?.className).toContain("pointer-events-none");
    expect(target?.className).toContain("pointer-events-auto");
    frame.unmount();
  });

  test("a navbar riding its page has a box and fill of its own, and the layer around it lets a tap through", () => {
    const entryOf = (key: string, topInset: number, pageType: string, zIndex: number) => {
      const pathRoute = {
        path: `/:lang/${key}`,
        pageState: { ...client.defaultPageState, topInset, navbarMotion: "page" },
        renderRootLayouts: [],
        renderLayouts: [],
        renderPage: { kind: "page", render: () => null },
      };
      const location = { href: `/en/${key}`, pathname: `/en/${key}`, params: {}, searchParams: {}, pathRoute };
      return { key, location, pageType, zIndex };
    };
    const [under, top] = [entryOf("under", 0, "prev", 1), entryOf("top", 56, "current", 2)];
    const frame = mount(frameOf("frame", [], 1, [under, top], { location: top.location }));
    const layer = document.getElementById("topInsetContainer");
    const bar = document.getElementById("topInsetContent-top");

    expect(layer?.className).toContain("pointer-events-none");
    expect(layer?.className).toContain("bg-transparent");
    expect(layer?.className).toContain("overflow-visible");
    expect(layer?.className).not.toContain("overflow-hidden");
    expect(bar?.className).toContain("bg-background");
    expect(bar?.className).toContain("pointer-events-auto");
    expect(bar?.style.height).toBe("56px");
    expect(document.getElementById("topInsetContent-under")?.style.height).toBe("0px");
    frame.unmount();
  });

  test("a page takes the drag of a swipe back as the frame now moves it, whatever its own config says", async () => {
    const { CsrSlide } = await import("../../webkit/csrSlide");
    const drawnWith = (gesture: boolean, framed: boolean) => {
      const path = "/:lang/swipe";
      const pageState = { ...client.defaultPageState, gesture };
      const pathRoute = {
        path,
        pageState,
        renderRootLayouts: [],
        renderLayouts: [],
        renderPage: { kind: "page", render: () => null },
      };
      const location = { href: "/en/swipe", pathname: "/en/swipe", params: {}, searchParams: {}, pathRoute };
      CsrSlide.follow(new Map([[path, { ...pageState, gesture: framed }]]));
      let bound = 0;
      const pageBind = () => {
        bound += 1;
        return {};
      };
      const entry = { key: "swipe", location, pageType: "current", zIndex: 1 };
      mount(frameOf("frame", [], 1, [entry], { location, pageBind })).unmount();
      CsrSlide.follow(new Map());
      return bound > 0;
    };

    expect(drawnWith(false, true)).toBe(true);
    expect(drawnWith(true, false)).toBe(false);
  });

  test("a bar whose inset is 0 is not painted, even when it rides a page in a layer that lets it overflow", () => {
    const pathRoute = {
      path: "/:lang/wide",
      pageState: { ...client.defaultPageState, topInset: 0, bottomInset: 0, navbarMotion: "page" },
      renderRootLayouts: [],
      renderLayouts: [],
      renderPage: { kind: "page", render: () => null },
    };
    const location = { href: "/en/wide", pathname: "/en/wide", params: {}, searchParams: {}, pathRoute };
    const entry = { key: "wide", location, pageType: "current", zIndex: 1 };
    const frame = mount(frameOf("frame", [], 1, [entry], { location }));
    for (const [slot, inset] of [
      ["topInset", "top"],
      ["topLeftAction", "top"],
      ["bottomInset", "bottom"],
    ] as const) {
      const content = document.getElementById(`${slot}Content-wide`);
      expect(content?.style.getPropertyValue(`--akan-${inset}-inset-visibility`)).toBe("hidden");
      expect(content?.style.visibility).toBe(`var(--akan-${inset}-inset-visibility, visible)`);
    }
    frame.unmount();
  });

  test("a crossfading navbar keeps its fill under a page whose bar rides, and the layer fills it under one that fades", () => {
    const entryOf = (key: string, navbarMotion: "page" | undefined, pageType: string, zIndex: number) => {
      const pathRoute = {
        path: `/:lang/${key}`,
        pageState: { ...client.defaultPageState, topInset: key === "under" ? 48 : 56, navbarMotion },
        renderRootLayouts: [],
        renderLayouts: [],
        renderPage: { kind: "page", render: () => null },
      };
      const location = { href: `/en/${key}`, pathname: `/en/${key}`, params: {}, searchParams: {}, pathRoute };
      return { key, location, pageType, zIndex };
    };
    const layer = () => document.getElementById("topInsetContainer");
    const barOf = (key: string) => document.getElementById(`topInsetContent-${key}`);

    const [crossfadeUnder, ridingTop] = [entryOf("under", undefined, "prev", 1), entryOf("top", "page", "current", 2)];
    const riding = mount(frameOf("frame", [], 1, [crossfadeUnder, ridingTop], { location: ridingTop.location }));
    expect(layer()?.className).toContain("bg-transparent");
    expect(barOf("under")?.className).toContain("bg-background");
    expect(barOf("under")?.style.height).toBe("48px");
    expect(barOf("top")?.className).toContain("bg-background");
    riding.unmount();

    const [ridingUnder, fadingTop] = [entryOf("under", "page", "prev", 1), entryOf("top", undefined, "current", 2)];
    const fading = mount(frameOf("frame", [], 1, [ridingUnder, fadingTop], { location: fadingTop.location }));
    expect(layer()?.className).not.toContain("bg-transparent");
    expect(layer()?.className).toContain("bg-background");
    expect(barOf("under")?.className).toContain("bg-background");
    fading.unmount();
  });

  test("publishes what the current page registers for the agent, and parks the page kept under it", async () => {
    const { useAgentGate } = await import("use-agentic");
    const seen: Record<string, boolean | undefined> = {};
    const Probe = ({ name }: { name: string }) => {
      seen[name] = useAgentGate()?.active;
      return null;
    };
    const entryOf = (key: string, pageType: string, zIndex: number) => {
      const pathRoute = {
        path: `/:lang/${key}`,
        pageState: client.defaultPageState,
        renderRootLayouts: [],
        renderLayouts: [],
        renderPage: { kind: "page", render: () => <Probe name={key} /> },
      };
      const location = { href: `/en/${key}`, pathname: `/en/${key}`, params: {}, searchParams: {}, pathRoute };
      return { key, location, pageType, zIndex };
    };
    const [under, top] = [entryOf("under", "prev", 1), entryOf("top", "current", 2)];
    const frame = mount(frameOf("frame", [], 1, [under, top], { location: top.location, phase: "transitioning" }));

    expect(seen).toEqual({ under: false, top: true });
    frame.unmount();
  });

  test("the page under stays asleep while a switch in place draws its page ahead, and wakes under a slide", () => {
    const woken: string[] = [];
    const Under = () => {
      useEffect(() => void woken.push("under"), []);
      return null;
    };
    const locationOf = (segment: string, transition: "none" | "stack", render: () => ReactNode = () => null) => ({
      href: `/en/${segment}`,
      pathname: `/en/${segment}`,
      params: {},
      searchParams: {},
      pathRoute: {
        path: `/:lang/${segment}`,
        pageState: { ...client.defaultPageState, transition },
        renderRootLayouts: [],
        renderLayouts: [],
        renderPage: { kind: "page", render },
      },
    });
    const under = locationOf("under", "none", () => <Under />);
    const current = locationOf("current", "none");
    const frameWaitingOn = (pending: ReturnType<typeof locationOf>) =>
      frameOf(
        "frame",
        [],
        1,
        [
          { key: "under", location: under, pageType: "prev", zIndex: 0 },
          { key: "current", location: current, pageType: "current", zIndex: 1 },
          { key: "pending", location: pending, pageType: "pending", zIndex: 2 },
        ],
        { location: current, pendingLocation: pending, phase: "preparing" },
      );

    const drawnAhead = mount(frameWaitingOn(locationOf("tab", "none")));
    expect(woken).toEqual([]);
    drawnAhead.unmount();

    const sliding = mount(frameWaitingOn(locationOf("detail", "stack")));
    expect(woken).toEqual(["under"]);
    sliding.unmount();
  });
});

describe("a layout that keeps", () => {
  const stackOf = () => {
    const mounts: string[] = [];
    const Shell = ({ children }: { children?: ReactNode }) => {
      useEffect(() => {
        mounts.push("shell");
        return () => void mounts.push("shell gone");
      }, []);
      return <section data-shell="">{children}</section>;
    };
    const Tab = ({ name }: { name: string }) => {
      useEffect(() => {
        mounts.push(name);
        return () => void mounts.push(`${name} asleep`);
      }, []);
      return <p data-tab={name} />;
    };
    const renderLayouts = [{ kind: "layout", keep: true, render: Shell }];
    const locationOf = (name: string, transition: "none" | "stack" = "none") => ({
      href: `/en/${name}`,
      pathname: `/en/${name}`,
      params: {},
      searchParams: {},
      entryId: name,
      pathRoute: {
        path: `/:lang/${name}`,
        pageState: { ...client.defaultPageState, transition },
        renderRootLayouts: [],
        renderLayouts,
        renderPage: { kind: "page", render: () => <Tab name={name} /> },
      },
    });
    return { mounts, locationOf };
  };
  const entryOf = (location: { entryId: string }, pageType: string, zIndex = 1) => ({
    key: location.entryId,
    location,
    pageType,
    zIndex,
  });
  let turn: (entries: unknown[], state: object) => void = () => undefined;
  const Frame = ({ entries, state }: { entries: unknown[]; state: object }) => {
    const [shown, setShown] = useState({ entries, state });
    turn = (nextEntries, nextState) => act(() => setShown({ entries: nextEntries, state: nextState }));
    return frameOf("frame", [], 0, shown.entries, { phase: "idle", ...shown.state });
  };

  test("is drawn once for the pages under it that turn in place, and stays as they turn", () => {
    const { mounts, locationOf } = stackOf();
    const [chat, work] = [locationOf("chat"), locationOf("work")];
    const frame = mount(<Frame entries={[entryOf(chat, "current")]} state={{ location: chat }} />);
    const shell = document.querySelector("[data-shell]");
    expect(mounts).toEqual(["chat", "shell"]);

    turn([entryOf(chat, "cached"), entryOf(work, "current")], { location: work });

    expect(document.querySelectorAll("[data-shell]")).toHaveLength(1);
    expect(document.querySelector("[data-shell]")).toBe(shell);
    expect(shell?.querySelector('[data-tab="work"]')).not.toBeNull();
    expect(shell?.querySelector('[data-tab="chat"]')).not.toBeNull();
    expect(mounts).toEqual(["chat", "shell", "chat asleep", "work"]);
    expect(document.querySelectorAll('#pageContainers > [id^="pageContainer-"]')).toHaveLength(1);
    frame.unmount();
  });

  test("gives the page on screen no box of its own, and keeps one drawn ahead off the flow", () => {
    const { locationOf } = stackOf();
    const [chat, work] = [locationOf("chat"), locationOf("work")];
    const frame = mount(
      <Frame
        entries={[entryOf(chat, "current"), entryOf(work, "pending", 2)]}
        state={{ location: chat, pendingLocation: work, phase: "preparing" }}
      />,
    );
    const boxOf = (name: string) => document.querySelector(`[data-tab="${name}"]`)?.parentElement;

    expect(boxOf("chat")?.className).toContain("contents");
    expect(boxOf("chat")?.getAttribute("data-akan-kept-page")).toBe("current");
    expect(boxOf("work")?.className).toContain("invisible");
    expect(boxOf("work")?.className).toContain("fixed");
    expect(boxOf("work")?.hasAttribute("inert")).toBe(true);
    frame.unmount();
  });

  test("is drawn again, under its own container, for a page that moves in", () => {
    const { mounts, locationOf } = stackOf();
    const [chat, detail] = [locationOf("chat"), locationOf("detail", "stack")];
    const frame = mount(
      <Frame
        entries={[entryOf(chat, "prev", 0), entryOf(detail, "current", 1)]}
        state={{ location: detail, phase: "transitioning" }}
      />,
    );

    expect(document.querySelectorAll("[data-shell]")).toHaveLength(2);
    expect(document.querySelectorAll('#pageContainers > [id^="pageContainer-"]')).toHaveLength(2);
    expect(mounts.filter((name) => name === "shell")).toHaveLength(2);
    frame.unmount();
  });

  const around: [string, string[] | null, string][] = [
    ["under no such layout", null, "b, opened at a"],
    ["under one that reads no param of it", [], "b, opened at a"],
    ["under one that reads its param, itself drawn anew", ["id"], "b, opened at b"],
  ];
  test.each(around)("a page that stays mounted is run ahead out of sight, once: %s", async (_, paramNames, end) => {
    const { locationOf } = stackOf();
    const asked: string[] = [];
    const Room = ({ id }: { id: string }) => {
      const [first] = useState(id);
      return <p data-room="">{`${id}, opened at ${first}`}</p>;
    };
    const render = async ({ params }: { params: { id: string } }) => {
      asked.push(params.id);
      return <Room id={params.id} />;
    };
    const room = locationOf("room");
    const kept = room.pathRoute.renderLayouts.map((layout) => ({ ...layout, paramNames }));
    const below = { kind: "layout", isAsync: true, render: async ({ children }: { children: ReactNode }) => children };
    const pathRoute = {
      ...room.pathRoute,
      pageState: { ...room.pathRoute.pageState, remount: false },
      renderLayouts: [...(paramNames ? kept : []), below],
      renderPage: { kind: "page", isAsync: true, render },
    };
    const roomAt = (id: string) => ({ ...room, href: `/en/room/${id}`, entryId: id, params: { id }, pathRoute });
    const [a, b] = [roomAt("a"), roomAt("b")];
    const current = (location: typeof a) => ({ ...entryOf(location, "current"), key: "room" });
    const settle = () => act(async () => void (await Bun.sleep(5)));
    const rooms = () => [...document.querySelectorAll("[data-room]")].map((drawn) => drawn.textContent);
    const frame = mount(<Frame entries={[current(a)]} state={{ location: a }} />);
    await settle();
    expect(rooms()).toEqual(["a, opened at a"]);

    turn([current(a), { ...entryOf(b, "pending"), key: "room ahead b", isAhead: true }], {
      ...{ location: a, pendingLocation: b, phase: "preparing" },
    });
    await settle();
    expect([rooms(), asked]).toEqual([["a, opened at a"], ["a", "b"]]);

    turn([current(b)], { location: b });
    expect([rooms(), asked]).toEqual([[end], ["a", "b"]]);
    frame.unmount();
  });

  test("a room gone back to and not drawn yet is marked as loading, for who waits for the screen to settle", () => {
    const { locationOf } = stackOf();
    const [a, b] = [locationOf("a"), locationOf("b")].map((location) => ({
      ...location,
      pathRoute: { ...location.pathRoute, path: "/:lang/room/:id", pageState: { remount: false } },
    }));
    const isMarked = () => !!document.querySelector("template[data-akan-loading]");
    const frame = mount(<Frame entries={[entryOf(b, "current")]} state={{ location: b }} />);
    expect(isMarked()).toBe(false);
    CsrInstances.land(b as never, a as never, { isInPlace: true, isDrawn: false });
    turn([entryOf(b, "current")], { location: b });
    expect(isMarked()).toBe(true);
    CsrInstances.finishTurn();
    turn([entryOf(a, "current")], { location: a });
    expect(isMarked()).toBe(false);
    frame.unmount();
  });

  test("nests: a layout that keeps under another is drawn once under it, beside a page of another layout", () => {
    const mounts: string[] = [];
    const layoutOf = (name: string, keep: boolean) => ({
      kind: "layout",
      keep,
      render: ({ children }: { children?: ReactNode }) => {
        useEffect(() => void mounts.push(name), []);
        return <section data-layout={name}>{children}</section>;
      },
    });
    const [user, home, org] = [layoutOf("user", true), layoutOf("home", true), layoutOf("org", false)];
    const locationOf = (name: string, renderLayouts: unknown[]) => ({
      href: `/en/${name}`,
      pathname: `/en/${name}`,
      params: {},
      searchParams: {},
      entryId: name,
      pathRoute: {
        path: `/:lang/${name}`,
        pageState: client.defaultPageState,
        renderRootLayouts: [],
        renderLayouts,
        renderPage: { kind: "page", render: () => <p data-tab={name} /> },
      },
    });
    const [chat, work, team] = [
      locationOf("chat", [user, home]),
      locationOf("work", [user, home]),
      locationOf("team", [user, org]),
    ];
    const frame = mount(
      <Frame
        entries={[entryOf(chat, "cached"), entryOf(team, "current"), entryOf(work, "cached")]}
        state={{ location: team }}
      />,
    );

    expect(new Set(mounts)).toEqual(new Set(["org", "user"]));
    turn([entryOf(chat, "current"), entryOf(team, "cached"), entryOf(work, "cached")], { location: chat });
    expect(new Set(mounts)).toEqual(new Set(["home", "org", "user"]));
    expect(mounts).toHaveLength(3);
    const shells = document.querySelectorAll('[data-layout="user"]');
    expect(shells).toHaveLength(1);
    expect(shells[0]?.querySelectorAll('[data-layout="home"]')).toHaveLength(1);
    expect(shells[0]?.querySelector('[data-layout="home"] [data-tab="work"]')).not.toBeNull();
    expect(shells[0]?.querySelector('[data-layout="org"] [data-tab="team"]')).not.toBeNull();
    frame.unmount();
  });

  test("has a slot target of its own, which stands as the page it is on screen for does", () => {
    const { locationOf } = stackOf();
    const [chat, work] = [locationOf("chat"), locationOf("work")];
    const frame = mount(
      <Frame entries={[entryOf(chat, "cached"), entryOf(work, "current")]} state={{ location: work }} />,
    );
    const targets = [...document.querySelectorAll('[id^="bottomInsetContent-"]')];

    expect(targets.map((target) => target.getAttribute("data-page-type"))).toEqual(["cached", "current", "current"]);
    expect(targets[2]?.id).toContain(":kept:");
    frame.unmount();
  });

  test("stays as the page in front differs in a query it declares, and draws that query in place", async () => {
    const { mountAsync, waitFor } = await import("../testHelpers.fixture");
    let shellMounts = 0;
    const ShellOf = ({ app, children }: { app?: string; children?: ReactNode }) => {
      useEffect(() => {
        shellMounts += 1;
      }, []);
      return (
        <section data-shell="" data-app={app ?? ""}>
          {children}
        </section>
      );
    };
    const shell = client
      .layout()
      .search("app", String)
      .render(({ app, children }) => <ShellOf app={app}>{children}</ShellOf>)
      .toRouteModule();
    const renderLayouts = [{ kind: "layout", keep: true, isAsync: true, render: shell.default }];
    const locationOf = (name: string, searchParams: Record<string, string> = {}) => ({
      href: `/en/${name}`,
      pathname: `/en/${name}`,
      params: {},
      searchParams,
      entryId: name,
      pathRoute: {
        path: `/:lang/${name}`,
        pageState: client.defaultPageState,
        renderRootLayouts: [],
        renderLayouts,
        renderPage: { kind: "page", render: () => <p data-tab={name} /> },
      },
    });
    const chat = locationOf("chat", { app: "calendar" });
    const work = locationOf("work");
    const frame = await mountAsync(<Frame entries={[entryOf(chat, "current")]} state={{ location: chat }} />);
    await waitFor(() => document.querySelector("[data-shell]")?.getAttribute("data-app") === "calendar");
    const drawn = document.querySelector("[data-shell]");

    turn([entryOf(chat, "cached"), entryOf(work, "current")], { location: work });
    await waitFor(() => document.querySelector("[data-shell]")?.getAttribute("data-app") === "");

    expect(document.querySelectorAll("[data-shell]")).toHaveLength(1);
    expect(document.querySelector("[data-shell]")).toBe(drawn);
    expect(drawn?.querySelector('[data-tab="work"]')).not.toBeNull();
    expect(shellMounts).toBe(1);
    frame.unmount();
  });

  test("leaves a page under it alone as the pages turn: a reader of the path there is not drawn again", async () => {
    const { mountAsync, waitFor } = await import("../testHelpers.fixture");
    const draws: Record<string, number> = {};
    const Reader = ({ name }: { name: string }) => {
      client.usePathCtx();
      draws[name] = (draws[name] ?? 0) + 1;
      return <p data-tab={name} />;
    };
    const paths: string[] = [];
    const Shell = ({ children }: { children?: ReactNode }) => {
      paths.push(client.usePathCtx().location.pathname);
      return <section>{children}</section>;
    };
    const renderLayouts = [{ kind: "layout", keep: true, render: Shell }];
    const locationOf = (name: string) => ({
      href: `/en/${name}`,
      pathname: `/en/${name}`,
      params: {},
      searchParams: {},
      entryId: name,
      pathRoute: {
        path: `/:lang/${name}`,
        pageState: client.defaultPageState,
        renderRootLayouts: [],
        renderLayouts,
        renderPage: { kind: "page", isAsync: true, render: async () => <Reader name={name} /> },
      },
    });
    const [chat, work] = [locationOf("chat"), locationOf("work")];
    const stackOn = (current: typeof chat) =>
      [chat, work].map((location) => entryOf(location, location === current ? "current" : "cached"));
    const frame = await mountAsync(<Frame entries={[entryOf(chat, "current")]} state={{ location: chat }} />);
    await waitFor(() => draws.chat === 1);

    for (const current of [work, chat, work]) {
      turn(stackOn(current), { location: current });
      await waitFor(() => draws.work === 1);
    }

    expect(draws).toEqual({ chat: 1, work: 1 });
    expect(paths.at(-1)).toBe("/en/work");
    expect(new Set(paths)).toEqual(new Set(["/en/chat", "/en/work"]));
    frame.unmount();
  });
});
