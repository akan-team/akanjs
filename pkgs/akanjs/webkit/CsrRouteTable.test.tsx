import { afterEach, describe, expect, test } from "bun:test";
import { type Device, layout as layoutChain, page as pageChain, type PathRoute, type RouteRender } from "akanjs/client";
import type { ReactElement, ReactNode } from "react";
import { RouteTreeBuilder } from "../server/worker/routeTreeBuilder";
import { until } from "../test/until";
import { type CsrRouteContext, CsrRouteTable } from "./CsrRouteTable";

const device = { info: { platform: "web" }, topSafeArea: 0, bottomSafeArea: 0 } as unknown as Device;
const rootBoundary = (label: string) => async () => ({ default: () => label });
const layout = (label: string) => async () => ({ default: layoutChain().render(() => label) });
const page = (label: string) => async () => ({ default: pageChain().render(() => label) });
const overrides = (label: string) => async () => ({ default: Object.assign(() => null, { label }) });
const originalBasePaths = process.env.AKAN_PUBLIC_BASE_PATHS;

//? A layout is named by what its render returns: SSR wraps each module in a lazy render, CSR holds the module's own,
//? and an overrides render is the wrapper's element on the server, the wrapper itself in CSR.
const labelsOf = async (renders: RouteRender[]) =>
  await Promise.all(
    renders.map(async (render) => {
      const result = (await (render.render as (props: unknown) => unknown)({
        params: {},
        searchParams: {},
        children: null,
      })) as string | { type?: { label?: string } } | null;
      if (typeof result === "string") return result;
      return result?.type?.label ?? (render.render as { label?: string }).label ?? String(result);
    }),
  );
const layeringOf = async (routes: PathRoute[]) =>
  Object.fromEntries(
    await Promise.all(
      routes.map(
        async (route) =>
          [
            route.path,
            { root: await labelsOf(route.renderRootLayouts), layouts: await labelsOf(route.renderLayouts) },
          ] as const,
      ),
    ),
  );
const bothSides = async (
  context: CsrRouteContext,
  { basePaths, current }: { basePaths?: string[]; current?: string } = {},
) => {
  process.env.AKAN_PUBLIC_BASE_PATHS = basePaths?.join(",") ?? "";
  const csr = await CsrRouteTable.boot(context, { device, basePaths: basePaths ?? null, currentBasePath: current });
  const csrLayering = await layeringOf(csr.snapshot().pathRoutes);
  const ssrLayering = await layeringOf(
    new RouteTreeBuilder(context as never).build().filter((route) => route.path in csrLayering),
  );
  return { ssr: ssrLayering, csr: csrLayering };
};

afterEach(() => {
  process.env.AKAN_PUBLIC_BASE_PATHS = originalBasePaths;
});

