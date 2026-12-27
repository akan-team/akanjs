import {
  type Device,
  getExplicitPageConfigKeys,
  insetBreakpoints,
  type LayoutModule,
  type PageConfig,
  type PageProps,
  type PageState,
  type PathRoute,
  readCssSafeAreaInsets,
  type ResolvedRouteModule,
  resolvePageState,
  resolveRouteModule,
  type Route,
  RouteGuards,
  type RouteGuide,
  type RouteModule,
  type RouteModuleSource,
  type RouteRender,
  type SafeAreaInsets,
  validatePageConfig,
} from "akanjs/client";
import {
  assertUniqueRoutePatterns,
  getRouteExports,
  Logger,
  parseRouteModuleKey,
  type RouteLayer,
  RouteLayering,
  routeSegmentToTreePath,
} from "akanjs/common";
import { createElement } from "react";
import { CsrLazyRoute, type CsrRouteDeclaration } from "./CsrLazyRoute";
import { PageNotFound } from "./PageNotFound";
import { watchSafeArea } from "./watchSafeArea";
import { WebkitError } from "./webkitError";

type CsrRouteModuleLoader = () => Promise<RouteModuleSource>;
export type CsrRouteModuleEntry =
  | CsrRouteModuleLoader
  | { loader: CsrRouteModuleLoader; isAsyncDefault?: boolean; declaration?: CsrRouteDeclaration };
export type CsrRouteContext = Record<string, CsrRouteModuleEntry>;

interface NotFoundRoute {
  pathSegments: string[];
  routeOf: (pathname: string) => PathRoute;
}

export interface CsrRoutes {
  pathRoutes: PathRoute[];
  routeGuide: RouteGuide;
  /** One per layout, from the top: what a path under it that no page matches draws. */
  notFoundRoutes: NotFoundRoute[];
}

//? What of a page's state the window decides; `gesture` is off by default where the transition is "none".
const windowKeys = ["topInset", "bottomInset", "transition", "gesture", "topSafeArea", "bottomSafeArea"] as const;

interface CsrRouteTableOptions {
  device: Pick<Device, "info" | "topSafeArea" | "bottomSafeArea">;
  basePaths: string[] | null;
  currentBasePath?: string;
}

/**
 * The CSR bundle's route table, built from the route modules the entry hands over. It is a store rather than a value
 * so a dev server can swap the modules in place: `replace` rebuilds the table and the router renders the new one while
 * the history, the mounted pages and every store keep going.
 */
export class CsrRouteTable {
  static #active: CsrRouteTable | null = null;

  static get active() {
    return CsrRouteTable.#active;
  }

  static async boot(context: CsrRouteContext, options: CsrRouteTableOptions) {
    const table = new CsrRouteTable(options);
    table.#keys = CsrRouteTable.#keysOf(context);
    table.#routes = await table.#build(context);
    CsrRouteTable.#active = table;
    return table;
  }

  readonly #options: CsrRouteTableOptions;
  readonly #listeners = new Set<() => void>();
  #keys: string[] = [];
  #routes: CsrRoutes = { pathRoutes: [], routeGuide: { pathSegment: "/", children: {} }, notFoundRoutes: [] };
  #generation = 0;
  #cssSafeArea: SafeAreaInsets = { top: 0, bottom: 0 };
  #breakpoint = 0;
  #stopWatching: () => void = () => undefined;

  private constructor(options: CsrRouteTableOptions) {
    this.#options = options;
  }

