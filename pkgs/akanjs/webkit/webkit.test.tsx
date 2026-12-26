import { afterEach, describe, expect, mock, test } from "bun:test";
import type { Location, PathRoute, RouteGuide } from "akanjs/client";
import { fakeElement, fakeReact, hooks, sameDeps } from "./hookHarness.fixture";
import { createRobotPage, createSitemapPage } from "./seoPages";

type RenderHookResult<T> = {
  get current(): T;
  rerender: (props?: unknown) => void;
  unmount: () => void;
};

const originalWindow = globalThis.window;
const originalDocument = globalThis.document;
const originalSetTimeout = globalThis.setTimeout;
const originalClearTimeout = globalThis.clearTimeout;
const originalSetInterval = globalThis.setInterval;
const originalClearInterval = globalThis.clearInterval;
const reactLazyLoaders: Array<() => Promise<unknown>> = [];
let hookEffectStates: Array<{ deps: unknown[] | undefined; cleanup?: () => undefined }> = [];

mock.module("react", () =>
  fakeReact({
    useEffect: (fn: () => (() => undefined) | undefined, deps?: unknown[]) => {
      const index = hooks.index++;
      const prev = hookEffectStates[index];
      if (prev && sameDeps(prev.deps, deps)) return;
      prev?.cleanup?.();
      const cleanup = fn();
      hookEffectStates[index] = { deps, cleanup: cleanup || undefined };
      if (cleanup) hooks.cleanups.push(cleanup);
    },
    lazy: (loader: () => Promise<unknown>) => {
      reactLazyLoaders.push(loader);
      return { loader };
    },
  }),
);
mock.module("react/jsx-dev-runtime", () => ({
  Fragment: ({ children }: { children: unknown }) => children,
  jsxDEV: (_type: unknown, props: { children?: unknown }) => props.children ?? null,
}));
mock.module("react/jsx-runtime", () => ({
  Fragment: ({ children }: { children: unknown }) => children,
  jsx: (_type: unknown, props: { children?: unknown }) => props.children ?? null,
  jsxs: (_type: unknown, props: { children?: unknown }) => props.children ?? null,
}));

const installWindow = ({
  href = "https://example.test/en/home?tab=a#hash",
  assign,
  replace,
}: {
  href?: string;
  assign?: (href: string) => void;
  replace?: (href: string) => void;
} = {}) => {
  const url = new URL(href);
  const body = { style: {} } as HTMLBodyElement;
  const document = {
    nodeType: 9,
    body,
    documentElement: fakeElement("html"),
    defaultView: null,
    createElement: fakeElement,
    getElementById: () => null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  } as unknown as Document;
  (document.documentElement as unknown as { ownerDocument: Document }).ownerDocument = document;
  const window = {
    location: {
      href,
      origin: url.origin,
      pathname: url.pathname,
      search: url.search,
      hash: url.hash,
      assign: assign ?? (() => undefined),
      replace: replace ?? (() => undefined),
    },
    document,
    HTMLIFrameElement: class HTMLIFrameElement {},
    Node: class Node {},
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  } as unknown as Window & typeof globalThis;
  (document as unknown as { defaultView: Window }).defaultView = window;

  Object.defineProperty(globalThis, "window", { value: window, configurable: true });
  Object.defineProperty(globalThis, "document", { value: document, configurable: true });
  Object.defineProperty(globalThis, "location", { value: window.location, configurable: true });
  return { window, document };
};

const renderHook = <T,>(hook: (props?: unknown) => T, initialProps?: unknown): RenderHookResult<T> => {
  let current: T;
  const render = (props?: unknown) => {
    hooks.index = 0;
    current = hook(props);
  };
  render(initialProps);
  return {
    get current() {
      return current;
    },
    rerender: render,
    unmount: () => {
      hooks.cleanups.splice(0).forEach((cleanup) => {
        cleanup();
      });
      hooks.index = 0;
      hooks.states.length = 0;
      hooks.memos.length = 0;
      hookEffectStates = [];
    },
  };
};

const tick = async () => {
  await Promise.resolve();
  await Promise.resolve();
};

class TimerController {
  private nextId = 1;
  private timeouts = new Map<number, { handler: () => void; delay: number }>();
  private intervals = new Map<number, { handler: () => void; delay: number }>();

