import { AkanError } from "akanjs/base";
import type {
  LayoutFallbackRoute,
  LayoutModule,
  LayoutProps,
  PageProps,
  PathRoute,
  ResolveHead,
  Route,
  RouteModule,
  RouteRender,
} from "akanjs/client";
import {
  assertUniqueRoutePatterns,
  compareRouteSpecificity,
  getRouteExports,
  Logger,
  matchRoutePattern,
  parseAkanI18nEnv,
  parseRouteModuleKey,
  type RouteLayer,
  RouteLayering,
  routeSegmentToTreePath,
} from "akanjs/common";
import { createElement } from "react";
import { defaultPageState, validatePageConfig } from "../../client/frameConfig";
import {
  type ResolvedRouteModule,
  resolveRouteModule,
  type RouteModuleSource,
} from "../../client/route/resolveRouteModule";
import { declaredArgsOf } from "../../client/route/routeArgs";
import { RouteHead } from "../../client/route/RouteHead";
import { ScreenBreakpoint } from "../../client/screenBreakpoint";
import { matchRoutePrefix } from "../../common/routeConvention";
import type { NamedRouteLevel } from "../shared/routeState";
import { isServedLang } from "../shared/servedLang";
import type { LevelBoundary, LevelBoundaryOwner } from "./routeElementComposer";
import type { McpAppRoot, McpAppRootOwner } from "./rscStaticApp";

type RouteModuleKindWithOverrides = "page" | "layout" | "overrides";

export type PagesContext = Record<string, () => Promise<RouteModuleSource>>;

export interface RouteModuleCacheStats {
  moduleCount: number;
  loadedModuleCount: number;
  cacheHits: number;
  cacheMisses: number;
  cacheDisabled: boolean;
  loadedModuleKeys: string[];
}

