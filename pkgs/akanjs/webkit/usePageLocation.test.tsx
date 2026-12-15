import "../test/registerDom";
import { beforeAll, describe, expect, test } from "bun:test";
import type { Location } from "akanjs/client";
import { act, memo, useState } from "react";
import { PendingNavigation } from "../client/pendingNavigation";
import { writeRscRoutePatch } from "../client/rscRoutePatch";
import { mountAsync, setTestEnv } from "../ui/testHelpers.fixture";

let ClientPathWrapper: typeof import("../ui/System/Client").ClientPathWrapper;
let usePageLocation: typeof import("./usePageLocation").usePageLocation;
let setState: (state: Record<string, unknown>) => void;
let usePathCtx: typeof import("akanjs/client").usePathCtx;

beforeAll(async () => {
  setTestEnv("pagelocationtest");
  const { st } = await import("akanjs/store");
  setState = (state) => (st as unknown as { set: (state: Record<string, unknown>) => void }).set(state);
  ({ ClientPathWrapper } = await import("../ui/System/Client"));
  ({ usePageLocation } = await import("./usePageLocation"));
  ({ usePathCtx } = await import("akanjs/client"));
});

const Probe = () => {
  const { pathname, params, searchParams } = usePageLocation();
  return <p>{JSON.stringify({ pathname, params, searchParams })}</p>;
};
const shown = (container: HTMLElement) => JSON.parse(container.textContent ?? "{}");