  install() {
    globalThis.setTimeout = ((handler: TimerHandler, delay?: number, ...args: unknown[]) => {
      const id = this.nextId++;
      this.timeouts.set(id, {
        handler: () => {
          if (typeof handler === "function") handler(...args);
        },
        delay: delay ?? 0,
      });
      return id as unknown as ReturnType<typeof setTimeout>;
    }) as unknown as typeof setTimeout;
    globalThis.clearTimeout = ((id?: ReturnType<typeof setTimeout>) => {
      this.timeouts.delete(Number(id));
    }) as unknown as typeof clearTimeout;
    globalThis.setInterval = ((handler: TimerHandler, delay?: number, ...args: unknown[]) => {
      const id = this.nextId++;
      this.intervals.set(id, {
        handler: () => {
          if (typeof handler === "function") handler(...args);
        },
        delay: delay ?? 0,
      });
      return id as unknown as ReturnType<typeof setInterval>;
    }) as unknown as typeof setInterval;
    globalThis.clearInterval = ((id?: ReturnType<typeof setInterval>) => {
      this.intervals.delete(Number(id));
    }) as unknown as typeof clearInterval;
  }

  flushTimeouts() {
    const pending = [...this.timeouts.entries()];
    this.timeouts.clear();
    pending.forEach(([, timer]) => {
      timer.handler();
    });
  }

  tickIntervals() {
    [...this.intervals.values()].forEach((timer) => {
      timer.handler();
    });
  }

  get timeoutCount() {
    return this.timeouts.size;
  }

  get intervalCount() {
    return this.intervals.size;
  }
}

const makePathRoute = (path: string, pathSegments: string[], cache = false): PathRoute =>
  ({
    path,
    pathSegments,
    renderPage: { render: () => null },
    renderRootLayouts: [],
    renderLayouts: [],
    pageState: {
      transition: "none",
      topSafeArea: 0,
      bottomSafeArea: 0,
      topInset: 0,
      bottomInset: 0,
      gesture: true,
      cache,
    },
  }) as unknown as PathRoute;

const homeRoute = makePathRoute("/en/home", ["/", "/en", "/home"], true);
const detailRoute = makePathRoute("/en/items/:id", ["/", "/en", "/items", "/:id"], true);
const rootRouteGuide: RouteGuide = {
  pathSegment: "/",
  children: {
    "/en": {
      pathSegment: "/en",
      children: {
        "/home": { pathSegment: "/home", children: {}, pathRoute: homeRoute },
        "/items": {
          pathSegment: "/items",
          children: {
            "/:id": { pathSegment: "/:id", children: {}, pathRoute: detailRoute },
          },
        },
      },
    },
  },
};

afterEach(() => {
  Object.defineProperty(globalThis, "window", { value: originalWindow, configurable: true });
  Object.defineProperty(globalThis, "document", { value: originalDocument, configurable: true });
  Object.defineProperty(globalThis, "location", { value: originalWindow?.location, configurable: true });
  globalThis.setTimeout = originalSetTimeout;
  globalThis.clearTimeout = originalClearTimeout;
  globalThis.setInterval = originalSetInterval;
  globalThis.clearInterval = originalClearInterval;
  hooks.cleanups.splice(0);
  reactLazyLoaders.length = 0;
  hooks.index = 0;
  hooks.states.length = 0;
  hooks.memos.length = 0;
  hookEffectStates = [];
});

describe("page helpers", () => {
  test("creates robots config with defaults and overrides", () => {
    expect(createRobotPage("https://example.test")).toEqual({
      rules: { userAgent: "*", allow: "/", disallow: "/admin/" },
      sitemap: "https://example.test/sitemap.xml",
    });
    expect(
      createRobotPage("https://example.test", {
        rules: { userAgent: "Googlebot", allow: "/public", disallow: "/private" },
        sitemap: "https://ignored.test/custom.xml",
      }),
    ).toEqual({
      rules: { userAgent: "Googlebot", allow: "/public", disallow: "/private" },
      sitemap: "https://example.test/sitemap.xml",
    });
  });

  test("creates sitemap pages with shared lastModified", () => {
    const sitemap = createSitemapPage("https://example.test", ["/", "/about"]);

    expect(sitemap.map((entry) => entry.url)).toEqual(["https://example.test/", "https://example.test/about"]);
    expect(sitemap[0]?.lastModified).toBeInstanceOf(Date);
    expect(sitemap[0]?.lastModified).toBe(sitemap[1]?.lastModified);
  });
});

