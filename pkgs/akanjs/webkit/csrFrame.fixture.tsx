import "../test/registerDom";
import { afterAll, afterEach, jest } from "bun:test";
import type {
  CsrContextType,
  Head,
  PageConfig,
  PathRoute,
  RouteGuide,
  RouteRender,
  TransitionType,
} from "akanjs/client";
import { act, Activity, type ReactNode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { setTestEnv } from "../ui/testHelpers.fixture";

export interface Screen {
  segment: string;
  /** A segment under it that names a param, which the page declares: `/room/:id`. */
  param?: string;
  transition?: TransitionType;
  /** Takes what the page declares, its `search` name. */
  guard?: (args: never) => void | Promise<void>;
  /** Runs in the page's own render, before it draws. */
  body?: () => unknown;
  /** The page's own render, in place of its name. */
  draw?: (args: never) => ReactNode | Promise<ReactNode>;
  /** A layout over it, which waits for this and draws what it answers. */
  layout?: () => Promise<unknown>;
  /** A layout over the page that draws at once, as most do: what it wraps the page in. */
  wrap?: (page: ReactNode) => ReactNode;
  /** The guard of a layout over the page, which reads nothing of the address. */
  layoutGuard?: () => void | Promise<void>;
  /** A layout that keeps, over every page given the same one. */
  kept?: { guard?: () => void | Promise<void>; load?: () => Promise<void> };
  head?: Head | ((args: never) => Head | Promise<Head>);
  /** A query name the page declares, which its head and its render read. */
  search?: string;
  cache?: boolean;
  gesture?: boolean;
  sync?: boolean;
  drawsAfterMs?: number;
  loading?: () => ReactNode;
  /** Resolved as the route table does, again at each width `turnTo` gives the window; read before the plain ones. */
  config?: PageConfig;
  /** Under the one layout that keeps, which every such page shares. */
  isKept?: boolean;
  /** Layouts over it as the route table holds them, above all others. */
  layouts?: object[];
}

interface FrameOption {
  /** Puts the page left in place to sleep, as the app does. */
  sleeps?: boolean;
  tabBarOn?: string;
  /** Per segment, the one a deep link lays under it. */
  stackOn?: { [segment: string]: string };
  /** Draws the stack in place of the frame's own containers, in the document, and hands the router over itself. */
  draws?: (values: CsrContextType) => ReactNode;
}

/** The CSR page stack under the real router, drawn as `CSR.Wrapper` draws it, on a clock the test moves. */
export const loadCsrFrame = async () => {
  //? Before the imports: react-spring keeps the requestAnimationFrame it finds as it loads.
  jest.useFakeTimers();
  setTestEnv("csrvaluestest");
  const { useCsrValues } = await import("./useCsrValues");
  const { RenderLayer } = await import("./RenderLayer");
  const { CsrPageBoundary } = await import("./CsrPageBoundary");
  const { CsrPendingNavigation } = await import("./csrPendingNavigation");
  const { CsrSlide } = await import("./csrSlide");
  const client = await import("akanjs/client");
  const { defaultPageState } = client;
  const keptLayout = {
    kind: "layout",
    keep: true,
    render: ({ children }: { children: ReactNode }) => <section>{children}</section>,
  };
  const sent = { jwt: null as string | null };
  client.registerClientRuntime({
    fetch: {
      instance: sent,
      setJwt: (jwt: string | null) => {
        sent.jwt = jwt;
      },
      setOrigin: () => undefined,
    },
  } as never);

  const pathRouteOf = (
    segment: string,
    transition: TransitionType = "none",
    cache = false,
    gesture = defaultPageState.gesture,
    param?: string,
  ): PathRoute =>
    ({
      path: `/:lang/${segment}${param ? `/:${param}` : ""}`,
      pathSegments: ["/", "/:lang", `/${segment}`, ...(param ? [`/:${param}`] : [])],
      pageState: { ...defaultPageState, transition, cache, gesture },
      renderPage: {},
      renderRootLayouts: [],
      renderLayouts: [],
    }) as unknown as PathRoute;

  const guideOf = (pathRoutes: PathRoute[]): RouteGuide => {
    const children = Object.fromEntries(
      pathRoutes.map((pathRoute) => {
        const [, , segment, param] = pathRoute.pathSegments;
        if (!param) return [segment, { pathSegment: segment, pathRoute, children: {} }];
        const children = { [param]: { pathSegment: param, pathRoute, children: {} } };
        return [segment, { pathSegment: segment, children }];
      }),
    );
    return { pathSegment: "/", children: { "/:lang": { pathSegment: "/:lang", children } } };
  };

  const layoutRenderOf = (load: () => Promise<unknown>) => ({
    kind: "layout",
    isAsync: true,
    paramNames: ["lang"],
    render: async ({ children }: { children: ReactNode }) => {
      const words = (await load()) as ReactNode;
      return (
        <section>
          {words}
          {children}
        </section>
      );
    },
  });

  const wrappingLayoutOf = (wrap: (page: ReactNode) => ReactNode) => ({
    kind: "layout",
    isDrawn: true,
    render: ({ children }: { children: ReactNode }) => wrap(children),
  });

  const guardedLayoutOf = (guard: () => void | Promise<void>) => {
    const mod = client
      .layout()
      .guard(guard)
      .render(({ children }) => <section>{children}</section>)
      .toRouteModule();
    return { kind: "layout", isAsync: true, render: mod.default, guard: mod.guard };
  };

  const keptLayouts = new Map<Screen["kept"], unknown>();
  const keptLayoutOf = (kept: NonNullable<Screen["kept"]>) => {
    const { guard, load = async () => undefined } = kept;
    if (!keptLayouts.has(kept)) keptLayouts.set(kept, { ...layoutRenderOf(load), guard, keep: true });
    return keptLayouts.get(kept);
  };

  const screenRouteOf = ({
    segment,
    param,
    transition = "none",
    guard,
    body,
    draw,
    layout,
    wrap,
    layoutGuard,
    kept,
    head,
    search,
    cache,
    gesture,
    sync,
    drawsAfterMs,
    loading,
    isKept,
    layouts = [],
  }: Screen): PathRoute => {
    const view = () => <main>{segment}</main>;
    if (sync)
      return {
        ...pathRouteOf(segment, transition, cache, gesture, param),
        renderPage: { kind: "page", render: draw ?? view, guard },
      } as never;
    const slowView = async () => {
      await new Promise((resolve) => setTimeout(resolve, drawsAfterMs));
      body?.();
      return view();
    };
    const drawn = (draw ?? (drawsAfterMs || body ? slowView : view)) as () => ReactNode;
    const page = (param ? client.page().param(param, String) : client.page()) as ReturnType<typeof client.page>;
    const chain = (search ? page.search(search, String) : page) as ReturnType<typeof client.page>;
    const mod = (guard ? chain.guard(guard as () => void) : chain)
      .head(head as never)
      .render(drawn)
      .toRouteModule();
    return {
      ...pathRouteOf(segment, transition, cache, gesture, param),
      renderPage: {
        kind: "page",
        isAsync: true,
        render: mod.default,
        guard: mod.guard,
        Loading: loading,
        resolveHead: mod.generateHead ?? (() => mod.head),
      },
      renderLayouts: [
        ...layouts,
        ...(isKept ? [keptLayout] : []),
        ...(kept ? [keptLayoutOf(kept)] : []),
        ...(wrap ? [wrappingLayoutOf(wrap)] : []),
        ...(layoutGuard ? [guardedLayoutOf(layoutGuard)] : []),
        ...(layout ? [layoutRenderOf(layout)] : []),
      ],
    } as unknown as PathRoute;
  };

  const notFoundRouteOf = (pathname: string) =>
    ({
      ...pathRouteOf("*"),
      renderPage: { kind: "page", isAsync: true, render: async () => <main>{`missing ${pathname}`}</main> },
    }) as unknown as PathRoute;

  const isDrawnLayout = (render: RouteRender & { isDrawn?: boolean }) => !!render.isAsync || !!render.isDrawn;

  let unmountFrame: (() => void) | null = null;

  //? Draws each stack entry's page through RenderLayer as CSR.tsx does, so a pending page's guard runs and moves the router.
  const mountFrame = (path: string, screens: Screen[], { tabBarOn, stackOn = {}, draws, sleeps = false }: FrameOption = {}) => {
    (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL(`http://localhost${path}`);
    const tabLayout = { render: () => null };
    const drawnRoutes = screens
      .map(screenRouteOf)
      .map((pathRoute) =>
        tabBarOn ? ({ ...pathRoute, renderLayouts: [tabLayout] } as unknown as PathRoute) : pathRoute,
      );
    const routesAt = (width: number) =>
      drawnRoutes.map((pathRoute, idx) => {
        const { config } = screens[idx];
        if (!config) return pathRoute;
        const safeArea = { top: 0, bottom: 0 };
        const resolved = { configChain: [config], path: pathRoute.path, platform: "web", deviceSafeArea: safeArea };
        return {
          ...pathRoute,
          pageConfigChain: [config],
          pageState: client.resolvePageState({ ...resolved, width }),
        };
      });
    const pathRoutes = routesAt(window.innerWidth);
    const routeGuide = guideOf(pathRoutes);
    const routeManifest = {
      routes: pathRoutes.map((pathRoute) => pathRoute.path),
      stackOn: Object.fromEntries(Object.entries(stackOn).map(([over, under]) => [`/:lang/${over}`, `/${under}`])),
    };
    const langGuide = routeGuide.children["/:lang"];
    if (langGuide) langGuide.notFoundRouteOf = notFoundRouteOf;
    const seen: { latest?: CsrContextType; shown: string[] } = { shown: [] };
    let turn: (routes: { routeGuide: RouteGuide; pathRoutes: PathRoute[] }) => void = () => undefined;
    const Frame = () => {
      const [routes, setRoutes] = useState({ routeGuide, pathRoutes });
      turn = setRoutes;
      const values = useCsrValues(routes.routeGuide, routes.pathRoutes);
      seen.latest = values;
      //? As CSR.Wrapper, which draws the stack once the router is initialized: a first page's guard then moves this frame.
      const [isLoaded, setIsLoaded] = useState(false);
      useEffect(() => {
        if (draws) return;
        const canGoBack = () => values.history.current.idx > 0;
        client.router.init({ type: "csr", lang: "en", routeManifest, router: { ...values.router, canGoBack } });
        setIsLoaded(true);
      }, []);
      useEffect(() => void seen.shown.push(values.location.pathname), [values.location.pathname]);
      //? What `Layout.BottomTab` registers: every page under its layout then reads `cache` in its resolved page state.
      useEffect(() => {
        if (!tabBarOn) return;
        return values.registerFrameSlot(`/:lang/${tabBarOn}`, {
          type: "bottomInset",
          scope: "layout",
          source: "bottomTab",
          cache: true,
          height: 64,
        });
      }, []);
      if (draws) return draws(values);
      if (!isLoaded) return null;
      return values.stackEntries.map(({ key, location, pageType, isAhead }) => {
        //? As `CSR.tsx` decides it: the page a switch in place left sleeps once the switch is over.
        const isLeftInPlace =
          pageType === "prev" &&
          CsrSlide.motionOf(values.location) === "none" &&
          (values.phase === "idle" || (!!values.pendingLocation && CsrSlide.comesInPlace(values.pendingLocation)));
        const activity = pageType === "cached" || (sleeps && isLeftInPlace) ? "hidden" : pageType;
        return (
          <Activity key={key} mode={activity === "hidden" ? "hidden" : "visible"}>
            <div data-page-type={pageType} inert={pageType !== "current"}>
              <client.pageActivityContext.Provider value={{ activity, focused: activity === "current" }}>
                <client.pathContext.Provider value={{ location, pageKey: key } as never}>
                  <CsrPageBoundary location={location} isWanted={activity === "current" || activity === "pending"}>
                    <RenderLayer
                      renders={[
                        ...location.pathRoute.renderLayouts.filter(isDrawnLayout),
                        location.pathRoute.renderPage,
                      ]}
                      index={0}
                      params={location.params}
                      searchParams={location.searchParams}
                      isAhead={isAhead}
                    />
                  </CsrPageBoundary>
                </client.pathContext.Provider>
              </client.pageActivityContext.Provider>
            </div>
          </Activity>
        );
      });
    };
    const container = document.createElement("div");
    if (draws) document.body.append(container);
    const root = createRoot(container);
    act(() => root.render(<Frame />));
    unmountFrame = () => {
      act(() => root.unmount());
      container.remove();
    };
    const page = () => container.querySelector<HTMLElement>('[data-page-type="current"]');
    return {
      seen,
      container,
      /** What the route table does when the window crosses a breakpoint. */
      turnTo: (width: number) => {
        const turned = routesAt(width);
        const turnedGuide = guideOf(turned);
        if (turnedGuide.children["/:lang"]) turnedGuide.children["/:lang"].notFoundRouteOf = notFoundRouteOf;
        act(() => turn({ routeGuide: turnedGuide, pathRoutes: turned }));
      },
      /** The pages a Back leads through, the one on screen last. */
      stack: () => {
        const { locations, idx } = (seen.latest as CsrContextType).history.current;
        return locations.slice(0, idx + 1).map(({ pathname }) => pathname);
      },
      /** What the page in front draws; the container's own text holds the pages kept behind it too. */
      text: () => page()?.textContent ?? "",
      isErrorShown: () => !!page()?.querySelector('[role="alert"]'),
    };
  };

  const elapse = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));

  //? `act` holds every render until it returns, so a page drawn ahead reports drawn only between two waits.
  const drawnWithin = async (ms: number) => {
    for (let waited = 0; waited < ms; waited += 25) await elapse(25);
  };

  const close = async () => {
    unmountFrame?.();
    unmountFrame = null;
    //? What a timer started settles in one of its own.
    for (let turn = 0; turn < 3; turn++) await jest.runOnlyPendingTimersAsync();
    CsrPendingNavigation.end();
    //? A test ending on the path the next one opens on would hand it its stack, as a reload does.
    sessionStorage.clear();
    //? A guard still awaiting when its frame unmounts would otherwise redirect the next test's frame.
    const nowhere = () => undefined;
    client.router.init({
      type: "csr",
      lang: "en",
      router: { push: nowhere, replace: nowhere, back: nowhere, refresh: nowhere },
    });
  };
  return { client, useCsrValues, defaultPageState, pathRouteOf, guideOf, mountFrame, elapse, drawnWithin, close };
};

export type CsrFrame = Awaited<ReturnType<typeof loadCsrFrame>>;

/** Loads the frame for a test file, closing each test's page and handing the real clock back after the last one. */
export const csrFrameOf = (load: (frame: CsrFrame) => void) => {
  let frame: CsrFrame | null = null;
  afterEach(async () => await frame?.close());
  afterAll(() => void jest.useRealTimers());
  return async () => {
    frame = await loadCsrFrame();
    load(frame);
  };
};
