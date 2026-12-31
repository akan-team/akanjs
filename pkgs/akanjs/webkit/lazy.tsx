import type { ComponentType, ReactNode } from "react";
// `react.react-server.js` (Bun's `react` under `--conditions react-server`) lacks the hooks and `Suspense`: a named
// import crashes RSC worker evaluation, so they are read off the namespace only when a wrapper using them renders.
import * as React from "react";
import { forwardRef } from "react";
import { LateCodeHold } from "./LateCodeHold";
import { LateCodeHoldReference } from "./lateCodeHoldReference";
import { LazyCode } from "./lazyCode";
import { LazyPart } from "./lazyPart";
import { needsBrowser } from "./needsBrowser";

const isServer = typeof window === "undefined";
const hasHooks = "useSyncExternalStore" in React;

//? From a server page it is a client reference whose code the page has: one still to load would hold up the fallback it
//? stands beside, and in a boundary of its own React shows it 300 ms after, when `navigate` has answered.
const holdOf = (): ReactNode => {
  const Hold = hasHooks ? LateCodeHold : LateCodeHoldReference.current;
  return Hold ? <Hold /> : null;
};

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
  const { Part } = new LazyPart(code, renderFallback);
  const bareOf = (props: LazyProps, ref: unknown) => React.createElement(Part, { ...props, ref } as LazyProps);
  const waiting = () => (
    <>
      {renderFallback()}
      {holdOf()}
    </>
  );
  const boundaryOf = (props: LazyProps, ref: unknown) => (
    <React.Suspense fallback={waiting()}>{bareOf(props, ref)}</React.Suspense>
  );

  if (!ssrFalse) {
    if (!option?.suspense) {
      const Bare = forwardRef<unknown, LazyProps>(bareOf);
      Bare.displayName = "LazyWrapper";
      return piece(Bare, code.preload);
    }
    //? Props reaching a boundary React has not hydrated yet make it drop the server's HTML for the fallback, so until
    //? then the boundary keeps the element the HTML was drawn from: it hydrates only after the code is in, which a
    //? deferred value waits for. A server component never hydrates.
    const Hydrating = forwardRef<unknown, LazyProps>((props, ref) => {
      const state = React.useSyncExternalStore(code.subscribe, code.state, LazyCode.served);
      const element = React.useMemo(() => boundaryOf(props, ref), [props, ref]);
      const [served] = React.useState(state === "served" ? element : null);
      const isHydrated = React.useDeferredValue(state === "loaded");
      return served && !isHydrated ? served : element;
    });
    const Wrapper = hasHooks ? Hydrating : forwardRef<unknown, LazyProps>(boundaryOf);
    Wrapper.displayName = "LazyWrapper";
    return piece(Wrapper, code.preload);
  }

  const Gate = forwardRef<unknown, LazyProps>((props, ref) => {
    if (React.useSyncExternalStore(code.subscribe, code.state, LazyCode.served) === "served")
      return <>{renderFallback()}</>;
    return boundaryOf(props, ref);
  });
  Gate.displayName = "LazySsrFalseGate";
  return piece(Gate, code.preload);
};