describe("routing and history hooks", () => {
  test("useLocation parses static, dynamic, query array, hash, and absolute hrefs", async () => {
    const { useLocation } = await import("./useLocation");
    installWindow({ href: "https://example.test/en/home" });
    const hook = renderHook(() => useLocation({ rootRouteGuide }));

    const home = hook.current.getLocation("https://example.test/en/home?tab=a&tab=b#section");
    const detail = hook.current.getLocation("/en/items/123?mode=edit");

    expect(home).toMatchObject({
      pathname: "/en/home",
      search: "tab=a&tab=b",
      searchParams: { tab: ["a", "b"] },
      hash: "section",
      pathRoute: homeRoute,
    });
    expect(detail).toMatchObject({
      pathname: "/en/items/123",
      params: { id: "123" },
      searchParams: { mode: "edit" },
      pathRoute: detailRoute,
    });
    hook.unmount();
  });

  test("useLocation redirects missing route to 404", async () => {
    const { useLocation } = await import("./useLocation");
    const assigned: string[] = [];
    installWindow({ assign: (href) => assigned.push(href) });
    const hook = renderHook(() => useLocation({ rootRouteGuide }));

    expect(() => hook.current.getLocation("/en/missing")).toThrow("Not found: /en/missing");
    expect(assigned).toEqual([]);
    hook.unmount();
  });

  test("useHistory tracks forward/back state, caches route locations, and keeps where each was left", async () => {
    const { useHistory } = await import("./useHistory");
    installWindow({ href: "https://example.test/en/home" });
    const firstLocation = {
      href: "/en/home",
      pathname: "/en/home",
      hash: "",
      pathRoute: homeRoute,
    } as Location;
    const secondLocation = {
      href: "/en/items/1",
      pathname: "/en/items/1",
      hash: "",
      pathRoute: detailRoute,
    } as Location;
    const hashLocation = {
      href: "/en/items/1#target",
      pathname: "/en/items/1",
      hash: "target",
      pathRoute: detailRoute,
    } as Location;
    const hook = renderHook(() => useHistory([firstLocation]));

    expect(hook.current.getCurrentLocation()).toBe(firstLocation);
    hook.current.setHistoryForward({ type: "push", location: secondLocation, scrollTop: 30 });
    expect(hook.current.history.current.type).toBe("forward");
    expect(hook.current.history.current.idx).toBe(1);
    expect(hook.current.getPrevLocation()).toBe(firstLocation);
    expect(hook.current.history.current.cachedLocationMap.get(detailRoute.path)).toBe(secondLocation);
    expect(hook.current.getScrollTop(firstLocation)).toBe(30);

    const replacement = { ...secondLocation, href: "/en/items/2" } as Location;
    hook.current.setHistoryForward({ type: "replace", location: replacement, scrollToTop: true });
    expect(hook.current.history.current.locations.at(-1)).toBe(replacement);
    expect(hook.current.history.current.idx).toBe(1);

    hook.current.setHistoryBack({ type: "back", location: replacement, scrollTop: 55 });
    expect(hook.current.history.current.type).toBe("back");
    expect(hook.current.history.current.idx).toBe(0);
    expect(hook.current.getNextLocation()).toBe(replacement);
    expect(hook.current.getScrollTop(hashLocation)).toBeNull();

    hook.current.setHistoryForward({ type: "push", location: hashLocation });
    hook.current.setHistoryBack({ type: "back", location: hashLocation, scrollTop: 640 });
    expect(hook.current.getScrollTop(hashLocation)).toBe(640);
    hook.current.setHistoryForward({ type: "popForward", location: firstLocation });
    expect(hook.current.getScrollTop(hashLocation)).toBe(640);
    hook.current.setHistoryForward({ type: "push", location: hashLocation });
    expect(hook.current.getScrollTop(hashLocation)).toBeNull();
    hook.unmount();
  });

  test("useHistory remembers the scroll of the pages last left, not of each one a long visit went through", async () => {
    const { useHistory } = await import("./useHistory");
    installWindow({ href: "https://example.test/en/items/0" });
    const itemAt = (id: number) =>
      ({ href: `/en/items/${id}`, pathname: `/en/items/${id}`, hash: "", pathRoute: detailRoute }) as Location;
    const hook = renderHook(() => useHistory([itemAt(0)]));
    for (let id = 1; id <= 1_000; id++)
      hook.current.setHistoryForward({ type: "replace", location: itemAt(id), scrollTop: id, scrollToTop: true });

    const { scrollMap, idxMap } = hook.current.history.current;
    expect([scrollMap.size, idxMap.size]).toEqual([200, 200]);
    expect(hook.current.getScrollTop(itemAt(999))).toBe(1_000);
    expect(hook.current.getScrollTop(itemAt(1))).toBe(0);
    hook.unmount();
  });
});