  subscribe = (listener: () => void) => {
    if (this.#listeners.size === 0) this.#stopWatching = this.#watchWindow();
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
      if (this.#listeners.size === 0) this.#stopWatching();
    };
  };

  snapshot = () => this.#routes;

  /** `false` when the context names another set of modules: a route added or removed needs a reload. */
  async replace(context: CsrRouteContext) {
    const keys = CsrRouteTable.#keysOf(context);
    if (keys.length !== this.#keys.length || keys.some((key, idx) => key !== this.#keys[idx])) {
      Logger.warn("[csr] replacePages got another set of route modules; reload to add or remove a route");
      return false;
    }
    const generation = ++this.#generation;
    const routes = await this.#build(context);
    if (generation !== this.#generation) return true;
    this.#routes = routes;
    for (const listener of this.#listeners) listener();
    return true;
  }

  #watchWindow() {
    window.addEventListener("resize", this.#onResize);
    const stopWatchingSafeArea = this.#isBrowser ? watchSafeArea(this.#onResize) : () => undefined;
    return () => {
      window.removeEventListener("resize", this.#onResize);
      stopWatchingSafeArea();
    };
  }

  get #isBrowser() {
    return this.#options.device.info.platform === "web";
  }

  #onResize = () => {
    const width = window.innerWidth;
    const breakpoint = CsrRouteTable.#breakpointOf(width);
    const drawnSafeArea = this.#cssSafeArea;
    //? Chrome on Android gives a page the space of the gesture bar only while its address bar is away.
    if (this.#isBrowser) this.#cssSafeArea = readCssSafeAreaInsets();
    const { top, bottom } = this.#cssSafeArea;
    const hasOtherSafeArea = top !== drawnSafeArea.top || bottom !== drawnSafeArea.bottom;
    if (breakpoint === this.#breakpoint && !hasOtherSafeArea) return;
    this.#breakpoint = breakpoint;
    const current = this.#routes.pathRoutes;
    const pathRoutes = current.map((pathRoute) => {
      const drawn = pathRoute.pageState;
      if (!hasOtherSafeArea && !drawn.responsiveInset && !drawn.responsiveTransition) return pathRoute;
      const pageState = this.#pageStateOf(pathRoute.path, pathRoute.pageConfigChain ?? [], width);
      return windowKeys.every((key) => pageState[key] === drawn[key]) ? pathRoute : { ...pathRoute, pageState };
    });
    if (pathRoutes.every((pathRoute, idx) => pathRoute === current[idx])) return;
    const { notFoundRoutes } = this.#routes;
    this.#routes = { pathRoutes, routeGuide: CsrRouteTable.#guideOf(pathRoutes, notFoundRoutes), notFoundRoutes };
    for (const listener of this.#listeners) listener();
  };

  async #build(context: CsrRouteContext): Promise<CsrRoutes> {
    const { basePaths, currentBasePath } = this.#options;
    const otherBasePaths = basePaths?.filter((path) => path !== currentBasePath) ?? [];
    const pages: { [key: string]: RouteModule } = {};
    const asyncDefaultMap: { [key: string]: boolean | undefined } = {};
    await Promise.all(
      Object.entries(context).map(async ([key, value]) => {
        const parsed = parseRouteModuleKey(key);
        if (basePaths) {
          const pageBasePath = parsed.sourceRouteSegments.find((segment) => !/^\(.+\)$/.test(segment));
          if (pageBasePath && otherBasePaths.includes(pageBasePath)) return;
        }
        const entry = typeof value === "function" ? { loader: value } : value;
        const { kind, pattern } = parsed;
        const declaration = kind === "overrides" || parsed.isInternalRootLayout ? undefined : entry.declaration;
        const check = (resolved: ResolvedRouteModule) => CsrRouteTable.#check(key, resolved);
        //? A declared route's module waits for its first visit; the root layout and the overrides draw at boot.
        const pageContent =
          declaration && kind !== "overrides"
            ? CsrLazyRoute.moduleOf({ key, kind, pattern, loader: entry.loader, declaration, check })
            : CsrRouteTable.#loadedOf(key, await entry.loader(), check);
        asyncDefaultMap[key] = entry.isAsyncDefault || !!declaration;
        // `_overrides.tsx` has no default export but must still be kept so its slot bindings can be mounted.
        if (pageContent.default || parsed.kind === "overrides") pages[key] = pageContent;
      }),
    );
    this.#cssSafeArea = readCssSafeAreaInsets();
    const width = CsrRouteTable.#widthNow();
    this.#breakpoint = CsrRouteTable.#breakpointOf(width);

    const routeMap = new Map<string, Route>();
    routeMap.set("/", { path: "/", children: new Map() });
    const pagePatterns: { key: string; pattern: string }[] = [];
    for (const filePath of Object.keys(pages)) {
      const parsed = parseRouteModuleKey(filePath);
      if (parsed.kind === "page") pagePatterns.push({ key: filePath, pattern: parsed.pattern });
      const pathSegments = ["/", ...parsed.routeSegments.map(routeSegmentToTreePath)];

      const targetRouteMap = pathSegments.slice(0, -1).reduce((rMap: Map<string, Route>, path: string) => {
        if (!rMap.has(path)) rMap.set(path, { path, children: new Map() });
        const children = rMap.get(path)?.children;
        if (!children) throw new WebkitError("noRootRoute", "No children");
        return children;
      }, routeMap);

      const targetPath = pathSegments[pathSegments.length - 1];
      if (!targetPath) continue;
      const page = pages[filePath];
      if (!page) continue;
      if (parsed.kind === "overrides") {
        // `page` is the generated `"use client"` override wrapper; its default mounts the provider around children.
        const overridesRender: RouteRender = {
          render: page.default as never,
          isAsync: asyncDefaultMap[filePath] || page.default?.constructor.name === "AsyncFunction",
          kind: "layout",
          paramNames: CsrRouteTable.#paramNamesOf(parsed.pattern),
        };
        targetRouteMap.set(targetPath, {
          ...(targetRouteMap.get(targetPath) ?? { path: targetPath, children: new Map<string, Route>() }),
          renderOverrides: overridesRender,
        } as Route);
        continue;
      }
      const layoutPage = parsed.kind === "layout" ? (page as LayoutModule) : null;
      const routeRender: RouteRender = {
        render: page.default as never,
        isAsync: asyncDefaultMap[filePath] || page.default?.constructor.name === "AsyncFunction",
        kind: parsed.kind === "layout" ? "layout" : "page",
        ...(parsed.kind === "layout" && page.pageConfig?.keep ? { keep: true } : {}),
        paramNames: CsrRouteTable.#paramNamesOf(parsed.pattern),
        Loading: page.Loading,
        guard: page.guard,
        NotFound: layoutPage?.NotFound,
        Error: layoutPage?.Error,
        resolveNotFound: layoutPage ? () => layoutPage.NotFound : undefined,
        resolveError: layoutPage ? () => layoutPage.Error : undefined,
        resolveHead: page.generateHead ?? (() => page.head),
      };
      targetRouteMap.set(targetPath, {
        ...(targetRouteMap.get(targetPath) ?? { path: targetPath, children: new Map<string, Route>() }),
        ...(parsed.kind === "layout"
          ? {
              renderLayout: routeRender,
              isRootLayout: parsed.isInternalRootLayout,
              layoutPageConfig: page.pageConfig,
            }
          : {
              renderPage: routeRender,
              pageIncludesOwnLayout: parsed.leaf === "_index",
              pageConfig: page.pageConfig,
              PageConfig: page.pageConfig,
            }),
      });
    }
    assertUniqueRoutePatterns(pagePatterns);
    const notFoundRoutes: NotFoundRoute[] = [];
    const getPathRoutes = (
      route: Route,
      parent: RouteLayer<RouteRender> | null = null,
      parentPageConfigChain: PageConfig[] = [],
    ): PathRoute[] => {
      const layer = RouteLayering.of(route, parent);
      const { path, pathSegments } = layer;
      const currentLayoutConfig = route.renderLayout && route.layoutPageConfig ? route.layoutPageConfig : null;
      const pageConfigChain = [...parentPageConfigChain, ...(currentLayoutConfig ? [currentLayoutConfig] : [])];
      const pageRenderConfigChain =
        route.pageIncludesOwnLayout === false && route.renderLayout ? parentPageConfigChain : pageConfigChain;
      const ownPageConfig = route.renderPage && route.pageConfig ? route.pageConfig : null;
      const finalPageConfigChain = [...pageRenderConfigChain, ...(ownPageConfig ? [ownPageConfig] : [])];
      const pageState = this.#pageStateOf(path, finalPageConfigChain, width);
      if (route.renderLayout) {
        const notFoundPath = `${path === "/" ? "" : path}/*`;
        const stateNow = () => ({
          ...this.#pageStateOf(notFoundPath, pageConfigChain, CsrRouteTable.#widthNow()),
          cache: false,
        });
        notFoundRoutes.push(CsrRouteTable.#notFoundOf(layer, notFoundPath, stateNow));
      }
      return [
        ...(route.renderPage
          ? [
              {
                path,
                pathSegments,
                renderPage: route.renderPage,
                renderRootLayouts: layer.pageRenderRootLayouts,
                renderLayouts: layer.pageRenderLayouts,
                pageState: route.pageState ?? pageState,
                pageConfigChain: finalPageConfigChain,
                explicitPageConfigKeys: getExplicitPageConfigKeys(finalPageConfigChain),
              },
            ]
          : []),
        ...(route.children.size
          ? [...route.children.values()].flatMap((child) => getPathRoutes(child, layer, pageConfigChain))
          : []),
      ];
    };
    const rootRoute = routeMap.get("/");
    if (!rootRoute) throw new WebkitError("noRootRoute", "No root route");
    const pathRoutes = getPathRoutes(rootRoute);
    return { pathRoutes, routeGuide: CsrRouteTable.#guideOf(pathRoutes, notFoundRoutes), notFoundRoutes };
  }

  //? Drawn as the server draws one: under the layouts down to the deepest `.notFound()`, the root layouts always kept
  //? since they hold the frame, after the guards of every layout the path sits under, the ones it leaves out included.
  static #notFoundOf(layer: RouteLayer<RouteRender>, path: string, stateNow: () => PageState): NotFoundRoute {
    const rootCount = layer.renderRootLayouts.length;
    const layouts = [...layer.renderRootLayouts, ...layer.renderLayouts];
    const owner = layouts.findLastIndex((layout) => !!layout.NotFound);
    const kept = Math.max(owner + 1, rootCount);
    const NotFound = layouts[owner]?.NotFound;
    const guard = RouteGuards.compose(...layouts.slice(kept).map((layout) => layout.guard));
    const pathSegments = [...layer.pathSegments, "/*"];
    const renderLayouts = layer.renderLayouts.slice(0, kept - rootCount);
    return {
      pathSegments: layer.pathSegments,
      routeOf: (pathname) => ({
        path,
        pathSegments,
        notFound: true,
        renderRootLayouts: layer.renderRootLayouts,
        renderLayouts,
        pageState: stateNow(),
        renderPage: {
          kind: "page",
          isAsync: true,
          guard,
          render: (async ({ params, searchParams }: PageProps) =>
            NotFound
              ? await NotFound({ params, searchParams, pathname })
              : createElement(PageNotFound, { pathname })) as RouteRender["render"],
        },
      }),
    };
  }

  #pageStateOf(path: string, configChain: PageConfig[], width: number | undefined) {
    const { device, currentBasePath } = this.#options;
    return resolvePageState({
      configChain,
      path,
      basePath: currentBasePath,
      platform: device.info.platform,
      deviceSafeArea: { top: device.topSafeArea, bottom: device.bottomSafeArea },
      cssSafeArea: this.#cssSafeArea,
      width,
    });
  }

  static #guideOf(pathRoutes: PathRoute[], notFoundRoutes: NotFoundRoute[]) {
    const routeGuide: RouteGuide = { pathSegment: "/", children: {} };
    pathRoutes.forEach((pathRoute) => {
      const pathSegments = pathRoute.pathSegments.slice(1);
      pathSegments.reduce((routeGuide: RouteGuide, pathSegment: string, index: number) => {
        const child = routeGuide.children[pathSegment] as RouteGuide | undefined;
        const next: RouteGuide = {
          ...(child ?? {}),
          pathSegment,
          ...(index === pathSegments.length - 1 ? { pathRoute } : {}),
          children: child?.children ?? {},
        };
        routeGuide.children[pathSegment] = next;
        return next;
      }, routeGuide);
    });
    //? A route group's layout shares its parent's path: the first from the top keeps the node, as on the server.
    for (const { pathSegments, routeOf } of notFoundRoutes) {
      const node = pathSegments
        .slice(1)
        .reduce(
          (guide: RouteGuide, pathSegment) => (guide.children[pathSegment] ??= { pathSegment, children: {} }),
          routeGuide,
        );
      node.notFoundRouteOf ??= routeOf;
    }
    return routeGuide;
  }

  static #widthNow() {
    return typeof window === "undefined" ? undefined : window.innerWidth;
  }

  static #breakpointOf(width: number | undefined) {
    return width === undefined ? 0 : insetBreakpoints.filter(([, rem]) => width >= rem * 16).length;
  }

  static #keysOf(context: CsrRouteContext) {
    return Object.keys(context).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  }