describe("CsrRouteTable lays out a page as the SSR route tree does", () => {
  test("an app whose root layout sits in a route group (page/(app)/_layout.tsx)", async () => {
    const { ssr, csr } = await bothSides({
      "./(app)/__root_layout.tsx": rootBoundary("app-root"),
      "./(app)/(public)/_layout.tsx": layout("public"),
      "./(app)/(public)/_index.tsx": page("index"),
      "./(app)/(public)/dashboard.tsx": page("dashboard"),
      "./(app)/(public)/mission/__root_layout.tsx": rootBoundary("mission"),
      "./(app)/(public)/mission/_index.tsx": page("mission"),
    });
    expect(csr).toEqual(ssr);
    //? In CSR the root layout's provider renders pages in a frame of its own and hides what it wraps: a layout that
    //? wraps pages (a lock screen, a nav) must be a page layout, and so must a nested root boundary.
    expect(csr["/:lang/dashboard"]).toEqual({ root: ["app-root"], layouts: ["public"] });
    expect(csr["/:lang/mission"]).toEqual({ root: ["app-root"], layouts: ["public", "mission"] });
  });

  test("an overrides manifest above a grouped root layout stays outside it", async () => {
    const { ssr, csr } = await bothSides({
      "./_overrides.tsx": overrides("overrides"),
      "./(app)/__root_layout.tsx": rootBoundary("app-root"),
      "./(app)/(public)/_layout.tsx": layout("public"),
      "./(app)/(public)/dashboard.tsx": page("dashboard"),
    });
    expect(csr).toEqual(ssr);
    expect(csr["/:lang/dashboard"]).toEqual({ root: ["overrides", "app-root"], layouts: ["public"] });
  });

  test("an app whose root layout is page/_layout.tsx, with a grouped root boundary under it", async () => {
    const { ssr, csr } = await bothSides({
      "./__root_layout.tsx": rootBoundary("root"),
      "./(tab)/__root_layout.tsx": rootBoundary("tab"),
      "./(tab)/explore.tsx": page("explore"),
      "./detail/_layout.tsx": layout("detail"),
      "./detail/_index.tsx": page("detail"),
      "./_index.tsx": page("index"),
    });
    expect(csr).toEqual(ssr);
    expect(csr["/:lang/explore"]).toEqual({ root: ["root"], layouts: ["tab"] });
    expect(csr["/:lang/detail"]).toEqual({ root: ["root"], layouts: ["detail"] });
  });

  test("a basePath's own root layout, with the other basePath's pages left out", async () => {
    const { ssr, csr } = await bothSides(
      {
        "./admin/__root_layout.tsx": rootBoundary("admin-root"),
        "./admin/users.tsx": page("users"),
        "./admin/settings/_layout.tsx": layout("settings"),
        "./admin/settings/_index.tsx": page("settings"),
        "./shop/__root_layout.tsx": rootBoundary("shop-root"),
        "./shop/cart.tsx": page("cart"),
      },
      { basePaths: ["admin", "shop"], current: "admin" },
    );
    expect(csr).toEqual(ssr);
    expect(Object.keys(csr).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))).toEqual([
      "/:lang/admin/settings",
      "/:lang/admin/users",
    ]);
    expect(csr["/:lang/admin/settings"]).toEqual({ root: ["admin-root"], layouts: ["settings"] });
  });

  test("routes a lib syncs in under (libs)/(<lib>) keep the app's root layout", async () => {
    const { ssr, csr } = await bothSides({
      "./__root_layout.tsx": rootBoundary("root"),
      "./(libs)/(shared)/login/_index.tsx": page("login"),
      "./(libs)/(shared)/oauth/consent.tsx": page("consent"),
      "./_index.tsx": page("index"),
    });
    expect(csr).toEqual(ssr);
    expect(csr["/:lang/login"]).toEqual({ root: ["root"], layouts: [] });
    expect(csr["/:lang/oauth/consent"]).toEqual({ root: ["root"], layouts: [] });
  });
});

describe("CsrRouteTable's not-found routes", () => {
  const props = { params: { lang: "en" }, searchParams: {}, children: null } as never;
  const passThrough = ({ children }: { children: ReactNode }) => children;

  test("a path no page matches draws the deepest .notFound() above it, after the guards of the layouts below it", async () => {
    const asked: string[] = [];
    const table = await CsrRouteTable.boot(
      {
        "./__root_layout.tsx": rootBoundary("root"),
        "./org/_layout.tsx": async () => ({
          default: layoutChain()
            .notFound(({ pathname }) => `no ${pathname}`)
            .render(passThrough),
        }),
        "./org/settings/_layout.tsx": async () => ({
          default: layoutChain()
            .guard(() => void asked.push("settings"))
            .render(passThrough),
        }),
        "./org/settings/_index.tsx": page("settings"),
      },
      { device, basePaths: null },
    );
    const settings = table.snapshot().routeGuide.children["/:lang"]?.children["/org"]?.children["/settings"];
    const route = settings?.notFoundRouteOf?.("/en/org/settings/missing");
    if (!route) throw new Error("the settings layout has no not-found route");

    expect(route.path).toBe("/:lang/org/settings/*");
    expect(route.notFound).toBe(true);
    expect(await labelsOf(route.renderRootLayouts)).toEqual(["root"]);
    expect(route.renderLayouts.map((render) => !!render.NotFound)).toEqual([true]);
    expect(route.pageState.cache).toBe(false);
    await route.renderPage.guard?.(props);
    expect(asked).toEqual(["settings"]);
    expect(await (route.renderPage.render as (props: never) => unknown)(props)).toBe("no /en/org/settings/missing");
  });

  test("with no .notFound() above it, the default page draws under the root layouts alone", async () => {
    const table = await CsrRouteTable.boot(
      {
        "./__root_layout.tsx": rootBoundary("root"),
        "./admin/_layout.tsx": layout("admin"),
        "./admin/users.tsx": page("users"),
      },
      { device, basePaths: null },
    );
    const route = table.snapshot().routeGuide.children["/:lang"]?.children["/admin"]?.notFoundRouteOf?.("/en/admin/x");
    if (!route) throw new Error("the admin layout has no not-found route");
    const drawn = (await (route.renderPage.render as (props: never) => unknown)(props)) as ReactElement<{
      pathname: string;
    }>;

    expect(await labelsOf(route.renderRootLayouts)).toEqual(["root"]);
    expect(route.renderLayouts).toEqual([]);
    expect(drawn.props.pathname).toBe("/en/admin/x");
  });
});