describe("promise and timer hooks", () => {
  test("useFetch handles immediate values and resolved promises", async () => {
    const { useFetch } = await import("./useFetch");
    installWindow();
    const immediate = renderHook(() => useFetch("ready"));
    expect(immediate.current).toEqual({ fulfilled: true, value: "ready" });
    immediate.unmount();

    const promise = Promise.resolve("done");
    const hook = renderHook(() => useFetch(promise));
    expect(hook.current).toEqual({ fulfilled: false, value: null });
    await tick();
    hook.rerender();
    expect(hook.current).toEqual({ fulfilled: true, value: "done" });
    hook.unmount();
  });

  test("useFetch follows a new promise and drops the one it replaced", async () => {
    const { useFetch } = await import("./useFetch");
    installWindow();
    let resolveFirst: (value: string) => void = () => undefined;
    const first = new Promise<string>((resolve) => {
      resolveFirst = resolve;
    });
    const second = Promise.resolve("second");
    const hook = renderHook((promise) => useFetch(promise as Promise<string>), first);

    hook.rerender(second);
    resolveFirst("first");
    await tick();
    hook.rerender(second);
    expect(hook.current).toEqual({ fulfilled: true, value: "second" });

    const third = Promise.resolve("third");
    hook.rerender(third);
    expect(hook.current).toEqual({ fulfilled: false, value: null });
    await tick();
    hook.rerender(third);
    expect(hook.current).toEqual({ fulfilled: true, value: "third" });
    hook.unmount();
  });

  test("useFetch cancels updates on unmount and formats errors", async () => {
    const { useFetch } = await import("./useFetch");
    installWindow();
    let resolvePromise: (value: string) => void = () => undefined;
    const promise = new Promise<string>((resolve) => {
      resolvePromise = resolve;
    });
    const cancelled = renderHook(() => useFetch(promise));
    cancelled.unmount();
    resolvePromise("late");
    await tick();
    expect(cancelled.current).toEqual({ fulfilled: false, value: null });

    const errors: string[] = [];
    const rejection = Promise.reject(new Error("boom"));
    rejection.catch(() => undefined);
    expect(() => renderHook(() => useFetch(rejection, { onError: (error) => errors.push(error) }))).not.toThrow();
    await tick();
    expect(errors).toEqual(["Error: boom"]);
  });

  test("useFetchFn memoizes factory by dependencies", async () => {
    const { useFetchFn } = await import("./useFetch");
    installWindow();
    let calls = 0;
    const hook = renderHook(
      (dep) =>
        useFetchFn(() => {
          calls += 1;
          return `value:${dep}`;
        }, [dep]),
      "a",
    );

    expect(hook.current).toEqual({ fulfilled: true, value: "value:a" });
    hook.rerender("a");
    expect(calls).toBe(1);
    hook.rerender("b");
    expect(hook.current).toEqual({ fulfilled: true, value: "value:b" });
    expect(calls).toBe(2);
    hook.unmount();
  });

  test("debounce, throttle, and interval hooks use timers correctly", async () => {
    const { useDebounce } = await import("./useDebounce");
    const { useInterval } = await import("./useInterval");
    const { useThrottle } = await import("./useThrottle");
    installWindow();
    const timers = new TimerController();
    timers.install();
    const debouncedValues: string[] = [];
    const throttledValues: string[] = [];
    const intervalValues: string[] = [];

    const debounceHook = renderHook(() => useDebounce((value: string) => debouncedValues.push(value), 100));
    debounceHook.current("a");
    debounceHook.current("b");
    expect(timers.timeoutCount).toBe(1);
    timers.flushTimeouts();
    expect(debouncedValues).toEqual(["b"]);
    debounceHook.unmount();

    const throttleHook = renderHook(() => useThrottle((value: string) => throttledValues.push(value), 100, []));
    throttleHook.current("a");
    throttleHook.current("b");
    expect(throttledValues).toEqual(["a"]);
    timers.flushTimeouts();
    throttleHook.current("c");
    expect(throttledValues).toEqual(["a", "c"]);
    throttleHook.unmount();

    let intervalLabel = "first";
    const intervalHook = renderHook(() => useInterval(() => intervalValues.push(intervalLabel), 100));
    timers.tickIntervals();
    intervalLabel = "second";
    intervalHook.rerender();
    timers.tickIntervals();
    expect(intervalValues).toEqual(["first", "second"]);
    intervalHook.unmount();
    expect(timers.intervalCount).toBe(0);
  });

  test("an interval, a debounce and a throttle longer than a timer holds wait, and do not run at once", async () => {
    const { useDebounce } = await import("./useDebounce");
    const { useInterval } = await import("./useInterval");
    const { useThrottle } = await import("./useThrottle");
    installWindow();
    const ran: string[] = [];
    const month = 30 * 24 * 60 * 60 * 1000;

    const interval = renderHook(() => useInterval(() => void ran.push("interval"), Number.POSITIVE_INFINITY));
    await Bun.sleep(10);
    expect(ran).toEqual([]);
    interval.unmount();

    const debounce = renderHook(() => useDebounce(() => ran.push("debounce"), month));
    debounce.current();
    await Bun.sleep(10);
    expect(ran).toEqual([]);
    debounce.unmount();

    const throttle = renderHook(() => useThrottle(() => ran.push("throttle"), month));
    ran.length = 0;
    throttle.current();
    await Bun.sleep(10);
    throttle.current();
    expect(ran).toEqual(["throttle"]);
    throttle.unmount();
  });

  test("useInterval leaves out the turns that come while its last run is still out", async () => {
    const { useInterval } = await import("./useInterval");
    installWindow();
    const timers = new TimerController();
    timers.install();
    let runs = 0;
    let end: () => void = () => undefined;
    const hook = renderHook(() =>
      useInterval(() => {
        runs += 1;
        return new Promise<void>((resolve) => (end = resolve));
      }, 100),
    );
    timers.tickIntervals();
    timers.tickIntervals();
    expect(runs).toBe(1);
    end();
    await Promise.resolve();
    await Promise.resolve();
    timers.tickIntervals();
    expect(runs).toBe(2);
    hook.unmount();
  });

  test("useDebounce keeps one timer across renders, runs the latest callback, and runs a pending call at unmount", async () => {
    const { useDebounce } = await import("./useDebounce");
    installWindow();
    const timers = new TimerController();
    timers.install();
    const searched: string[] = [];
    let searchText = "";
    const hook = renderHook(() => useDebounce((text: string) => searched.push(`${searchText}:${text}`), 300));
    for (const text of ["a", "ab", "abc"]) {
      hook.current(text);
      searchText = text;
      hook.rerender();
    }
    expect(timers.timeoutCount).toBe(1);
    timers.flushTimeouts();
    expect(searched).toEqual(["abc:abc"]);

    hook.current("abcd");
    hook.unmount();
    expect(searched).toEqual(["abc:abc", "abc:abcd"]);
    expect(timers.timeoutCount).toBe(0);
  });
});