export class RouteTreeBuilder {
  static readonly logger = new Logger("RouteTreeBuilder");
  static readonly #moduleCacheStats: RouteModuleCacheStats = {
    moduleCount: 0,
    loadedModuleCount: 0,
    cacheHits: 0,
    cacheMisses: 0,
    cacheDisabled: process.env.AKAN_ROUTE_MODULE_CACHE === "0",
    loadedModuleKeys: [],
  };

  readonly #context: PagesContext;
  readonly #routeMap = new Map<string, Route>();
  readonly #pagePatterns: { key: string; pattern: string }[] = [];
  readonly #fallbackRoutes: LayoutFallbackRoute[] = [];

  constructor(context: PagesContext) {
    this.#context = context;
    this.#routeMap.set("/", { path: "/", children: new Map() });
  }

  build(): PathRoute[] {
    RouteTreeBuilder.resetCacheStats();
    this.#fallbackRoutes.length = 0;
    for (const [filePath, loader] of Object.entries(this.#context)) this.#addRouteModule(filePath, loader);
    assertUniqueRoutePatterns(this.#pagePatterns);

    const rootRoute = this.#routeMap.get("/");
    if (!rootRoute) throw new AkanError("invalidRoute", "No root route");
    return RouteTreeBuilder.#withShadows(
      this.#getPathRoutes(rootRoute).sort((a, b) => compareRouteSpecificity(a.path, b.path)),
    );
  }

  //? `match` takes the first route in this order, so the ones ahead that fit the same paths are the ones that win.
  static #withShadows(sorted: PathRoute[]): PathRoute[] {
    const parts = sorted.map((pathRoute) => pathRoute.path.split("/").filter(Boolean));
    const isParam = (part: string | undefined) => part?.startsWith(":") === true;
    sorted.forEach((pathRoute, index) => {
      const own = parts[index] ?? [];
      if (!own.some((part) => isParam(part) && part !== ":lang")) return;
      const shadowedBy = sorted
        .slice(0, index)
        .filter((_, ahead) => {
          const other = parts[ahead] ?? [];
          return (
            other.length === own.length &&
            other.every((part, at) => part === own[at] || isParam(part) || isParam(own[at]))
          );
        })
        .map((ahead) => ahead.path);
      if (shadowedBy.length) pathRoute.shadowedBy = shadowedBy;
    });
    return sorted;
  }

  getFallbackRoutes(): LayoutFallbackRoute[] {
    return [...this.#fallbackRoutes].sort((a, b) => compareRouteSpecificity(a.path, b.path));
  }

  static getCacheStats(): RouteModuleCacheStats {
    return {
      ...RouteTreeBuilder.#moduleCacheStats,
      cacheDisabled: process.env.AKAN_ROUTE_MODULE_CACHE === "0",
      loadedModuleKeys: [...RouteTreeBuilder.#moduleCacheStats.loadedModuleKeys],
    };
  }

  static resetCacheStats() {
    RouteTreeBuilder.#moduleCacheStats.moduleCount = 0;
    RouteTreeBuilder.#moduleCacheStats.loadedModuleCount = 0;
    RouteTreeBuilder.#moduleCacheStats.cacheHits = 0;
    RouteTreeBuilder.#moduleCacheStats.cacheMisses = 0;
    RouteTreeBuilder.#moduleCacheStats.cacheDisabled = process.env.AKAN_ROUTE_MODULE_CACHE === "0";
    RouteTreeBuilder.#moduleCacheStats.loadedModuleKeys = [];
  }

  static match(
    pathname: string,
    pathRoutes: PathRoute[],
  ): { pathRoute: PathRoute; params: Record<string, string> } | null {
    for (const pathRoute of pathRoutes) {
      const params = matchRoutePattern(pathRoute.path, pathname);
      if (params) return isServedLang(params.lang) ? { pathRoute, params } : null;
    }
    return null;
  }

  static matchFallback(
    pathname: string,
    fallbackRoutes: LayoutFallbackRoute[],
  ): { fallbackRoute: LayoutFallbackRoute; params: Record<string, string> } | null {
    const candidates = fallbackRoutes
      .map((fallbackRoute) => ({
        fallbackRoute,
        params: matchRoutePrefix(fallbackRoute.path, pathname),
      }))
      .filter((entry): entry is { fallbackRoute: LayoutFallbackRoute; params: Record<string, string> } =>
        Boolean(entry.params),
      )
      .sort((a, b) => {
        const lengthDelta =
          b.fallbackRoute.path.split("/").filter(Boolean).length -
          a.fallbackRoute.path.split("/").filter(Boolean).length;
        if (lengthDelta !== 0) return lengthDelta;
        return compareRouteSpecificity(a.fallbackRoute.path, b.fallbackRoute.path);
      });
    const nearest = candidates[0];
    if (!nearest || isServedLang(nearest.params.lang)) return nearest ?? null;
    return { ...nearest, params: { ...nearest.params, lang: parseAkanI18nEnv().defaultLocale } };
  }

  #addRouteModule(filePath: string, loader: () => Promise<RouteModuleSource>) {
    const parsed = parseRouteModuleKey(filePath);
    if (parsed.kind === "page") this.#pagePatterns.push({ key: filePath, pattern: parsed.pattern });
    const pathSegments = ["/", ...parsed.routeSegments.map(routeSegmentToTreePath)];

    const targetRouteMap = pathSegments.slice(0, -1).reduce((rMap: Map<string, Route>, p: string) => {
      if (!rMap.has(p)) rMap.set(p, { path: p, children: new Map() });
      const children = rMap.get(p)?.children;
      if (!children) throw new AkanError("invalidRoute", "No children");
      return children;
    }, this.#routeMap);

    const targetPath = pathSegments[pathSegments.length - 1];
    if (!targetPath) return;

    if (parsed.kind === "overrides") {
      targetRouteMap.set(targetPath, {
        ...(targetRouteMap.get(targetPath) ?? { path: targetPath, children: new Map<string, Route>() }),
        renderOverrides: this.#makeOverridesRender(filePath, loader),
      });
      return;
    }

    const routeRender = RouteTreeBuilder.#makeRouteRender(filePath, parsed.kind, loader);
    targetRouteMap.set(targetPath, {
      ...(targetRouteMap.get(targetPath) ?? { path: targetPath, children: new Map<string, Route>() }),
      ...(parsed.kind === "layout"
        ? { renderLayout: routeRender, isRootLayout: parsed.isInternalRootLayout }
        : {
            renderPage: routeRender,
            pageIncludesOwnLayout: parsed.leaf === "_index",
          }),
    });
  }

  #getPathRoutes(route: Route, parent: RouteLayer<RouteRender> | null = null, parentHead?: ResolveHead): PathRoute[] {
    const layer = RouteLayering.of(route, parent);
    if (route.renderLayout) {
      this.#fallbackRoutes.push({
        path: layer.path,
        pathSegments: layer.pathSegments,
        renderRootLayouts: layer.renderRootLayouts,
        renderLayouts: layer.renderLayouts,
      });
    }
    const routeHead = RouteTreeBuilder.#composeHeadResolvers(route.renderLayout?.resolveHead, parentHead);
    const pageHead = route.pageIncludesOwnLayout === false ? parentHead : routeHead;
    return [
      ...(route.renderPage
        ? [
            {
              path: layer.path,
              pathSegments: layer.pathSegments,
              renderPage: route.renderPage,
              renderRootLayouts: layer.pageRenderRootLayouts,
              renderLayouts: layer.pageRenderLayouts,
              resolveHead: RouteTreeBuilder.#composePageHead(route.renderPage.resolveHead, pageHead),
              resolveLayoutsHead: pageHead,
              pageState: route.pageState ?? defaultPageState,
            },
          ]
        : []),
      ...(route.children.size
        ? [...route.children.values()].flatMap((child) => this.#getPathRoutes(child, layer, routeHead))
        : []),
    ];
  }

  static #makeLazyModule(key: string, kind: RouteModuleKindWithOverrides, loader: () => Promise<RouteModuleSource>) {
    let cached: ResolvedRouteModule | null = null;
    let loaded = false;
    RouteTreeBuilder.#moduleCacheStats.moduleCount += 1;
    return async () => {
      if (cached && process.env.AKAN_ROUTE_MODULE_CACHE !== "0") {
        RouteTreeBuilder.#moduleCacheStats.cacheHits += 1;
        return cached;
      }
      RouteTreeBuilder.#moduleCacheStats.cacheMisses += 1;
      const resolved = RouteTreeBuilder.#resolveModule(key, kind, await loader());
      RouteTreeBuilder.#validateRouteModuleExports(key, kind, resolved.module);
      validatePageConfig(key, "pageConfig" in resolved.module ? resolved.module.pageConfig : undefined);
      if (!loaded) {
        RouteTreeBuilder.#moduleCacheStats.loadedModuleCount += 1;
        RouteTreeBuilder.#moduleCacheStats.loadedModuleKeys.push(key);
        loaded = true;
      }
      if (process.env.AKAN_ROUTE_MODULE_CACHE !== "0") cached = resolved;
      return resolved;
    };
  }

  static #resolveModule(key: string, kind: RouteModuleKindWithOverrides, mod: RouteModuleSource): ResolvedRouteModule {
    const parsed = parseRouteModuleKey(key);
    if (kind === "overrides" || parsed.isInternalRootLayout) return { module: mod as RouteModule };
    return resolveRouteModule(mod, key, { kind, pattern: parsed.pattern });
  }

  static #validateRouteModuleExports(key: string, kind: RouteModuleKindWithOverrides, mod: RouteModule) {
    if (kind === "overrides") {
      if (!mod.default)
        throw new AkanError(
          "invalidRoute",
          `[route-convention] ${key} generated override wrapper has no default export`,
        );
      return;
    }
    const parsed = parseRouteModuleKey(key);
    const allowed = getRouteExports(kind, { rootLayout: parsed.isInternalRootLayout });
    for (const exportName of Object.keys(mod)) {
      if (!allowed.has(exportName)) {
        throw new AkanError("invalidRoute", `[route-convention] unsupported export "${exportName}" in ${key}`);
      }
    }
    if (!mod.default) throw new AkanError("invalidRoute", `[route-convention] ${key} has no default export`);
    if ("head" in mod && "generateHead" in mod) {
      throw new AkanError("invalidRoute", `[route-convention] head and generateHead cannot both be exported in ${key}`);
    }
  }

  //? Sent to the browser with every page: a hash, so that it says nothing of the app's files and stays short.
  static #levelIdOf(key: string): string {
    return Bun.hash(key).toString(36);
  }

  static #makeRouteRender(key: string, kind: "page" | "layout", loader: () => Promise<RouteModuleSource>): RouteRender {
    const loadModule = RouteTreeBuilder.#makeLazyModule(key, kind, loader);
    const syncFallbacks = (mod: LayoutModule) => {
      routeRender.NotFound = mod.NotFound;
      routeRender.Error = mod.Error;
      return mod;
    };
    const loadSynced = async () => {
      const { module: mod } = await loadModule();
      routeRender.Loading = mod.Loading;
      if (kind === "layout") syncFallbacks(mod);
      return mod;
    };
    const pageConfigOf = async () => {
      const { module: mod } = await loadModule();
      return "pageConfig" in mod ? mod.pageConfig : undefined;
    };
    //? Off the render, not the chain: a generated root layout has none and only carries the args of the layout it wraps.
    const argNamesOf = async (read: "param" | "search") => {
      const args = declaredArgsOf((await loadModule()).module.default) ?? [];
      return args.filter((arg) => arg.kind === read).map((arg) => arg.name);
    };
    const routeRender: RouteRender & LevelBoundaryOwner & McpAppRootOwner & NamedRouteLevel = {
      levelId: RouteTreeBuilder.#levelIdOf(key),
      isAsync: true,
      resolveLoading: async () => {
        const { module: mod } = await loadModule();
        routeRender.Loading = mod.Loading;
      },
      render: async (props: LayoutProps | PageProps) => {
        const mod = await loadSynced();
        if (!mod.default) throw new AkanError("invalidRoute", `[route-convention] ${key} has no default export`);
        return mod.default(props as never);
      },
      resolveHead: async (props: PageProps) => {
        const mod = await loadSynced();
        try {
          return mod.generateHead ? await mod.generateHead(props) : mod.head;
        } catch (error) {
          //? Heads resolve before the layouts render, so a read the visitor may not make — a guard refusing a signed-out
          //? one — would fail the request ahead of the layout's own sign-in redirect. A redirect or not-found still routes.
          const digest = (error as { digest?: unknown } | null)?.digest;
          if (digest === "AKAN_REDIRECT" || digest === "AKAN_NOT_FOUND") throw error;
          RouteTreeBuilder.logger.warn(`${key}: .head() threw, so the route renders without it: ${String(error)}`);
          return undefined;
        }
      },
      checkArgs: async ({ params, searchParams }: PageProps) => {
        (await loadModule()).definition?.resolveArgs({ params, searchParams });
      },
      guard: async (props) => {
        await (await loadModule()).module.guard?.(props);
      },
      getSearchNames: async () => await argNamesOf("search"),
      getParamNames: async () => await argNamesOf("param"),
      getBreakpointWatch: async () => {
        const drawn = ScreenBreakpoint.drawnOf((await loadModule()).module.default);
        return drawn ? { drawn, scope: kind === "page" ? "page" : "all" } : null;
      },
    };
    if (kind === "page") {
      routeRender.getPageConfig = pageConfigOf;
      routeRender.getRouteDefinition = async () => (await loadModule()).definition;
    } else {
      const layoutModule = async () => (await loadModule()).module as LayoutModule;
      routeRender.getLayoutPageConfig = pageConfigOf;
      routeRender.getLayoutTheme = async () => (await layoutModule()).theme;
      routeRender.getLayoutViewport = async () => (await layoutModule()).viewport;
      routeRender.getLayoutManifest = async () => (await layoutModule()).manifest;
      routeRender.getLevelBoundary = async () =>
        ((await layoutModule()) as { LevelBoundary?: LevelBoundary }).LevelBoundary;
      routeRender.getMcpAppRoot = async () => ((await layoutModule()) as { McpAppRoot?: McpAppRoot }).McpAppRoot;
      routeRender.resolveNotFound = async () => syncFallbacks(await layoutModule()).NotFound;
      routeRender.resolveError = async () => syncFallbacks(await layoutModule()).Error;
    }
    return routeRender;
  }

  // `_overrides.tsx` renders via its generated "use client" wrapper, a client reference on the server: createElement.
  #makeOverridesRender(key: string, loader: () => Promise<RouteModuleSource>): RouteRender & NamedRouteLevel {
    const loadModule = RouteTreeBuilder.#makeLazyModule(key, "overrides", loader);
    return {
      levelId: RouteTreeBuilder.#levelIdOf(key),
      isAsync: true,
      render: async ({ children }: LayoutProps) => {
        const { module: mod } = await loadModule();
        if (!mod.default)
          throw new AkanError(
            "invalidRoute",
            `[route-convention] ${key} generated override wrapper has no default export`,
          );
        return createElement(mod.default, { children } as never);
      },
      getSearchNames: () => [],
      getParamNames: () => [],
    };
  }

  /** `resolvers` run leaf first; their heads merge root first, so a deeper level takes over each tag it writes. */
  static #composeHeadResolvers(...resolvers: (ResolveHead | undefined)[]): ResolveHead | undefined {
    const chain = resolvers.filter((resolver): resolver is ResolveHead => Boolean(resolver));
    if (chain.length <= 1) return chain[0];
    return async (props) => RouteHead.merge(await Promise.all(chain.toReversed().map((resolver) => resolver(props))));
  }

  static #composePageHead(page: ResolveHead | undefined, layouts: ResolveHead | undefined): ResolveHead | undefined {
    if (!layouts) return page;
    return async (props) => {
      const [layoutHead, pageHead] = await Promise.all([layouts(props), page?.(props)]);
      return RouteHead.mergePage(layoutHead, pageHead);
    };
  }
}