  static #paramNamesOf(pattern: string) {
    return pattern
      .split("/")
      .filter((part) => part.startsWith(":"))
      .map((part) => part.slice(1).replace(/[?*+]$/, ""));
  }

  static #loadedOf(key: string, loaded: RouteModuleSource, check: (resolved: ResolvedRouteModule) => void) {
    const { kind, pattern, isInternalRootLayout } = parseRouteModuleKey(key);
    const resolved =
      kind === "overrides" || isInternalRootLayout
        ? { module: loaded as RouteModule }
        : resolveRouteModule(loaded, key, { kind, pattern });
    check(resolved);
    return resolved.module;
  }

  static #check(key: string, resolved: ResolvedRouteModule) {
    CsrRouteTable.#validateRouteModuleExports(key, resolved.module);
    validatePageConfig(key, resolved.module.pageConfig);
  }

  static #validateRouteModuleExports(key: string, mod: RouteModule) {
    const parsed = parseRouteModuleKey(key);
    if (parsed.kind === "overrides") {
      // The bundled module is the generated `"use client"` override wrapper, whose default mounts the provider.
      if (!mod.default)
        throw new WebkitError(
          "invalidRouteModule",
          `[route-convention] ${key} generated override wrapper has no default export`,
        );
      return;
    }
    const allowed = getRouteExports(parsed.kind, { rootLayout: parsed.isInternalRootLayout });
    for (const exportName of Object.keys(mod)) {
      if (!allowed.has(exportName)) {
        throw new WebkitError("invalidRouteModule", `[route-convention] unsupported export "${exportName}" in ${key}`);
      }
    }
    if ("head" in mod && "generateHead" in mod) {
      throw new WebkitError(
        "invalidRouteModule",
        `[route-convention] head and generateHead cannot both be exported in ${key}`,
      );
    }
  }
}