describe("usePageLocation", () => {
  test("follows the router's query on an SSR page, keeping the pathname and route params its wrapper was given", async () => {
    setState({ pathname: "/admin", searchParams: { topMenu: "account" } });
    const { container, unmount } = await mountAsync(
      <ClientPathWrapper
        initialPathname="/en/admin"
        initialPath="/admin"
        initialParams={{ lang: "en" }}
        initialSearch="?topMenu=account"
      >
        <Probe />
      </ClientPathWrapper>,
    );

    expect(shown(container)).toEqual({
      pathname: "/en/admin",
      params: { lang: "en" },
      searchParams: { topMenu: "account" },
    });
    await act(async () => {
      setState({ searchParams: { topMenu: "account", action: "view", modelId: "a" } });
    });
    expect(shown(container).searchParams).toEqual({ topMenu: "account", action: "view", modelId: "a" });
    unmount();
  });

  test("an SSR page keeps the query it was drawn with while a navigation loads, the store holding the next one", async () => {
    setState({ pathname: "/en/cloud", searchParams: { root: "home", path: "nav-a" } });
    let commit: (search: string) => void = () => undefined;
    const Shell = () => {
      const [search, setSearch] = useState("?root=home&path=nav-a");
      commit = setSearch;
      return (
        <ClientPathWrapper
          initialPathname="/en/cloud"
          initialPath="/cloud"
          initialParams={{ lang: "en" }}
          initialSearch={search}
        >
          <Probe />
        </ClientPathWrapper>
      );
    };
    const { container, unmount } = await mountAsync(<Shell />);

    let pending: ReturnType<typeof PendingNavigation.begin> | undefined;
    await act(async () => {
      setState({ searchParams: { talk: "closed" } });
      pending = PendingNavigation.begin("http://localhost/en/cloud?talk=closed");
    });
    expect(shown(container).searchParams).toEqual({ root: "home", path: "nav-a" });

    await act(async () => {
      commit("?talk=closed");
      if (pending) PendingNavigation.end(pending);
    });
    expect(shown(container).searchParams).toEqual({ talk: "closed" });

    await act(async () => {
      setState({ searchParams: { talk: "closed", view: "a" } });
    });
    expect(shown(container).searchParams).toEqual({ talk: "closed", view: "a" });
    unmount();
    setState({ pathname: "/", params: {}, searchParams: {} });
  });

  test("reads a CSR page's own location, not the one on screen", async () => {
    setState({ pathname: "/en/other", searchParams: { tab: "on-screen" } });
    const location = {
      href: "http://localhost/en/admin?tab=own",
      pathname: "/en/admin",
      search: "?tab=own",
      params: { lang: "en" },
      searchParams: { tab: "own" },
      hash: "",
      pathRoute: {
        path: "/admin",
        pathSegments: ["admin"],
        renderPage: { render: () => null },
        pageState: {},
        renderRootLayouts: [],
        renderLayouts: [],
      },
    } as unknown as Location;
    const { container, unmount } = await mountAsync(
      <ClientPathWrapper location={location} pageType="prev">
        <Probe />
      </ClientPathWrapper>,
    );

    expect(shown(container)).toEqual({
      pathname: "/en/admin",
      params: { lang: "en" },
      searchParams: { tab: "own" },
    });
    unmount();
    setState({ pathname: "/", searchParams: {} });
  });

  test("a write to the location on screen redraws no reader of a page that does not follow it", async () => {
    const location = {
      href: "http://localhost/en/admin?tab=own",
      pathname: "/en/admin",
      search: "?tab=own",
      params: { lang: "en" },
      searchParams: { tab: "own" },
      hash: "",
      pathRoute: {
        path: "/admin",
        pathSegments: ["admin"],
        renderPage: { render: () => null },
        pageState: {},
        renderRootLayouts: [],
        renderLayouts: [],
      },
    } as unknown as Location;
    let readerRenders = 0;
    const Reader = memo(() => {
      readerRenders += 1;
      usePageLocation();
      return null;
    });
    const { unmount } = await mountAsync(
      <ClientPathWrapper location={location} pageType="prev">
        <Reader />
      </ClientPathWrapper>,
    );
    const before = readerRenders;
    await act(async () => {
      setState({ pathname: "/en/other", params: { lang: "en", id: "1" }, searchParams: { tab: "on-screen" } });
    });
    expect(readerRenders).toBe(before);
    unmount();
    setState({ pathname: "/", params: {}, searchParams: {} });
  });

  test("an SSR page's layouts read the page a partial commit put under them, until the next full commit", async () => {
    const RouteProbe = () => {
      const { location } = usePathCtx();
      return (
        <p>{JSON.stringify({ path: location.pathRoute.path, pathname: location.pathname, search: location.search })}</p>
      );
    };
    const { container, unmount } = await mountAsync(
      <ClientPathWrapper initialPathname="/en/docs/intro" initialPath="/docs/intro" initialParams={{ lang: "en" }}>
        <RouteProbe />
      </ClientPathWrapper>,
    );
    expect(shown(container)).toEqual({ path: "/docs/intro", pathname: "/en/docs/intro", search: "" });

    await act(async () => {
      writeRscRoutePatch({ href: "/en/docs/routing?tab=2", head: { version: 1, nodes: [] } });
    });
    expect(shown(container)).toEqual({ path: "/docs/routing", pathname: "/en/docs/routing", search: "tab=2" });

    await act(async () => {
      writeRscRoutePatch(null);
    });
    expect(shown(container).path).toBe("/docs/intro");
    unmount();
  });

  test("a frame that redraws around the same page, as it does while the keys move, leaves the page's readers alone", async () => {
    const location = {
      href: "http://localhost/en/chat",
      pathname: "/en/chat",
      search: "",
      params: { lang: "en" },
      searchParams: {},
      hash: "",
      pathRoute: {
        path: "/chat",
        pathSegments: ["chat"],
        renderPage: { render: () => null },
        pageState: {},
        renderRootLayouts: [],
        renderLayouts: [],
      },
    } as unknown as Location;
    let readerRenders = 0;
    const Reader = memo(() => {
      readerRenders += 1;
      usePathCtx();
      return null;
    });
    let redraw: () => void = () => undefined;
    const Frame = () => {
      const [count, setCount] = useState(0);
      redraw = () => setCount((value) => value + 1);
      return (
        <ClientPathWrapper location={location} pageType="current" style={{ paddingBottom: count }}>
          <Reader />
        </ClientPathWrapper>
      );
    };
    const { unmount } = await mountAsync(<Frame />);
    const before = readerRenders;
    await act(async () => redraw());
    await act(async () => redraw());
    expect(readerRenders).toBe(before);
    unmount();
  });

  test("a page cached off screen and brought back leaves its readers alone until what they read changes", async () => {
    const locationOf = (href: string) =>
      ({
        href: `http://localhost/en/home${href}`,
        pathname: "/en/home",
        search: href,
        params: { lang: "en" },
        searchParams: {},
        hash: "",
        entryId: "e1",
        pathRoute: { ...pathRoute },
      }) as unknown as Location;
    const pathRoute = {
      path: "/home",
      pathSegments: ["home"],
      renderPage: { render: () => null },
      pageState: {},
      renderRootLayouts: [],
      renderLayouts: [],
    };
    let readerRenders = 0;
    const Reader = memo(() => {
      readerRenders += 1;
      usePathCtx();
      return null;
    });
    let show: (next: { location: Location; isCached: boolean }) => void = () => undefined;
    const Frame = () => {
      const [state, setState] = useState({ location: locationOf(""), isCached: false });
      show = setState;
      return (
        <ClientPathWrapper
          location={state.location}
          pageType={state.isCached ? "cached" : "current"}
          activity={state.isCached ? "hidden" : "current"}
        >
          <Reader />
        </ClientPathWrapper>
      );
    };
    const { unmount } = await mountAsync(<Frame />);
    const before = readerRenders;
    await act(async () => show({ location: locationOf(""), isCached: true }));
    await act(async () => show({ location: locationOf(""), isCached: false }));
    expect(readerRenders).toBe(before);
    await act(async () => show({ location: locationOf("?peek=ticket:1"), isCached: false }));
    expect(readerRenders).toBe(before + 1);
    unmount();
  });
});
