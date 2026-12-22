import "../test/registerDom";
import { afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { Int } from "akanjs/base";
import { type Device, layout, page, type PathRoute, routeArgsMarker, Translator } from "akanjs/client";
import { Logger } from "akanjs/common";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { CsrLazyRoute, type CsrRouteDeclaration } from "./CsrLazyRoute";
import { type CsrRouteContext, CsrRouteTable } from "./CsrRouteTable";
import { RenderLayer } from "./RenderLayer";

const device = { info: { platform: "web" }, topSafeArea: 0, bottomSafeArea: 0 } as unknown as Device;
const props = { params: { lang: "en" }, searchParams: { tab: "2" }, children: null } as never;
const passThrough = ({ children }: { children: ReactNode }) => children;
const rootLayout = async () => ({ default: passThrough });

beforeAll(() => {
  process.env.AKAN_PUBLIC_APP_NAME = "test";
  process.env.AKAN_PUBLIC_REPO_NAME = "akanjs";
  process.env.AKAN_PUBLIC_SERVE_DOMAIN = "akanjs.com";
});

const orgRoutes = (asked: string[] = []) => {
  const modules = {
    "./org/_layout.tsx": {
      default: layout()
        .config({ topInset: { base: 48, md: 0 }, overlay: "top" })
        .guard(() => void asked.push("org"))
        .loading(({ children }) => <section data-skeleton="org">{children}</section>)
        .notFound(({ pathname }) => `no ${pathname}`)
        .render(passThrough),
    },
    "./org/_index.tsx": {
      default: page()
        .config({ cache: true, transition: "none" })
        .search("tab", Int)
        .loading(() => <p data-skeleton="tickets" />)
        .render(({ tab }) => `tickets ${tab}`),
    },
  };
  const declarations: { [key in keyof typeof modules]: CsrRouteDeclaration } = {
    "./org/_layout.tsx": {
      args: [],
      pageConfig: { overlay: "top", topInset: { base: 48, md: 0 } },
      hasGuard: true,
      hasLoading: true,
      hasNotFound: true,
    },
    "./org/_index.tsx": {
      args: [{ kind: "search", name: "tab" }],
      pageConfig: { cache: true, transition: "none" },
      hasLoading: true,
    },
  };
  return { modules, declarations };
};

const tablesOf = async (asked: string[] = []) => {
  const { modules, declarations } = orgRoutes(asked);
  const loads: string[] = [];
  const eager: CsrRouteContext = { "./__root_layout.tsx": rootLayout };
  const declared: CsrRouteContext = { "./__root_layout.tsx": rootLayout };
  for (const key of Object.keys(modules) as (keyof typeof modules)[]) {
    eager[key] = async () => modules[key];
    declared[key] = {
      loader: async () => {
        loads.push(key);
        return modules[key];
      },
      isAsyncDefault: true,
      declaration: declarations[key],
    };
  }
  const routeOf = (table: CsrRouteTable) => {
    const route = table.snapshot().pathRoutes.find((pathRoute) => pathRoute.path === "/:lang/org");
    if (!route) throw new Error("the table has no /:lang/org");
    return route;
  };
  const eagerTable = await CsrRouteTable.boot(eager, { device, basePaths: null });
  const lazyTable = await CsrRouteTable.boot(declared, { device, basePaths: null });
  return { loads, eagerRoute: routeOf(eagerTable), lazyRoute: routeOf(lazyTable), lazyTable };
};

const shapeOf = ({ pageState, pageConfigChain, explicitPageConfigKeys, renderLayouts, renderPage }: PathRoute) => ({
  pageState,
  pageConfigChain,
  explicitPageConfigKeys,
  layers: [...renderLayouts, renderPage].map((render) => ({
    kind: render.kind,
    paramNames: render.paramNames,
    hasGuard: !!render.guard,
    hasLoading: !!render.Loading,
    hasNotFound: !!render.NotFound,
    args: (render.render as { [routeArgsMarker]?: unknown })[routeArgsMarker],
    guardArgs: (render.guard as { [routeArgsMarker]?: unknown } | undefined)?.[routeArgsMarker],
  })),
});

describe("a route table built from route declarations", () => {
  test("is the table its modules build, with no module loaded", async () => {
    const { loads, eagerRoute, lazyRoute } = await tablesOf();

    expect(loads).toEqual([]);
    expect(shapeOf(lazyRoute)).toEqual(shapeOf(eagerRoute));
  });

  test("loads a module once, at the first guard or render that needs it", async () => {
    const asked: string[] = [];
    const { loads, lazyRoute } = await tablesOf(asked);
    const [orgLayout] = lazyRoute.renderLayouts;
    const render = lazyRoute.renderPage.render;

    await orgLayout?.guard?.(props);
    expect(loads).toEqual(["./org/_layout.tsx"]);
    expect(asked).toEqual(["org"]);
    expect(await Promise.all([render(props), render(props)])).toEqual(["tickets 2", "tickets 2"]);
    expect(loads).toEqual(["./org/_layout.tsx", "./org/_index.tsx"]);
    expect(lazyRoute.renderPage.render).toBe(render);
  });

  test("tells when a page's modules are in, and that one of them cannot load", async () => {
    const { loads, eagerRoute, lazyRoute } = await tablesOf();

    await CsrLazyRoute.loaded(lazyRoute);
    expect(loads.toSorted()).toEqual(["./org/_index.tsx", "./org/_layout.tsx"]);
    await CsrLazyRoute.loaded(eagerRoute);

    const table = await CsrRouteTable.boot(
      {
        "./__root_layout.tsx": rootLayout,
        "./_index.tsx": { loader: () => Promise.reject(new Error("threw on import")), declaration: { args: [] } },
      },
      { device, basePaths: null },
    );
    const broken = table.snapshot().pathRoutes.find((pathRoute) => pathRoute.path === "/:lang");
    if (!broken) throw new Error("the table has no /:lang");
    await expect(CsrLazyRoute.loaded(broken)).rejects.toThrow("threw on import");
  });

  test("does not count a page as loaded when a second import answers its thrown module with an empty one", async () => {
    let imports = 0;
    const table = await CsrRouteTable.boot(
      {
        "./__root_layout.tsx": rootLayout,
        "./_index.tsx": {
          loader: async () => {
            imports += 1;
            if (imports === 1) throw new Error("threw on import");
            return {};
          },
          declaration: { args: [] },
        },
      },
      { device, basePaths: null },
    );
    const broken = table.snapshot().pathRoutes.find((pathRoute) => pathRoute.path === "/:lang");
    if (!broken) throw new Error("the table has no /:lang");

    await expect(Promise.resolve(broken.renderPage.render(props))).rejects.toThrow("threw on import");
    await expect(CsrLazyRoute.loaded(broken)).rejects.toThrow("has no default export");
  });

  test("renders and guards at the path it was called at, though its module arrives later", async () => {
    const seen: (string | undefined)[] = [];
    const key = "./org/_index.tsx";
    const table = await CsrRouteTable.boot(
      {
        "./__root_layout.tsx": rootLayout,
        "./org/_layout.tsx": async () => ({ default: layout().render(passThrough) }),
        [key]: {
          loader: async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
            return {
              default: page()
                .guard(() => void seen.push(Translator.getRenderPath()))
                .render(() => Translator.getRenderPath() ?? "no path"),
            };
          },
          declaration: { args: [], hasGuard: true },
        },
      },
      { device, basePaths: null },
    );
    const route = table.snapshot().pathRoutes.find(({ path }) => path === "/:lang/org");
    if (!route) throw new Error("the table has no /:lang/org");
    const { render, guard } = route.renderPage;

    const guarded = Translator.renderAt("/en/org", () => guard?.(props));
    const first = Translator.renderAt("/en/org", () => render(props));
    expect(Translator.getRenderPath()).toBeUndefined();
    await guarded;
    expect(await first).toBe("/en/org");
    expect(await Translator.renderAt("/en/org/again", () => render(props))).toBe("/en/org/again");
    expect(seen).toEqual(["/en/org"]);
  });

  test("warms a route's modules ahead of its visit, running no guard and no render", async () => {
    const asked: string[] = [];
    const { loads, lazyRoute } = await tablesOf(asked);

    CsrLazyRoute.warm(lazyRoute);
    CsrLazyRoute.warm(lazyRoute);
    CsrLazyRoute.warm(null);
    await Promise.resolve();

    expect(loads).toEqual(["./org/_layout.tsx", "./org/_index.tsx"]);
    expect(asked).toEqual([]);
    expect(await lazyRoute.renderPage.render(props)).toBe("tickets 2");
    expect(loads).toHaveLength(2);
  });

  test("warms a low-priority route one module at a time, and not the modules withdrawn while they wait", async () => {
    const first = await tablesOf();
    const second = await tablesOf();

    CsrLazyRoute.warm(first.lazyRoute, "low");
    const withdraw = CsrLazyRoute.warm(second.lazyRoute, "low");
    expect(first.loads).toEqual([]);
    withdraw();
    for (let waited = 0; first.loads.length < 2 && waited < 3000; waited += 20) await Bun.sleep(20);
    await Bun.sleep(300);

    expect(first.loads).toEqual(["./org/_layout.tsx", "./org/_index.tsx"]);
    expect(second.loads).toEqual([]);
  });

  test("draws the deepest .notFound() of a layout whose module had not loaded", async () => {
    const { lazyTable } = await tablesOf();
    const org = lazyTable.snapshot().routeGuide.children["/:lang"]?.children["/org"];
    const route = org?.notFoundRouteOf?.("/en/org/missing");
    if (!route) throw new Error("the org layout has no not-found route");

    expect(await (route.renderPage.render as (props: never) => unknown)(props)).toBe("no /en/org/missing");
  });

  test("refuses to draw a module whose guard the build did not declare", async () => {
    const { modules, declarations } = orgRoutes();
    const table = await CsrRouteTable.boot(
      {
        "./__root_layout.tsx": rootLayout,
        "./org/_layout.tsx": {
          loader: async () => modules["./org/_layout.tsx"],
          declaration: { ...declarations["./org/_layout.tsx"], hasGuard: false },
        },
        "./org/_index.tsx": async () => modules["./org/_index.tsx"],
      },
      { device, basePaths: null },
    );
    const [orgLayout] = table.snapshot().pathRoutes.find(({ path }) => path === "/:lang/org")?.renderLayouts ?? [];

    expect(orgLayout?.guard).toBeUndefined();
    await expect(orgLayout?.render(props)).rejects.toThrow("has a guard its build did not declare");
  });

  test("logs a module that differs from its declaration in what only the table reads", async () => {
    const { modules, declarations } = orgRoutes();
    const logged = spyOn(Logger, "error").mockImplementation(() => undefined);
    const table = await CsrRouteTable.boot(
      {
        "./__root_layout.tsx": rootLayout,
        "./org/_layout.tsx": async () => modules["./org/_layout.tsx"],
        "./org/_index.tsx": {
          loader: async () => modules["./org/_index.tsx"],
          declaration: { ...declarations["./org/_index.tsx"], pageConfig: { cache: false } },
        },
      },
      { device, basePaths: null },
    );
    const route = table.snapshot().pathRoutes.find(({ path }) => path === "/:lang/org");

    expect(await route?.renderPage.render(props)).toBe("tickets 2");
    expect(logged.mock.calls.map(([message]) => message)).toEqual([
      "[csr] ./org/_index.tsx differs from the route declaration it was built with: config",
    ]);
    logged.mockRestore();
  });
});

