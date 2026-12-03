import {
  type LayoutModule,
  type PageConfig,
  type PageModule,
  type ResolvedRouteModule,
  type RouteModuleSource,
  resolveRouteModule,
  routeArgsMarker,
  Translator,
} from "akanjs/client";
import { Logger } from "akanjs/common";
import { createElement, type ReactNode, useEffect, useState } from "react";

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
  static moduleOf({ key, kind, pattern, loader, declaration, check }: LazyRouteOption): LazyModule {
    const held: { module?: LazyModule; loading?: Promise<LazyModule> } = {};
    const load = () => {
      held.loading ??= loader().then(
        (source) => {
          const resolved = resolveRouteModule(source, key, { kind, pattern });
          check(resolved);
          const module = resolved.module as LazyModule;
          CsrLazyRoute.#assertDeclared(key, declaration, module);
          held.module = module;
          return module;
        },
        (error: unknown) => {
          held.loading = undefined;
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
    const atCall = <Result,>(run: (loaded: LazyModule) => Result): Result | Promise<Result> => {
      if (held.module) return run(held.module);
      const path = Translator.getRenderPath();
      return load().then((loaded) => Translator.renderAt(path, () => run(loaded)));
    };
    const module: LazyModule = {
      default: marked(async (props: never) => {
        return await atCall((loaded) => {
          if (!loaded.default) throw new Error(`[route-convention] ${key} has no default export`);
          return loaded.default(props);
        });
      }) as never,
      ...(declaration.pageConfig ? { pageConfig: declaration.pageConfig } : {}),
    };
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
      throw new Error(`[csr] ${key} has a guard its build did not declare; rebuild the app`);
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
