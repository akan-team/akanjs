import {
  type LayoutModule,
  type PageConfig,
  type PageModule,
  type PathRoute,
  type PrefetchPriority,
  type ResolvedRouteModule,
  resolveRouteModule,
  routeArgsMarker,
  type RouteModuleSource,
  Translator,
} from "akanjs/client";
import { Logger } from "akanjs/common";
import { createElement, type ReactNode, useEffect, useState } from "react";
import { WebkitError } from "./webkitError";

/**
 * What a production CSR build read off a route file's chain without running it, so the route table is built before
 * the file's module is loaded. `args` is the chain's declared args in order, as its render and guard are marked with.
 */
export interface CsrRouteDeclaration {
  args: { kind: string; name: string }[];
  pageConfig?: PageConfig;
  hasGuard?: boolean;
  hasLoading?: boolean;
  hasNotFound?: boolean;
  hasError?: boolean;
}

type LazyModule = PageModule & LayoutModule;
type LoadedModule = LazyModule & { default: NonNullable<LazyModule["default"]> };
interface FallbackProps {
  children?: ReactNode;
}
type FallbackRender = (props: FallbackProps) => ReactNode;
interface LazyRouteOption {
  key: string;
  kind: "page" | "layout";
  pattern: string;
  loader: () => Promise<RouteModuleSource>;
  declaration: CsrRouteDeclaration;
  /** The checks an eagerly loaded module passes at boot, run here when the module arrives. */
  check: (resolved: ResolvedRouteModule) => void;
}

interface LazyFallbackProps {
  load: () => Promise<unknown>;
  draw: () => ReactNode;
  renderPath: string | undefined;
  children?: ReactNode;
}
const DrawnFallback = ({ draw, renderPath }: Pick<LazyFallbackProps, "draw" | "renderPath">) =>
  Translator.renderAt(renderPath, draw);
//? A `.loading()` body may call hooks, so it draws in a component of its own: drawn inside this one, the hook count
//? would change the moment the module arrives.
const LazyFallback = ({ load, draw, renderPath, children = null }: LazyFallbackProps) => {
  const [isLoaded, setIsLoaded] = useState(false);
  useEffect(() => {
    let isOn = true;
    load().then(
      () => {
        if (isOn) setIsLoaded(true);
      },
      () => undefined,
    );
    return () => {
      isOn = false;
    };
  }, [load]);
  return isLoaded ? createElement(DrawnFallback, { draw, renderPath }) : children;
};

/**
 * The module of a declared route, standing in for it until its first visit: every function the route table reads
 * exists from the start and keeps its identity, and the file's own module is loaded by the first of them that runs.
 */
export class CsrLazyRoute {
  static readonly #loads = new WeakMap<object, () => Promise<unknown>>();
  static readonly #failures = new WeakMap<object, { error: unknown }>();
  static readonly #waiting: (() => Promise<unknown>)[] = [];
  static #isDraining = false;

  /**
   * Loads the modules of a page and its layouts ahead of the first visit; a load that fails is left to that visit.
   * A low priority loads one module per idle moment, and the call returned withdraws what still waits.
   */
  static warm(route: Pick<PathRoute, "renderLayouts" | "renderPage"> | null, priority?: PrefetchPriority): () => void {
    const loads = route ? CsrLazyRoute.#loadsOf(route) : [];
    if (priority !== "low") {
      for (const load of loads) void load().catch(() => undefined);
      return () => undefined;
    }
    CsrLazyRoute.#waiting.push(...loads);
    CsrLazyRoute.#drain();
    return () => {
      for (const load of loads) {
        const at = CsrLazyRoute.#waiting.indexOf(load);
        if (at !== -1) CsrLazyRoute.#waiting.splice(at, 1);
      }
    };
  }

  /**
   * Resolves once the modules of a page and its layouts are in, and rejects when one of them cannot load or ever could
   * not: WebKit answers a second import() of a module that threw with whatever it had exported by then.
   */
  static async loaded({ renderLayouts, renderPage }: Pick<PathRoute, "renderLayouts" | "renderPage">): Promise<void> {
    await Promise.all(
      [...renderLayouts, renderPage].map(async ({ render }) => {
        await CsrLazyRoute.#loads.get(render)?.();
        const failure = CsrLazyRoute.#failures.get(render);
        if (failure) throw failure.error;
      }),
    );
  }

  static #loadsOf({ renderLayouts, renderPage }: Pick<PathRoute, "renderLayouts" | "renderPage">) {
    return [...renderLayouts, renderPage].flatMap(({ render }) => CsrLazyRoute.#loads.get(render) ?? []);
  }

  //? One module per idle moment: evaluating a screen's module holds the main thread, and the screen on show may be
  //? waiting to draw what its reads bring back. A WebView without requestIdleCallback waits a fixed moment instead.
  static #drain() {
    if (CsrLazyRoute.#isDraining) return;
    const whenIdle = (run: () => void) =>
      typeof requestIdleCallback === "function" ? requestIdleCallback(run) : setTimeout(run, 200);
    const next = () => {
      const load = CsrLazyRoute.#waiting.shift();
      if (!load) {
        CsrLazyRoute.#isDraining = false;
        return;
      }
      void load()
        .catch(() => undefined)
        .then(() => whenIdle(next));
    };
    CsrLazyRoute.#isDraining = true;
    whenIdle(next);
  }