describe("lazy loading", () => {
  test("returns server fallback stub for ssr false without invoking loader", async () => {
    const { lazy } = await import("./lazy");
    installWindow();
    Object.defineProperty(globalThis, "window", { value: undefined, configurable: true });
    let loaded = false;
    const LazyComponent = lazy(
      async () => {
        loaded = true;
        return { default: () => "Loaded" };
      },
      { ssr: false, loading: () => "Loading" },
    ) as (props: Record<string, unknown>) => unknown;

    expect(loaded).toBe(false);
    expect(LazyComponent({})).toBeDefined();
  });

  test("returns wrappers for default and client ssr false paths", async () => {
    const { lazy } = await import("./lazy");
    installWindow();
    const DefaultLazy = lazy(async () => ({ default: () => "Loaded" })) as { displayName?: string };
    const ClientGate = lazy(async () => ({ default: () => "Loaded" }), {
      ssr: false,
      loading: () => "Loading",
    }) as { displayName?: string };

    expect(DefaultLazy.displayName).toBe("LazyWrapper");
    expect(ClientGate.displayName).toBe("LazySsrFalseStub");
  });

  test("normalizes direct component loader results for React lazy", async () => {
    const { lazy } = await import("./lazy");
    installWindow();
    const Loaded = () => "Loaded";

    lazy(async () => Loaded);

    const loader = reactLazyLoaders.at(-1);
    expect(loader).toBeDefined();
    await expect(loader?.()).resolves.toEqual({ default: Loaded });
  });
});