describe("a declared route's loading fallback", () => {
  let mounted: { root: Root; container: HTMLElement } | null = null;
  afterEach(async () => {
    const current = mounted;
    mounted = null;
    if (!current) return;
    await act(async () => current.root.unmount());
    current.container.remove();
  });

  test("shows once its module arrives, while the render it waits for is still out", async () => {
    const { declarations } = orgRoutes();
    const key = "./org/_index.tsx";
    let loadedNum = 0;
    const table = await CsrRouteTable.boot(
      {
        "./__root_layout.tsx": rootLayout,
        "./org/_layout.tsx": async () => ({ default: layout().render(passThrough) }),
        [key]: {
          loader: async () => {
            loadedNum += 1;
            return {
              default: page()
                .config({ cache: true, transition: "none" })
                .search("tab", Int)
                .loading(() => <p data-skeleton="tickets" />)
                .render(async () => {
                  await new Promise(() => undefined);
                  return null;
                }),
            };
          },
          declaration: declarations[key],
        },
      },
      { device, basePaths: null },
    );
    const route = table.snapshot().pathRoutes.find(({ path }) => path === "/:lang/org");
    if (!route) throw new Error("the table has no /:lang/org");
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    mounted = { root, container };

    await act(async () => {
      root.render(<RenderLayer renders={[route.renderPage]} index={0} params={{ lang: "en" }} searchParams={{}} />);
    });
    await act(async () => undefined);

    expect(loadedNum).toBe(1);
    expect(container.querySelector('[data-skeleton="tickets"]')).not.toBeNull();
  });
});