  static moduleOf({ key, kind, pattern, loader, declaration, check }: LazyRouteOption): LazyModule {
    const held: { module?: LoadedModule; loading?: Promise<LoadedModule> } = {};
    const load = () => {
      held.loading ??= loader().then(
        (source) => {
          //? WebKit answers a second import() of a module that threw with an empty one, which must not count as loaded.
          if (!source.default)
            throw new WebkitError("invalidRouteModule", `[route-convention] ${key} has no default export`);
          const resolved = resolveRouteModule(source, key, { kind, pattern });
          check(resolved);
          const module = resolved.module as LoadedModule;
          CsrLazyRoute.#assertDeclared(key, declaration, module);
          held.module = module;
          return module;
        },
        (error: unknown) => {
          held.loading = undefined;
          if (module.default) CsrLazyRoute.#failures.set(module.default, { error });
          throw error;
        },
      );
      return held.loading;
    };
    const marked = <Route extends object>(route: Route) =>
      Object.defineProperty(route, routeArgsMarker, { value: declaration.args });
    const loadingOf = (props: FallbackProps) => (held.module?.Loading as FallbackRender | undefined)?.(props) ?? null;
    //? `Translator.renderAt` holds a screen's path only while its caller runs, so what waited for the module runs at the
    //? path it was called at; without it `usePage()` reads the address bar, which a screen on its way in does not own.
    const atCall = <Result,>(run: (loaded: LoadedModule) => Result): Result | Promise<Result> => {
      if (held.module) return run(held.module);
      const path = Translator.getRenderPath();
      return load().then((loaded) => Translator.renderAt(path, () => run(loaded)));
    };
    const module: LazyModule = {
      default: marked(async (props: never) => {
        return await atCall((loaded) => loaded.default(props));
      }) as never,
      generateHead: async (props) => {
        const failure = module.default && CsrLazyRoute.#failures.get(module.default);
        //? The page asks again for a script that did not come, as a person tells it to; its title asks for none.
        if (failure && !held.module && !held.loading) throw failure.error;
        return await atCall((loaded) => loaded.generateHead?.(props) ?? loaded.head);
      },
      ...(declaration.pageConfig ? { pageConfig: declaration.pageConfig } : {}),
    };
    if (module.default) CsrLazyRoute.#loads.set(module.default, load);
    if (declaration.hasGuard)
      module.guard = marked(async (props) => {
        await atCall((loaded) => loaded.guard?.(props));
      });
    if (declaration.hasLoading)
      //? The fallback is drawn before the module that holds it has arrived, and redrawn by nothing once it has.
      module.Loading = ((props: FallbackProps) =>
        held.module
          ? loadingOf(props)
          : createElement(
              LazyFallback,
              { load, renderPath: Translator.getRenderPath(), draw: () => loadingOf(props) },
              props.children,
            )) as never;
    if (declaration.hasNotFound)
      module.NotFound = (async (props: never) => await atCall((loaded) => loaded.NotFound?.(props))) as never;
    if (declaration.hasError)
      module.Error = ((props: never) => (held.module?.Error as FallbackRender | undefined)?.(props) ?? null) as never;
    return module;
  }

  //? A guard the build did not see would never be asked, so that page refuses to draw; any other difference is drawn
  //? with what the module holds and logged, since only the build can be wrong about it.
  static #assertDeclared(key: string, declaration: CsrRouteDeclaration, module: LazyModule) {
    if (module.guard && !declaration.hasGuard)
      throw new WebkitError("guardNotBuilt", `[csr] ${key} has a guard its build did not declare; rebuild the app`);
    const differs = [
      !!module.guard !== !!declaration.hasGuard && "guard",
      !!module.Loading !== !!declaration.hasLoading && "loading",
      !!module.NotFound !== !!declaration.hasNotFound && "notFound",
      !!module.Error !== !!declaration.hasError && "error",
      CsrLazyRoute.#stable(module.pageConfig ?? null) !== CsrLazyRoute.#stable(declaration.pageConfig ?? null) &&
        "config",
      CsrLazyRoute.#stable((module.default as { [routeArgsMarker]?: unknown } | undefined)?.[routeArgsMarker]) !==
        CsrLazyRoute.#stable(declaration.args) && "args",
    ].filter((name) => !!name);
    if (differs.length)
      Logger.error(`[csr] ${key} differs from the route declaration it was built with: ${differs.join(", ")}`);
  }

  static #stable(value: unknown): string {
    return JSON.stringify(value ?? null, (_, inner: unknown) =>
      inner && typeof inner === "object" && !Array.isArray(inner)
        ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
        : inner,
    );
  }
}
