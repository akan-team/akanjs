import type { ComponentType, ReactNode } from "react";
// `react.react-server.js` (Bun's `react` under `--conditions react-server`) lacks the hooks and `Suspense`: a named
// import crashes RSC worker evaluation, so they are read off the namespace only when a wrapper using them renders.
import * as React from "react";
import { forwardRef, lazy as reactLazy } from "react";
import { LazyCode } from "./lazyCode";
import { needsBrowser } from "./needsBrowser";

const isServer = typeof window === "undefined";
const hasHooks = "useSyncExternalStore" in React;

/** `suspense`: a late chunk suspends only itself, not the route. Opt-in: under streaming the boundary's subtree
 * leaves the shell, which SEO snapshots, prerendering and pre-hydration E2E read. */
type LazyOption = { ssr?: boolean; suspense?: boolean; loading?: () => ReactNode };
type LazyProps = Record<string, unknown>;
type LoadedOf<Loaded> = Loaded extends { default: infer T } ? T : Loaded;
type LazyModule = { default: ComponentType<LazyProps> };

export interface LazyPreload {
  /** Fetches the code ahead, on a hover or once the page is idle: a piece already loaded is drawn at once. */
  preload: () => Promise<void>;
}

const normalizeLazyModule = <Loaded,>(loaded: Loaded): LazyModule => {
  if (loaded && typeof loaded === "object" && "default" in loaded) return loaded as LazyModule;
  return { default: loaded as ComponentType<LazyProps> };
};

/** `ssr: false` renders `loading` on the server and mounts the component only after hydration. */
export const lazy = <Loaded,>(loader: () => Promise<Loaded>, option?: LazyOption): LoadedOf<Loaded> & LazyPreload => {
  const ssrFalse = option?.ssr === false;
  const renderFallback = (): ReactNode => (option?.loading ? option.loading() : null);
  const piece = <Piece extends object>(component: Piece, preload: () => Promise<void>) =>
    Object.assign(component, { preload }) as unknown as LoadedOf<Loaded> & LazyPreload;
  if (isServer && ssrFalse) {
    const Stub = forwardRef<unknown, LazyProps>(() => {
      needsBrowser();
      return <>{renderFallback()}</>;
    });
    Stub.displayName = "LazySsrFalseStub";
    return piece(Stub, async () => undefined);
  }
  const code = new LazyCode(async () => normalizeLazyModule(await loader()));
  const LazyInner = reactLazy(() => code.read());

  if (!ssrFalse) {
    if (!option?.suspense) {
      const Bare = forwardRef<unknown, LazyProps>((props, ref) => <LazyInner {...props} ref={ref as never} />);
      Bare.displayName = "LazyWrapper";
      return piece(Bare, code.preload);
    }
    const boundaryOf = (props: LazyProps, ref: unknown) => (
      <React.Suspense fallback={renderFallback()}>
        <LazyInner {...props} ref={ref as never} />
      </React.Suspense>
    );
    //? Props reaching a boundary React has not hydrated yet make it drop the server's HTML for the fallback, so until
    //? the code is in, the boundary keeps the element the HTML was drawn from. A server component never hydrates.
    const Hydrating = forwardRef<unknown, LazyProps>((props, ref) => {
      const state = React.useSyncExternalStore(code.subscribe, code.state, LazyCode.served);
      const element = React.useMemo(() => boundaryOf(props, ref), [props, ref]);
      const [served] = React.useState(state === "served" ? element : null);
      return state === "late" && served ? served : element;
    });
    const Wrapper = hasHooks ? Hydrating : forwardRef<unknown, LazyProps>(boundaryOf);
    Wrapper.displayName = "LazyWrapper";
    return piece(Wrapper, code.preload);
  }

  const Gate = forwardRef<unknown, LazyProps>((props, ref) => {
    if (React.useSyncExternalStore(code.subscribe, code.state, LazyCode.served) === "served")
      return <>{renderFallback()}</>;
    return (
      <React.Suspense fallback={renderFallback()}>
        <LazyInner {...props} ref={ref as never} />
      </React.Suspense>
    );
  });
  Gate.displayName = "LazySsrFalseGate";
  return piece(Gate, code.preload);
};
