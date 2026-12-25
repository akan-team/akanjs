import { hmrHost, type HmrRefreshRuntime } from "./hmrHost";

interface CommittedRoot {
  containerInfo?: unknown;
  current: { memoizedState: { element?: unknown } | null };
}

interface DevtoolsHook {
  onCommitFiberRoot?: (rendererId: number, root: CommittedRoot, priority: unknown, didError?: boolean) => unknown;
}

const REFRESH_RUNTIME_SPECIFIER = "react-refresh/runtime";

//? A non-literal specifier keeps the bundler from resolving it: the page's import map names the dev server's copy.
const importRuntime = (specifier: string): Promise<{ default?: HmrRefreshRuntime } & HmrRefreshRuntime> =>
  import(specifier);

export class HmrReactRefresh {
  #runtime: HmrRefreshRuntime | null = null;
  #loading: Promise<HmrRefreshRuntime> | null = null;
  #pending: [type: unknown, id: string][] = [];
  #isPageGone = false;

  /** React took the whole page away, on an error no boundary caught. */
  get isPageGone() {
    return this.#isPageGone;
  }

  //? Bun's React Fast Refresh transform can emit top-level calls to these globals even when the page falls back to a
  //? full reload instead of applying React Refresh.
  installStubs() {
    const host = hmrHost();
    host.$RefreshReg$ =
      host.$RefreshReg$ ||
      ((type, id) => {
        if (this.#runtime) this.#runtime.register(type, id);
        else this.#pending.push([type, id]);
      });
    host.$RefreshSig$ = host.$RefreshSig$ || (() => (type: unknown) => type);
  }

  //? Before the application module graph loads: injected only on the first update is too late for React's renderer
  //? hook.
  preload() {
    this.#ensure().catch((err: unknown) => {
      console.warn("[akan-hmr] React Refresh runtime preload failed", err);
    });
  }

  #ensure(): Promise<HmrRefreshRuntime> {
    if (this.#loading) return this.#loading;
    this.#loading = importRuntime(REFRESH_RUNTIME_SPECIFIER).then((mod) => {
      const runtime = mod.default || mod;
      const host = hmrHost();
      if (!host.__AKAN_REACT_REFRESH_READY__) {
        this.#runtime = runtime;
        runtime.injectIntoGlobalHook(host);
        this.#watchPage((host as { __REACT_DEVTOOLS_GLOBAL_HOOK__?: DevtoolsHook }).__REACT_DEVTOOLS_GLOBAL_HOOK__);
        const register = (type: unknown, id: string) => runtime.register(type, id);
        host.$RefreshReg$ = register;
        host.$RefreshSig$ = runtime.createSignatureFunctionForTransform;
        for (const [type, id] of this.#pending) register(type, id);
        this.#pending = [];
        host.__AKAN_REACT_REFRESH_READY__ = true;
        host.__AKAN_REACT_REFRESH_RUNTIME__ = runtime;
      }
      return runtime;
    });
    return this.#loading;
  }

  //? React Refresh draws a root an error emptied again only where it saw the root's element, and `hydrateRoot` never
  //? shows it one: the page stays blank through the save that fixes it.
  #watchPage(hook: DevtoolsHook | undefined) {
    const commit = hook?.onCommitFiberRoot;
    if (!hook || !commit) return;
    hook.onCommitFiberRoot = (rendererId, root, priority, didError) => {
      if (root.containerInfo === document) this.#isPageGone = !!didError && !root.current.memoizedState?.element;
      return commit.call(hook, rendererId, root, priority, didError);
    };
  }
}