describe("CsrRouteTable as the window resizes", () => {
  const context: CsrRouteContext = {
    "./__root_layout.tsx": rootBoundary("root"),
    "./trips.tsx": async () => ({
      default: pageChain()
        .config({ topInset: { base: 48, lg: 64 } })
        .render(() => "trips"),
    }),
    "./chat.tsx": async () => ({
      default: pageChain()
        .config({ transition: { base: "stack", lg: "none" }, gesture: true })
        .render(() => "chat"),
    }),
    "./work/_layout.tsx": async () => ({
      default: layoutChain()
        .config({ transition: { base: "stack", lg: "none" } })
        .render(({ children }: { children: ReactNode }) => children),
    }),
    "./about.tsx": page("about"),
  };
  const resizeListeners = new Set<() => void>();
  const originalWindow = globalThis.window;
  const installWindow = (innerWidth: number) => {
    const window = {
      innerWidth,
      addEventListener: (type: string, listener: () => void) => type === "resize" && resizeListeners.add(listener),
      removeEventListener: (type: string, listener: () => void) =>
        type === "resize" && resizeListeners.delete(listener),
    };
    Object.defineProperty(globalThis, "window", { value: window, configurable: true });
    return window;
  };
  const resizeTo = (window: { innerWidth: number }, innerWidth: number) => {
    window.innerWidth = innerWidth;
    for (const listener of resizeListeners) listener();
  };
  afterEach(() => {
    resizeListeners.clear();
    Object.defineProperty(globalThis, "window", { value: originalWindow, configurable: true });
  });

  test("resolves a responsive inset again when the width crosses a breakpoint, and only then", async () => {
    const window = installWindow(375);
    const table = await CsrRouteTable.boot(context, { device, basePaths: null });
    const stateOf = (path: string) => table.snapshot().pathRoutes.find((route) => route.path.endsWith(path))?.pageState;
    const guided = () => table.snapshot().routeGuide.children["/:lang"]?.children["/trips"]?.pathRoute?.pageState;
    let published = 0;
    const unsubscribe = table.subscribe(() => {
      published += 1;
    });
    const about = table.snapshot().pathRoutes.find((route) => route.path.endsWith("/about"));
    expect(stateOf("/trips")?.topInset).toBe(48);

    resizeTo(window, 1100);
    expect(stateOf("/trips")?.topInset).toBe(64);
    expect(guided()?.topInset).toBe(64);
    expect(table.snapshot().pathRoutes.find((route) => route.path.endsWith("/about"))).toBe(about);
    expect(published).toBe(1);

    resizeTo(window, 1300);
    expect(published).toBe(1);

    resizeTo(window, 800);
    expect(stateOf("/trips")?.topInset).toBe(48);
    expect(published).toBe(2);

    unsubscribe();
    expect(resizeListeners.size).toBe(0);
  });

  test("resolves a transition by width again, and the swipe back with it", async () => {
    const window = installWindow(375);
    const table = await CsrRouteTable.boot(context, { device, basePaths: null });
    table.subscribe(() => undefined);
    const chat = () => table.snapshot().pathRoutes.find((route) => route.path.endsWith("/chat"))?.pageState;
    expect(chat()).toMatchObject({ transition: "stack", gesture: true });
    resizeTo(window, 1100);
    expect(chat()).toMatchObject({ transition: "none", gesture: false });
    resizeTo(window, 700);
    expect(chat()).toMatchObject({ transition: "stack", gesture: true });
  });

  test("a path no page matches takes its layouts' state at the width it is opened at", async () => {
    const window = installWindow(375);
    const table = await CsrRouteTable.boot(context, { device, basePaths: null });
    table.subscribe(() => undefined);
    const missing = () =>
      table.snapshot().routeGuide.children["/:lang"]?.children["/work"]?.notFoundRouteOf?.("/en/work/x")?.pageState;
    expect(missing()?.transition).toBe("stack");
    resizeTo(window, 1100);
    expect(missing()?.transition).toBe("none");
  });

  test("follows the space Chrome on Android gives the gesture bar while its address bar is away", async () => {
    const window = installWindow(411);
    const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
    let gestureBar = 24;
    let tellSafeArea = () => undefined as void;
    const probe = () => ({ style: {}, remove: () => undefined });
    Object.defineProperty(globalThis, "document", {
      value: { documentElement: { appendChild: () => undefined }, createElement: probe },
      configurable: true,
    });
    Object.assign(window, {
      getComputedStyle: () => ({ top: "0px", bottom: `${gestureBar}px`, getPropertyValue: () => "" }),
    });
    const originalObserver = globalThis.ResizeObserver;
    class FakeResizeObserver {
      constructor(tell: () => void) {
        tellSafeArea = tell;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    Object.assign(globalThis, { ResizeObserver: FakeResizeObserver });
    try {
      const table = await CsrRouteTable.boot(
        {
          ...context,
          "./tabs.tsx": async () => ({
            default: pageChain()
              .config({ safeArea: true, bottomInset: 64 })
              .render(() => "tabs"),
          }),
        },
        { device, basePaths: null },
      );
      let published = 0;
      table.subscribe(() => {
        published += 1;
      });
      const routeOf = (path: string) => table.snapshot().pathRoutes.find((route) => route.path.endsWith(path));
      const about = routeOf("/about");
      expect(routeOf("/tabs")?.pageState.bottomSafeArea).toBe(24);
      for (gestureBar of [16, 8, 0]) tellSafeArea();
      await until(() => published > 0);
      expect(routeOf("/tabs")?.pageState.bottomSafeArea).toBe(0);
      expect(published).toBe(1);

      gestureBar = 24;
      resizeTo(window, 411);
      expect(routeOf("/tabs")?.pageState).toMatchObject({ bottomSafeArea: 24, bottomInset: 64 });
      expect(routeOf("/about")).toBe(about);
      gestureBar = 0;
      resizeTo(window, 411);
      expect(routeOf("/tabs")?.pageState.bottomSafeArea).toBe(0);
    } finally {
      globalThis.ResizeObserver = originalObserver;
      if (originalDocument) Object.defineProperty(globalThis, "document", originalDocument);
      else Reflect.deleteProperty(globalThis, "document");
    }
  });
});

describe("CsrRouteTable reads a layout's `keep`", () => {
  test("off the layout it is set on, for every route under it, loaded at boot or declared by the build", async () => {
    const kept = layoutChain()
      .config({ keep: true })
      .render(({ children }: { children: ReactNode }) => children);
    const plain = layoutChain().render(({ children }: { children: ReactNode }) => children);
    const table = await CsrRouteTable.boot(
      {
        "./__root_layout.tsx": rootBoundary("root"),
        "./home/_layout.tsx": async () => ({ default: kept }),
        "./home/_index.tsx": page("chat"),
        "./home/work/_layout.tsx": async () => ({ default: plain }),
        "./home/work/_index.tsx": page("work"),
        "./team/_layout.tsx": {
          loader: async () => ({ default: kept }),
          declaration: { args: [], pageConfig: { keep: true } },
        },
        "./team/_index.tsx": page("team"),
      },
      { device, basePaths: null },
    );
    const keepsOf = (path: string) =>
      table
        .snapshot()
        .pathRoutes.find((route) => route.path === path)
        ?.renderLayouts.map((render) => !!render.keep);

    expect(keepsOf("/:lang/home")).toEqual([true]);
    expect(keepsOf("/:lang/home/work")).toEqual([true, false]);
    expect(keepsOf("/:lang/team")).toEqual([true]);
  });
});
