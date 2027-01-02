import { afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { AkanError } from "../base/akanError";
import { CookieJar } from "../common/cookieJar";
import { interpolateTranslation } from "../common/interpolateTranslation";
import { LangChoice } from "../common/langChoice";
import { LocalePath } from "../common/localePath";
import { pathGetLoose } from "../common/objectPath";
import { parseSearchParams } from "../common/parseSearchParams";
import { originFromRequest } from "../common/requestOrigin";
import { trimSlashes } from "../common/trimSlashes";
import type { RouteOptions, RouterInstance } from "./router";

type Side = "server" | "client";

const envState = {
  side: "client" as Side,
  operationMode: "local",
  basePaths: "admin,console",
  localePrefix: "always" as "always" | "as-needed",
};
const requestState = {
  request: undefined as Request | undefined,
  headers: new Map<string, string>(),
  renderSearch: undefined as string | undefined,
};
const messages: unknown[] = [];
const messageTargets: unknown[] = [];
const warnings: string[] = [];
const errors: string[] = [];
const windowListeners = new Map<string, Array<(event: { state: unknown }) => void>>();
const timeoutCallbacks: Array<() => void> = [];

beforeAll(() => {
  mock.module("akanjs/base", () => ({
    AkanError,
    getMountPath: () => "",
    getEnv: () => ({
      side: envState.side,
      renderMode: "csr",
      appName: "test-app",
      environment: "debug",
      operationMode: envState.operationMode,
    }),
  }));
  mock.module("akanjs/common", () => ({
    Logger: Object.assign(
      class Logger {
        log() {}
        verbose() {}
        info() {}
        warn() {}
        error() {}
      },
      {
        log: () => undefined,
        verbose: () => undefined,
        info: () => undefined,
        warn: (message: string) => {
          warnings.push(message);
        },
        error: (message: string) => {
          errors.push(message);
        },
      },
    ),
    parseAkanI18nEnv: () => ({ locales: ["en", "ko"], defaultLocale: "en", localePrefix: envState.localePrefix }),
    LocalePath,
    parseSearchParams,
    LangChoice,
    CookieJar,
    parseBasePaths: (value?: string) => (value ? value.split(",").filter(Boolean) : []),
    pathGet: (path: string, obj: Record<string, unknown>, separator = ".", fallback?: unknown) =>
      path.split(separator).reduce<unknown>((acc, key) => {
        if (!acc || typeof acc !== "object") return fallback;
        return (acc as Record<string, unknown>)[key] ?? fallback;
      }, obj),
    interpolateTranslation,
    originFromRequest,
    pathGetLoose,
    trimSlashes,
    getBasePathFromPathname: (
      pathname: string,
      opts: { basePaths: Set<string>; i18n: { locales: string[] }; headerBasePath?: string },
    ) => {
      if (opts.headerBasePath) return opts.headerBasePath;
      const [, lang, base] = pathname.split("/");
      return opts.i18n.locales.includes(lang ?? "") && base && opts.basePaths.has(base) ? base : null;
    },
  }));
  mock.module("akanjs/fetch", () => ({
    FetchClient: {
      build: () => ({ fetch: { setJwt: () => undefined }, sig: {} }),
    },
    defaultAccount: { appName: "test-app", environment: "debug" },
    requestStorage: {
      getStore: () => requestState.request,
    },
    getRequest: () => requestState.request,
    headers: () => requestState.headers,
    untrackedRequest: () => requestState.request,
    untrackedHeaders: () => requestState.headers,
    getRequestRenderSearch: () => requestState.renderSearch,
  }));
});

const installClientWindow = (pathname = "/en/admin/current", search = "", hash = "") => {
  const origin = "https://example.test";
  Object.defineProperty(globalThis, "window", {
    value: {
      location: { origin, host: "example.test", href: `${origin}${pathname}${search}${hash}`, pathname, search, hash },
      parent: {
        postMessage: (message: unknown, target: unknown) => {
          messages.push(message);
          messageTargets.push(target);
        },
      },
      addEventListener: (type: string, listener: (event: { state: unknown }) => void) =>
        windowListeners.set(type, [...(windowListeners.get(type) ?? []), listener]),
    },
    configurable: true,
  });
  Object.defineProperty(globalThis, "document", {
    value: { referrer: "https://example.test/en/admin/previous", querySelectorAll: () => [] },
    configurable: true,
  });
  Object.defineProperty(globalThis, "location", {
    value: { pathname, search, hash, href: `${origin}${pathname}${search}${hash}` },
    configurable: true,
  });
};

const installHistory = () => {
  const history = {
    state: null as unknown,
    replaceState: (state: unknown) => {
      history.state = state;
    },
  };
  Object.assign(window, { history });
  return history;
};

const popTo = (pathname: string, state: unknown = null) => {
  Object.assign(window.location, { pathname, search: "", hash: "" });
  for (const listener of windowListeners.get("popstate") ?? []) listener({ state });
};

//? A session history whose traversals land a tick later, as a browser's do; `shown` is what a shell's own popstate
//? listener, registered after the router's, gets to draw.
const installSessionHistory = (pathname: string) => {
  installClientWindow(pathname);
  const entries: { state: unknown; pathname: string }[] = [{ state: null, pathname }];
  const shown: string[] = [];
  let idx = 0;
  const show = (path: string) =>
    Object.assign(window.location, { pathname: path, href: `https://example.test${path}` });
  const traverse = (delta: number) => {
    if (!entries[idx + delta]) return;
    idx += delta;
    const entry = entries[idx];
    show(entry.pathname);
    let isStopped = false;
    const event = { state: entry.state, stopImmediatePropagation: () => (isStopped = true) };
    for (const listener of windowListeners.get("popstate") ?? []) {
      listener(event);
      if (isStopped) return;
    }
    shown.push(entry.pathname);
  };
  const history = {
    get state() {
      return entries[idx].state;
    },
    pushState: (state: unknown, _title: string, href: string) => {
      entries.splice(idx + 1, entries.length, { state, pathname: href });
      idx += 1;
      show(href);
    },
    replaceState: (state: unknown, _title: string, href?: string) => {
      entries[idx] = { state, pathname: href ?? entries[idx].pathname };
      if (href) show(href);
    },
    go: (delta: number) => setTimeout(() => traverse(delta), 0),
    back: () => setTimeout(() => traverse(-1), 0),
  };
  Object.assign(window, { history });
  //? Turns, not one wait: on a stalled machine a 5 ms timer fires before the traversal queued after it.
  const settle = async () => {
    for (let turn = 0; turn < 10; turn++) await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return {
    shown,
    settle,
    at: () => entries[idx].pathname,
    browserBack: () => traverse(-1),
    browserForward: () => traverse(1),
  };
};

const inPlace = { scrollToTop: false, staysInPlace: true };

const recordingRouter = (calls: unknown[]): RouterInstance => ({
  push: (href, options) => {
    calls.push(["push", href, options]);
  },
  replace: (href, options) => {
    calls.push(["replace", href, options]);
  },
  back: (options) => {
    calls.push(["back", options]);
  },
  refresh: () => calls.push(["refresh"]),
});

const queueTimeouts = () => {
  const originalSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = ((handler: TimerHandler) => {
    timeoutCallbacks.push(() => {
      if (typeof handler === "function") handler();
    });
    return timeoutCallbacks.length as unknown as ReturnType<typeof setTimeout>;
  }) as unknown as typeof setTimeout;
  return () => {
    globalThis.setTimeout = originalSetTimeout;
  };
};

const flushTimeouts = () => {
  for (const callback of timeoutCallbacks.splice(0)) callback();
};

afterEach(() => {
  envState.side = "client";
  envState.operationMode = "local";
  envState.basePaths = "admin,console";
  envState.localePrefix = "always";
  process.env.AKAN_PUBLIC_BASE_PATHS = envState.basePaths;
  requestState.request = undefined;
  requestState.headers = new Map();
  messages.length = 0;
  messageTargets.length = 0;
  warnings.length = 0;
  errors.length = 0;
  windowListeners.clear();
  timeoutCallbacks.length = 0;
  globalThis.__AKAN_ROUTER__ = undefined;
  Object.defineProperty(globalThis, "window", { value: undefined, configurable: true });
  Object.defineProperty(globalThis, "document", { value: undefined, configurable: true });
  Object.defineProperty(globalThis, "location", { value: undefined, configurable: true });
});

describe("router", () => {
  test("normalizes paths with language, prefix, query, hash, root, and absolute hrefs", async () => {
    const { getPathInfo, normalizeDeepLinkHref } = await import("./router");

    expect(getPathInfo("/en/admin/users?tab=a#bio", "en", "admin")).toEqual({
      path: "/users",
      pathname: "/en/admin/users",
      search: "tab=a",
      hash: "bio",
      href: "/en/admin/users?tab=a#bio",
    });
    expect(getPathInfo("/en/admin", "en", "admin").path).toBe("/");
    expect(getPathInfo("/users", "ko", "").href).toBe("/ko/users");
    expect(getPathInfo("https://external.test/path", "en", "admin").pathname).toBe("https://external.test/path");
    expect(getPathInfo("HTTPS://external.test/path", "en", "").href).toBe("HTTPS://external.test/path");
    expect(getPathInfo("Http://external.test/p?q=1#h", "en", "").href).toBe("Http://external.test/p?q=1#h");
    expect(getPathInfo("//evil.test/x", "en", "").href).toBe("/en//evil.test/x");
    expect(getPathInfo("/\\evil.test/x", "en", "").href.startsWith("/en/")).toBe(true);
    expect(getPathInfo("javascript:alert(1)", "en", "").href).toBe("/enjavascript:alert(1)");
    expect(getPathInfo("/en/officers", "en", "office").path).toBe("/officers");
    expect(getPathInfo("/officers?tab=a", "en", "office").href).toBe("/en/office/officers?tab=a");
    expect(getPathInfo("/en/office/officers", "en", "office").path).toBe("/officers");
    expect(normalizeDeepLinkHref("minimal://orders/detail")).toBe("/orders/detail");
    expect(normalizeDeepLinkHref("minimal://wishlists/camera?deepLink=true#preview")).toBe(
      "/wishlists/camera?deepLink=true#preview",
    );
    expect(normalizeDeepLinkHref("https://localhost:8283/orders/detail")).toBe("/orders/detail");
    expect(normalizeDeepLinkHref("/en/orders/detail?tab=a", "app://localhost")).toBe("/en/orders/detail?tab=a");
  });

  test("resolves deep link stacks with route manifest and indexPath fallback", async () => {
    envState.side = "client";
    installClientWindow("/en/admin/explore");
    let historyState: unknown = null;
    const historyStub = {
      state: null as unknown,
      replaceState: (state: unknown) => {
        historyState = state;
        historyStub.state = state;
      },
    };
    Object.assign(window, { history: historyStub, addEventListener: () => undefined });
    const calls: unknown[] = [];
    const restoreTimeout = queueTimeouts();
    const { router } = await import("./router");

    router.init({
      type: "csr",
      lang: "en",
      prefix: "admin",
      routeManifest: [
        "/",
        "/:lang/explore",
        "/:lang/wishlists",
        "/:lang/wishlists/camera",
        "/:lang/orders/detail",
        "/:lang/profile",
        "/:lang/profile/self",
        "/:lang/profile/self/edit",
      ],
      indexPath: "/explore",
      router: recordingRouter(calls),
    });

    expect(historyState).toEqual({ __akanRouter: { idx: 0 } });
    expect(router.resolveDeepLinkStack("/wishlists/camera?deepLink=true#preview")).toEqual([
      "/wishlists",
      "/wishlists/camera?deepLink=true#preview",
    ]);
    expect(router.resolveDeepLinkStack("minimal://orders/detail")).toEqual(["/explore", "/orders/detail"]);
    expect(router.resolveDeepLinkStack("minimal://profile/self/edit")).toEqual([
      "/profile",
      "/profile/self",
      "/profile/self/edit",
    ]);
    expect(router.resolveDeepLinkStack("/missing")).toEqual([]);
    expect(router.resolveDeepLinkStack("https://example.test/ko/admin/orders/detail")).toEqual([
      "/explore",
      "/orders/detail",
    ]);
    expect(router.resolveDeepLinkStack("/en/wishlists/camera")).toEqual(["/wishlists", "/wishlists/camera"]);

    expect(router.enterDeepLink("minimal://profile/self/edit", { resetStack: true })).toBe(true);
    expect(calls).toEqual([]);
    timeoutCallbacks.shift()?.();
    expect(calls).toEqual([["replace", "/en/admin/profile", {}]]);
    timeoutCallbacks.shift()?.();
    expect(calls.at(-1)).toEqual(["push", "/en/admin/profile/self", {}]);
    timeoutCallbacks.shift()?.();
    expect(calls).toEqual([
      ["replace", "/en/admin/profile", {}],
      ["push", "/en/admin/profile/self", {}],
      ["push", "/en/admin/profile/self/edit", {}],
    ]);
    expect(router.canGoBack()).toBe(true);
    restoreTimeout();
  });

  const orgRoutes = [
    "/",
    "/:lang/office/home",
    "/:lang/office/org/:orgId",
    "/:lang/office/org/:orgId/chat",
    "/:lang/office/org/:orgId/chat/:channelId",
    "/:lang/office/org/:orgId/chat/:channelId/thread/:threadId",
    "/:lang/office/org/:orgId/pageBlock/archive",
    "/:lang/office/org/:orgId/pageBlock/:pageBlockId",
  ];
  const orgStackOn = {
    "/:lang/office/org/:orgId/chat/:channelId": "/org/:orgId",
    "/:lang/office/org/:orgId/chat/:channelId/thread/:threadId": "/org/:orgId/chat/:channelId",
  };
  const initOrgRouter = async (
    calls: unknown[],
    stackOn?: { [route: string]: string },
    instance: Partial<RouterInstance> = {},
  ) => {
    envState.side = "client";
    envState.basePaths = "office";
    installClientWindow("/en/office/home");
    const historyStub = {
      state: null as unknown,
      replaceState: (state: unknown) => {
        historyStub.state = state;
      },
    };
    Object.assign(window, { history: historyStub, addEventListener: () => undefined });
    const { router } = await import("./router");
    router.init({
      type: "csr",
      lang: "en",
      prefix: "office",
      routeManifest: { routes: orgRoutes, ...(stackOn ? { stackOn } : {}) },
      indexPath: "/home",
      router: { ...recordingRouter(calls), ...instance },
    });
    return router;
  };

  test("the destination is a replace's address from the call, before its turn comes, and the page on screen once nothing loads", async () => {
    const calls: unknown[] = [];
    const restoreTimeout = queueTimeouts();
    const router = await initOrgRouter(calls);
    const start = router.getDestination();
    expect([start.path, start.searchParams]).toEqual([router.getPath(), {}]);

    router.replace("/org/o1?sort=new");
    const asked = router.getDestination();
    expect(asked).toEqual({
      href: "/en/office/org/o1?sort=new",
      pathname: "/en/office/org/o1",
      path: "/org/o1",
      searchParams: { sort: "new" },
    });
    router.replace(`${asked.path}?${new URLSearchParams({ sort: "new", tag: "a" })}`);
    expect(router.getDestination().searchParams).toEqual({ sort: "new", tag: "a" });
    router.push("/home");
    expect(router.getDestination().path).toBe(start.path);
    flushTimeouts();
    restoreTimeout();

    expect(router.getDestination().path).toBe(start.path);
    envState.side = "server";
    expect(() => router.getDestination()).toThrow("client side");
  });

  test("resolves a deep link to a route with params, which a cold start used to drop", async () => {
    const router = await initOrgRouter([]);

    expect(router.resolveDeepLinkStack("/org/o1/chat/c1")).toEqual(["/org/o1", "/org/o1/chat", "/org/o1/chat/c1"]);
    expect(router.resolveDeepLinkStack("suite://org/o1/chat/c1?threadId=t1")).toEqual([
      "/org/o1",
      "/org/o1/chat",
      "/org/o1/chat/c1?threadId=t1",
    ]);
    expect(router.resolveDeepLinkStack("/org/o1/pageBlock/archive")).toEqual(["/org/o1", "/org/o1/pageBlock/archive"]);
    expect(router.resolveDeepLinkStack("/org/o1/pageBlock/p1")).toEqual(["/org/o1", "/org/o1/pageBlock/p1"]);
    expect(router.resolveDeepLinkStack("/org/o1")).toEqual(["/home", "/org/o1"]);
    expect(router.resolveDeepLinkStack("/org/o1/missing/x")).toEqual([]);
  });

  test("lays the screens a route's stackOn names under a deep link, and stops at a route naming itself", async () => {
    const calls: unknown[] = [];
    const restoreTimeout = queueTimeouts();
    const router = await initOrgRouter(calls, {
      "/:lang/office/org/:orgId": "/org/:orgId",
      "/:lang/office/org/:orgId/chat": "/org/:orgId",
      "/:lang/office/org/:orgId/chat/:channelId": "/org/:orgId",
      "/:lang/office/org/:orgId/chat/:channelId/thread/:threadId": "/org/:orgId/chat/:channelId",
      "/:lang/office/org/:orgId/pageBlock/:pageBlockId": "/org/:orgId/missing",
    });

    expect(router.resolveDeepLinkStack("/org/o1/chat/c1?threadId=t1")).toEqual([
      "/org/o1",
      "/org/o1/chat/c1?threadId=t1",
    ]);
    expect(router.resolveDeepLinkStack("/org/o1/chat/c1/thread/t1")).toEqual([
      "/org/o1",
      "/org/o1/chat/c1",
      "/org/o1/chat/c1/thread/t1",
    ]);
    expect(router.resolveDeepLinkStack("/org/o1")).toEqual(["/home", "/org/o1"]);
    expect(router.resolveDeepLinkStack("/org/o1/pageBlock/p1")).toEqual(["/org/o1", "/org/o1/pageBlock/p1"]);

    expect(router.enterDeepLink("/org/o1/chat/c1/thread/t1", { resetStack: true })).toBe(true);
    flushTimeouts();
    flushTimeouts();
    expect(calls).toEqual([
      ["replace", "/en/office/org/o1", {}],
      ["push", "/en/office/org/o1/chat/c1", {}],
      ["push", "/en/office/org/o1/chat/c1/thread/t1", {}],
    ]);
    restoreTimeout();
  });

  test("a CSR app opens a deep link in one move that carries the pages under it", async () => {
    const calls: unknown[] = [];
    const under: string[][] = [];
    const restoreTimeout = queueTimeouts();
    const { LaidUnder } = await import("./laidUnder");
    const record = (kind: string) => (href: string, options?: object) => {
      calls.push([kind, href]);
      under.push(LaidUnder.of(options));
    };
    const router = await initOrgRouter([], orgStackOn, {
      push: record("push"),
      replace: record("replace"),
      laysUnder: true,
    });

    expect(router.enterDeepLink("/org/o1/chat/c1/thread/t1")).toBe(true);
    for (let i = 0; i < 3; i++) flushTimeouts();
    expect(router.enterDeepLink("/org/o1/chat/c1", { resetStack: true })).toBe(true);
    for (let i = 0; i < 3; i++) flushTimeouts();
    expect(calls).toEqual([
      ["push", "/en/office/org/o1/chat/c1/thread/t1"],
      ["replace", "/en/office/org/o1/chat/c1"],
    ]);
    expect(under).toEqual([["/en/office/org/o1", "/en/office/org/o1/chat/c1"], ["/en/office/org/o1"]]);
    restoreTimeout();
  });

  test("opened page by page, a deep link stops at what the visitor presses, not at a page that leaves by itself", async () => {
    const calls: unknown[] = [];
    const restoreTimeout = queueTimeouts();
    const router = await initOrgRouter(calls, orgStackOn);
    const { VisitorMove } = await import("./visitorMove");
    const enter = async (then: () => void) => {
      calls.length = 0;
      expect(router.enterDeepLink("/org/o1/chat/c1")).toBe(true);
      then();
      for (let i = 0; i < 3; i++) flushTimeouts();
      return (calls as [string, string][]).map(([kind, to]) => `${kind} ${to}`);
    };

    expect(await enter(() => void router.push("/org/o2"))).toEqual([
      "push /en/office/org/o1",
      "push /en/office/org/o2",
      "push /en/office/org/o1/chat/c1",
    ]);
    expect(await enter(() => VisitorMove.make(() => void router.push("/org/o2")))).toEqual([
      "push /en/office/org/o1",
      "push /en/office/org/o2",
    ]);
    restoreTimeout();
  });

  test("a deep link naming a locale opens in it, cold or into a running app, once that locale's texts are in", async () => {
    const calls: unknown[] = [];
    const restoreTimeout = queueTimeouts();
    const router = await initOrgRouter(calls);
    const { TranslatorState } = await import("./translatorState");
    const texts = Promise.withResolvers<boolean>();
    TranslatorState.get().locales = { pending: (lang) => (lang === "ko" ? texts.promise : null) };
    const enter = async (href: string, resetStack: boolean) => {
      calls.length = 0;
      expect(router.enterDeepLink(href, { resetStack })).toBe(true);
      await texts.promise;
      for (let i = 0; i < 4; i++) flushTimeouts();
      return (calls as [string, string][]).map(([kind, to]) => `${kind} ${to}`);
    };

    expect(router.enterDeepLink("suite://ko/org/o1/chat/c1")).toBe(true);
    flushTimeouts();
    expect(calls).toEqual([]);
    texts.resolve(true);
    await texts.promise;
    flushTimeouts();
    expect((calls as [string, string][]).map(([kind, to]) => `${kind} ${to}`)).toEqual([
      "push /ko/office/org/o1/chat/c1",
    ]);
    expect(router.getPrefixedPath("/home")).toBe("/ko/office/home");

    expect(await enter("suite://en/org/o1", true)).toEqual(["replace /en/office/home", "push /en/office/org/o1"]);
    expect(await enter("/org/o1", false)).toEqual(["push /en/office/org/o1"]);
    expect((document as Document & { cookie?: string }).cookie).toBeUndefined();
    delete TranslatorState.get().locales;
    restoreTimeout();
  });

  test("a running app keeps the screen on view under a deep link and lays only the stackOn screens it lacks", async () => {
    const calls: unknown[] = [];
    const restoreTimeout = queueTimeouts();
    const router = await initOrgRouter(calls, {
      "/:lang/office/org/:orgId": "/org/:orgId",
      "/:lang/office/org/:orgId/chat/:channelId": "/org/:orgId",
      "/:lang/office/org/:orgId/chat/:channelId/thread/:threadId": "/org/:orgId/chat/:channelId",
    });
    const openOn = (pathname: string, href: string) => {
      Object.assign(window.location, { pathname });
      calls.length = 0;
      expect(router.enterDeepLink(href)).toBe(true);
      flushTimeouts();
      flushTimeouts();
      return (calls as [string, string][]).map(([kind, to]) => `${kind} ${to}`);
    };

    expect(openOn("/en/office/home", "/org/o1/chat/c1/thread/t1")).toEqual([
      "push /en/office/org/o1",
      "push /en/office/org/o1/chat/c1",
      "push /en/office/org/o1/chat/c1/thread/t1",
    ]);
    expect(openOn("/en/office/org/o1", "/org/o1/chat/c1")).toEqual(["push /en/office/org/o1/chat/c1"]);
    expect(openOn("/en/office/org/o1/chat/c1", "/org/o1/chat/c1/thread/t1")).toEqual([
      "push /en/office/org/o1/chat/c1/thread/t1",
    ]);
    expect(openOn("/en/office/org/o1/chat/c1", "/org/o1/chat/c1?threadId=t1")).toEqual([
      "push /en/office/org/o1/chat/c1?threadId=t1",
    ]);
    expect(openOn("/en/office/org/o2/chat/c9", "/org/o1/chat/c1")).toEqual([
      "push /en/office/org/o1",
      "push /en/office/org/o1/chat/c1",
    ]);
    restoreTimeout();
  });

  test("an SSR push leaves the entry it departs unstamped, and canGoBack reads the entry the RSC commit writes", async () => {
    envState.side = "client";
    installClientWindow("/en/org");
    const historyStub = {
      state: null as unknown,
      replaceState: (state: unknown) => {
        historyStub.state = state;
      },
    };
    Object.assign(window, { history: historyStub, addEventListener: () => undefined });
    const calls: unknown[] = [];
    const { router } = await import("./router");

    router.init({ type: "ssr", side: "client", lang: "en", router: recordingRouter(calls) });
    router.push("/org/detail");

    expect(historyStub.state).toEqual({ __akanRouter: { idx: 0 } });
    expect(router.canGoBack()).toBe(false);
    historyStub.state = { __akanRouter: { idx: 1 } };
    expect(router.canGoBack()).toBe(true);
  });

  test("a second init drives the router it names, and listens for popstate once", async () => {
    envState.side = "client";
    installClientWindow("/en/admin/current");
    installHistory();
    const [first, second]: unknown[][] = [[], []];
    const { router } = await import("./router");

    router.init({ type: "csr", lang: "en", prefix: "admin", router: recordingRouter(first) });
    router.init({ type: "csr", lang: "en", prefix: "admin", router: recordingRouter(second) });
    router.push("/users");

    expect(first).toEqual([]);
    expect(second).toEqual([["push", "/en/admin/users", undefined]]);
    expect(windowListeners.get("popstate")).toHaveLength(1);
  });

  test("a CSR stack answers canGoBack itself, and a push stamps nothing on the entry it leaves", async () => {
    envState.side = "client";
    installClientWindow("/en/org");
    const history = installHistory();
    const restoreTimeout = queueTimeouts();
    const calls: unknown[] = [];
    let depth = 0;
    const { router } = await import("./router");

    router.init({ type: "csr", lang: "en", router: { ...recordingRouter(calls), canGoBack: () => depth > 0 } });
    router.push("/org/detail");
    expect(history.state).toEqual({ __akanRouter: { idx: 0 } });
    expect(router.canGoBack()).toBe(false);
    depth = 1;
    expect(router.canGoBack()).toBe(true);

    depth = 0;
    router.backOrFallback("/org");
    flushTimeouts();
    expect(calls.at(-1)).toEqual(["replace", "/en/org", undefined]);
    restoreTimeout();
  });

  test("backOrFallback closes a tab the app opened, and replaces to the fallback when the browser keeps it open", async () => {
    envState.side = "client";
    installClientWindow("/en/org/thread");
    Object.assign(installHistory(), { length: 1 });
    const restoreTimeout = queueTimeouts();
    const calls: unknown[] = [];
    let closable = true;
    const tab = { closes: 0, closed: false };
    Object.assign(window, {
      close: () => {
        tab.closes += 1;
        tab.closed = closable;
      },
    });
    Object.defineProperty(window, "closed", { get: () => tab.closed, configurable: true });
    const { router } = await import("./router");
    router.init({ type: "csr", lang: "en", router: { ...recordingRouter(calls), canGoBack: () => false } });

    try {
      router.backOrFallback("/org");
      flushTimeouts();
      expect(tab.closes).toBe(1);
      expect(calls).toEqual([]);

      closable = false;
      router.backOrFallback("/org");
      flushTimeouts();
      expect(tab.closes).toBe(2);
      expect(calls.at(-1)).toEqual(["replace", "/en/org", undefined]);
    } finally {
      restoreTimeout();
    }
  });

  test("posts the path each back lands on once, and waits for no popstate when there is no page to go back to", async () => {
    envState.side = "client";
    installClientWindow("/en/admin/c");
    installHistory();
    let depth = 0;
    const { router } = await import("./router");
    const posted = () => messages.map((message) => (message as { path?: string }).path);

    router.init({
      type: "csr",
      lang: "en",
      prefix: "admin",
      router: { ...recordingRouter([]), canGoBack: () => depth > 0 },
    });
    router.back();
    popTo("/en/admin/elsewhere");
    expect(posted()).toEqual([]);

    depth = 2;
    router.back();
    router.back();
    popTo("/en/admin/b");
    popTo("/en/admin/a");
    popTo("/en/admin/z");
    expect(posted()).toEqual(["/b", "/a"]);
  });

  test("tells the embedding frame about a path or a list page, and an MCP host's view nothing at all", async () => {
    envState.side = "client";
    installClientWindow("/en/admin/c");
    installHistory();
    const { router } = await import("./router");
    router.init({ type: "csr", lang: "en", prefix: "admin", router: recordingRouter([]) });

    router.push("/users#bio");
    router.postPathChange({ page: 3 });
    expect(messages).toEqual([
      { type: "pathChange", path: "/users", pathname: "/en/admin/users", hash: "bio" },
      { type: "pathChange", page: 3 },
    ]);

    messages.length = 0;
    globalThis.__AKAN_EMBED__ = { kind: "mcp-app" };
    try {
      router.push("/users");
      router.postPathChange({ page: 4 });
    } finally {
      globalThis.__AKAN_EMBED__ = undefined;
    }
    expect(messages).toEqual([]);
  });

  test("in production tells only a same-origin parent, or the origins the app names, where the page went", async () => {
    envState.side = "client";
    envState.operationMode = "cloud";
    installClientWindow("/en/admin/c");
    installHistory();
    const { router } = await import("./router");
    router.init({ type: "csr", lang: "en", prefix: "admin", router: recordingRouter([]) });

    router.postPathChange({ page: 1 });
    expect(messageTargets).toEqual(["https://example.test"]);

    messageTargets.length = 0;
    router.setFrameParentOrigins(["https://studio.example"]);
    router.postPathChange({ page: 2 });
    expect(messageTargets).toEqual(["https://example.test", "https://studio.example"]);

    messageTargets.length = 0;
    router.setFrameParentOrigins("*");
    router.postPathChange({ page: 3 });
    envState.operationMode = "local";
    router.setFrameParentOrigins([]);
    router.postPathChange({ page: 4 });
    expect(messageTargets).toEqual(["*", "*"]);

    messages.length = 0;
    Object.assign(window, { parent: window });
    router.postPathChange({ page: 5 });
    expect(messages).toEqual([]);
  });

  test("a shallow replace reaches the navigation as such, with the query it writes", async () => {
    envState.side = "client";
    installClientWindow("/en/org");
    Object.assign(window, {
      history: { state: null, replaceState: () => undefined },
      addEventListener: () => undefined,
    });
    const calls: unknown[] = [];
    const { router } = await import("./router");

    router.init({ type: "ssr", side: "client", lang: "en", router: recordingRouter(calls) });
    router.replace("/org?peek=ticket-1", { shallow: true });

    expect(calls).toEqual([["replace", "/en/org?peek=ticket-1", { shallow: true }]]);
  });

  test("hands back the app router's withdraw for a prefetch, and a no-op from a router that returns none", async () => {
    const { router } = await import("./router");
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      const asked: unknown[] = [];
      const withdraw = mock(() => undefined);
      const prefetch: RouterInstance["prefetch"] = (href, priority) => {
        asked.push([href, priority]);
        return withdraw;
      };
      router.init({ type: "ssr", side: "client", lang: "en", router: { ...recordingRouter([]), prefetch } });
      router.prefetch("/docs", { priority: "low" })();
      expect(asked).toEqual([["/en/docs", "low"]]);
      expect(withdraw).toHaveBeenCalledTimes(1);

      const silent: RouterInstance["prefetch"] = (href) => {
        asked.push([href]);
      };
      const pending = (async () => undefined) as unknown as RouterInstance["prefetch"];
      for (const legacy of [silent, pending]) {
        router.init({ type: "ssr", side: "client", lang: "en", router: { ...recordingRouter([]), prefetch: legacy } });
        expect(() => router.prefetch("/guide")()).not.toThrow();
      }
      expect(asked).toEqual([["/en/docs", "low"], ["/en/guide"]]);
    } finally {
      process.env.NODE_ENV = previous;
    }
  });

  test("a CSR router is asked to prefetch under the path a push would take", async () => {
    const { router } = await import("./router");
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      const asked: unknown[] = [];
      const prefetch: RouterInstance["prefetch"] = (href, priority) => {
        asked.push([href, priority]);
      };
      router.init({ type: "csr", lang: "en", router: { ...recordingRouter([]), prefetch } });
      router.prefetch("/docs?tab=api", { priority: "low" });
      router.init({ type: "csr", lang: "en", router: recordingRouter([]) });

      expect(() => router.prefetch("/guide")()).not.toThrow();
      expect(asked).toEqual([["/en/docs?tab=api", "low"]]);
    } finally {
      process.env.NODE_ENV = previous;
    }
  });

  test("client router init wraps push, replace, back, refresh, and path helpers", async () => {
    envState.side = "client";
    installClientWindow();
    installHistory();
    const restoreTimeout = queueTimeouts();
    const calls: unknown[] = [];
    const { router } = await import("./router");

    router.init({
      type: "csr",
      lang: "en",
      prefix: "admin",
      router: recordingRouter(calls),
    });

    router.push("/users", { scrollToTop: true });
    router.replace("/settings");
    expect(calls).toEqual([["push", "/en/admin/users", { scrollToTop: true }]]);
    flushTimeouts();
    expect(calls).toEqual([
      ["push", "/en/admin/users", { scrollToTop: true }],
      ["replace", "/en/admin/settings", undefined],
    ]);
    router.back({ scrollToTop: false });
    //? The referrer is the last document, not the entry back lands on; the path is posted once history has moved.
    expect(messages.some((message) => (message as { path?: string }).path === "/previous")).toBe(false);
    popTo("/en/admin/users", { __akanRouter: { idx: 0 } });
    expect(messages.at(-1)).toMatchObject({ type: "pathChange", path: "/users", pathname: "/en/admin/users" });
    Object.assign(window.location, { pathname: "/en/admin/current" });
    router.refresh();
    expect(calls.at(-2)).toEqual(["back", { scrollToTop: false }]);
    expect(calls.at(-1)).toEqual(["refresh"]);
    expect(messages[0]).toMatchObject({ type: "pathChange", path: "/users", pathname: "/en/admin/users" });
    expect(router.getPath("/en/admin/current")).toBe("/current");
    expect(router.getFullPath()).toBe("/en/admin/current");
    expect(router.getPrefixedPath("/next")).toBe("/en/admin/next");

    router.setLang("ko");
    flushTimeouts();
    expect(calls.at(-1)).toEqual(["replace", "/ko/admin/current", inPlace]);
    restoreTimeout();
  });

  test("navigation() carries a refused push back to the caller", async () => {
    envState.side = "client";
    installClientWindow();
    const { router } = await import("./router");
    const refusal = new Error("no route at /nope");
    refusal.name = "RscRouteNotFound";

    router.init({
      type: "ssr",
      side: "client",
      lang: "en",
      router: {
        push: (href) => (href.includes("/nope") ? Promise.reject(refusal) : undefined),
        replace: () => undefined,
        back: () => undefined,
        refresh: () => undefined,
      },
    });

    router.push("/docs/intro");
    await expect(router.navigation()).resolves.toBeUndefined();

    router.push("/nope");
    await expect(router.navigation()).rejects.toThrow("no route at /nope");
    // Awaited twice: the router holds the refusal, so an unawaited one is no unhandled rejection, yet it still rejects.
    await expect(router.navigation()).rejects.toThrow("no route at /nope");
  });

  test("a push, replace or deep link made before init runs, in order, once the router is initialized", async () => {
    envState.side = "client";
    installClientWindow("/en/org/o1/ticket/t1");
    installHistory();
    const calls: unknown[] = [];
    const { router } = await import("./router");

    router.replace("/org/o1");
    router.push("/org/o1/ticket/t1", { scrollToTop: true });
    const settled = router.navigation();
    expect(router.enterDeepLink("/org/o1/ticket/t2")).toBe(true);
    expect(router.navigationCount()).toBe(0);

    router.init({ type: "ssr", side: "client", lang: "en", router: recordingRouter(calls), routeManifest: ["/"] });

    expect(calls).toEqual([
      ["replace", "/en/org/o1", undefined],
      ["push", "/en/org/o1/ticket/t1", { scrollToTop: true }],
      ["push", "/en/org/o1/ticket/t2", {}],
    ]);
    expect(router.navigationCount()).toBe(3);
    await expect(settled).resolves.toBeUndefined();
    await expect(router.navigation()).resolves.toBeUndefined();
    router.push("/org/o2");
    expect(calls.at(-1)).toEqual(["push", "/en/org/o2", undefined]);
  });

  test("a deep link made before init that the manifest then refuses moves nothing, and navigation() still settles", async () => {
    envState.side = "client";
    installClientWindow("/en");
    installHistory();
    const calls: unknown[] = [];
    const { router } = await import("./router");

    expect(router.enterDeepLink("/missing", { resetStack: true })).toBe(true);
    router.init({ type: "ssr", side: "client", lang: "en", router: recordingRouter(calls), routeManifest: ["/"] });

    expect(calls).toEqual([]);
    await expect(router.navigation()).resolves.toBeUndefined();
  });

  test("refuses a push or replace that leaves the origin unless it is external, and keeps //host a path", async () => {
    envState.side = "client";
    installClientWindow("/en/org");
    Object.assign(window, { history: { state: null, replaceState: () => undefined } });
    const calls: unknown[] = [];
    const { router } = await import("./router");
    router.init({ type: "ssr", side: "client", lang: "en", router: recordingRouter(calls) });

    router.push("https://evil.example/steal");
    await expect(router.navigation()).rejects.toThrow("leaves this origin");
    router.replace("HTTP://evil.example/steal");
    await expect(router.navigation()).rejects.toThrow("leaves this origin");
    expect(calls).toEqual([]);
    expect(router.navigationCount()).toBe(0);
    expect(warnings.filter((warning) => warning.includes("{ external: true }"))).toHaveLength(2);

    router.push("https://example.test/en/org/2");
    router.push("//evil.example/x");
    router.replace("https://pay.example/checkout", { external: true });
    expect(calls).toEqual([
      ["push", "https://example.test/en/org/2", undefined],
      ["push", "/en//evil.example/x", undefined],
      ["replace", "https://pay.example/checkout", { external: true }],
    ]);
  });

  test("a client redirect that would leave the origin lands on the index path instead", async () => {
    envState.side = "client";
    installClientWindow("/en/signin");
    Object.assign(window, { history: { state: null, replaceState: () => undefined } });
    const calls: unknown[] = [];
    const { router } = await import("./router");
    router.init({ type: "ssr", side: "client", lang: "en", router: recordingRouter(calls), indexPath: "/home" });

    const { isRedirectMove } = await import("./redirectMove");
    router.redirect("https://evil.example/after-signin");
    router.redirect("https://sso.example/authorize", { external: true });

    expect(calls).toEqual([
      ["replace", "/en/home", {}],
      ["replace", "https://sso.example/authorize", {}],
    ]);
    expect((calls as [string, string, RouteOptions][]).map(([, , options]) => isRedirectMove(options))).toEqual([
      true,
      true,
    ]);
    expect(warnings.filter((warning) => warning.includes("redirects to /home instead"))).toHaveLength(1);
  });

  test("csr navigation preserves csr runtime search params", async () => {
    envState.side = "client";
    installClientWindow("/en/admin/current", "?csr=true&akanMobileTarget=default&akanMobileBasePath=admin");
    const restoreTimeout = queueTimeouts();
    const calls: unknown[] = [];
    const { router } = await import("./router");

    router.init({
      type: "csr",
      lang: "en",
      prefix: "admin",
      router: recordingRouter(calls),
    });

    router.push("/users?tab=a#bio");
    router.replace("/settings?csr=false");
    flushTimeouts();

    expect(calls).toEqual([
      ["push", "/en/admin/users?tab=a&csr=true&akanMobileTarget=default&akanMobileBasePath=admin#bio", undefined],
      ["replace", "/en/admin/settings?csr=false&akanMobileTarget=default&akanMobileBasePath=admin", undefined],
    ]);
    restoreTimeout();
  });

  test("csr navigation hands an external http(s) URL on as written, with no csr runtime search params", async () => {
    envState.side = "client";
    installClientWindow("/en/admin/current", "?csr=true&akanMobileTarget=default&akanMobileBasePath=admin");
    const restoreTimeout = queueTimeouts();
    const calls: unknown[] = [];
    const { router } = await import("./router");

    router.init({ type: "csr", lang: "en", prefix: "admin", router: recordingRouter(calls) });

    const { isRedirectMove } = await import("./redirectMove");
    router.push("https://pay.example.com/checkout?sig=abc#top", { external: true });
    router.redirect("HTTPS://auth.example.com/signin", { external: true });
    flushTimeouts();

    expect(calls).toEqual([
      ["push", "https://pay.example.com/checkout?sig=abc#top", { external: true }],
      ["replace", "HTTPS://auth.example.com/signin", {}],
    ]);
    expect((calls as [string, string, RouteOptions][]).map(([, , options]) => isRedirectMove(options))).toEqual([
      false,
      true,
    ]);
    restoreTimeout();
  });

  test("ssr client navigation hides base path outside local mode", async () => {
    envState.side = "client";
    envState.operationMode = "main";
    installClientWindow("/en/current");
    const calls: unknown[] = [];
    const { router } = await import("./router");

    router.init({
      type: "ssr",
      side: "client",
      lang: "en",
      prefix: "admin",
      router: recordingRouter(calls),
    });

    router.push("/", { scrollToTop: true });
    router.replace("/users?tab=a#bio");

    expect(calls).toEqual([
      ["push", "/en", { scrollToTop: true }],
      ["replace", "/en/users?tab=a#bio", undefined],
    ]);
    expect(messages[0]).toMatchObject({ type: "pathChange", path: "/", pathname: "/en/admin" });
  });

  test("ssr setLang preserves production public paths while switching locale", async () => {
    envState.side = "client";
    envState.operationMode = "main";
    globalThis.CSS ??= { escape: (id: string) => id } as typeof CSS;
    installClientWindow("/ko/docs/intro/fundamentals", "?from=nav", "#section");
    const calls: unknown[] = [];
    const { router } = await import("./router");

    router.init({
      type: "ssr",
      side: "client",
      lang: "en",
      prefix: "akanjs",
      router: recordingRouter(calls),
    });

    router.setLang("ko");

    expect(calls).toEqual([["replace", "/ko/docs/intro/fundamentals?from=nav#section", inPlace]]);
    expect(messages[0]).toMatchObject({
      type: "pathChange",
      path: "/docs/intro/fundamentals",
      pathname: "/ko/akanjs/docs/intro/fundamentals",
      hash: "section",
    });
  });

  test("builds hrefs without the default locale's segment under \"as-needed\", and keeps other locales' segments", async () => {
    const { getPathInfo } = await import("./router");

    expect(getPathInfo("/pokemon/deoxys?x=1#a", "en", "", "as-needed")).toEqual({
      path: "/pokemon/deoxys",
      pathname: "/pokemon/deoxys",
      hash: "a",
      search: "x=1",
      href: "/pokemon/deoxys?x=1#a",
    });
    expect(getPathInfo("/", "en", "", "as-needed").href).toBe("/");
    expect(getPathInfo("/en/pokemon", "en", "", "as-needed").href).toBe("/pokemon");
    expect(getPathInfo("/en", "en", "", "as-needed").href).toBe("/");
    expect(getPathInfo("/users", "en", "admin", "as-needed").href).toBe("/admin/users");
    expect(getPathInfo("/pokemon", "ko", "", "as-needed").href).toBe("/ko/pokemon");
    expect(getPathInfo("/ko/pokemon", "ko", "", "as-needed").path).toBe("/pokemon");
    expect(getPathInfo("/pokemon", "en", "", "always").href).toBe("/en/pokemon");

    envState.localePrefix = "as-needed";
    expect(getPathInfo("/pokemon", "en", "").href).toBe("/pokemon");
    envState.localePrefix = "always";
    expect(getPathInfo("/pokemon", "en", "").href).toBe("/en/pokemon");
  });

  test('keeps a scheme-relative, backslash or script href in-app when "as-needed" leaves it no locale segment', async () => {
    const { getPathInfo } = await import("./router");

    expect(getPathInfo("//evil.test/x", "en", "", "as-needed").href).toBe("/evil.test/x");
    expect(getPathInfo("/\\evil.test/x", "en", "", "as-needed").href).toBe("/evil.test/x");
    for (const href of ["/\t/evil.test/x", "\t//evil.test/x", "/\n/evil.test/x", " //evil.test/x"])
      expect(new URL(getPathInfo(href, "en", "", "as-needed").href, "https://site.test").host).toBe("site.test");
    expect(getPathInfo("javascript:alert(1)", "en", "", "as-needed").href).toBe("/javascript:alert(1)");
    expect(getPathInfo("https://external.test/x", "en", "", "as-needed").href).toBe("https://external.test/x");
  });

  test('an SSR router under "as-needed" navigates, posts and switches locale on unprefixed default-locale paths', async () => {
    envState.side = "client";
    envState.operationMode = "main";
    envState.localePrefix = "as-needed";
    installClientWindow("/pokemon/deoxys", "?from=nav");
    const calls: unknown[] = [];
    const { router } = await import("./router");

    router.init({ type: "ssr", side: "client", lang: "en", prefix: "", router: recordingRouter(calls) });

    router.push("/types");
    expect(calls).toEqual([["push", "/types", undefined]]);
    expect(messages[0]).toMatchObject({ type: "pathChange", path: "/types", pathname: "/types" });
    expect(router.getPath("/pokemon/deoxys")).toBe("/pokemon/deoxys");
    expect(router.getFullPath()).toBe("/pokemon/deoxys");

    router.setLang("ko");
    expect(calls.at(-1)).toEqual(["replace", "/ko/pokemon/deoxys?from=nav", inPlace]);

    Object.assign(window.location, { pathname: "/ko/pokemon/deoxys" });
    router.setLang("en");
    expect(calls.at(-1)).toEqual(["replace", "/pokemon/deoxys?from=nav", inPlace]);
  });

  test('a CSR router keeps every locale segment under "as-needed", since its routes match on it', async () => {
    envState.side = "client";
    envState.localePrefix = "as-needed";
    installClientWindow("/en/admin/current");
    installHistory();
    const restoreTimeout = queueTimeouts();
    const calls: unknown[] = [];
    const { router } = await import("./router");

    router.init({ type: "csr", lang: "en", prefix: "admin", router: recordingRouter(calls) });

    router.push("/users");
    expect(calls).toEqual([["push", "/en/admin/users", undefined]]);
    expect(router.getPrefixedPath("/next")).toBe("/en/admin/next");
    restoreTimeout();
  });

  test("setLang keeps the language in a cookie a later visit starts in", async () => {
    envState.side = "client";
    installClientWindow("/en/admin/current");
    installHistory();
    const restoreTimeout = queueTimeouts();
    const { router } = await import("./router");
    router.init({ type: "csr", lang: "en", prefix: "admin", router: recordingRouter([]) });

    router.setLang("ko");
    const page = document as Document & { cookie?: string };
    for (let i = 0; i < 100 && !page.cookie; i++) await Bun.sleep(5);
    restoreTimeout();
    expect(page.cookie).toBe("akan-lang=ko; path=/; max-age=31536000; SameSite=Lax");
  });

  test("keepLang writes the same cookie and moves nothing, and keeps no locale the app lacks", async () => {
    envState.side = "client";
    installClientWindow("/en/admin/current");
    installHistory();
    const calls: unknown[] = [];
    const { router } = await import("./router");
    router.init({ type: "csr", lang: "en", prefix: "admin", router: recordingRouter(calls) });
    const page = document as Document & { cookie?: string };

    await router.keepLang("xx");
    expect(page.cookie).toBeFalsy();
    await router.keepLang("ko");
    expect(page.cookie).toBe("akan-lang=ko; path=/; max-age=31536000; SameSite=Lax");
    expect(calls).toEqual([]);

    envState.side = "server";
    await expect(router.keepLang("ko")).rejects.toThrow("client side");
  });

  test("setLang turns the page once a locale kept in a file of its own is in", async () => {
    envState.side = "client";
    installClientWindow("/en/admin/current");
    installHistory();
    const restoreTimeout = queueTimeouts();
    const calls: unknown[] = [];
    const { router } = await import("./router");
    const { TranslatorState } = await import("./translatorState");
    const texts = Promise.withResolvers<boolean>();
    TranslatorState.get().locales = { pending: (lang) => (lang === "ko" ? texts.promise : null) };
    router.init({ type: "csr", lang: "en", prefix: "admin", router: recordingRouter(calls) });

    router.setLang("ko");
    flushTimeouts();
    expect(calls).toEqual([]);
    texts.resolve(true);
    await texts.promise;
    flushTimeouts();
    expect(calls).toEqual([["replace", "/ko/admin/current", inPlace]]);
    delete TranslatorState.get().locales;
    restoreTimeout();
  });

  test('a server redirect under "as-needed" drops only the default locale\'s segment', async () => {
    envState.side = "server";
    envState.operationMode = "main";
    envState.localePrefix = "as-needed";
    const { AkanRedirectError, router } = await import("./router");
    const locationOf = (locale: string) => {
      requestState.request = new Request(`https://site.test/${locale}/signin`);
      requestState.headers = new Map([["x-locale", locale]]);
      try {
        router.redirect("/users?tab=a");
      } catch (error) {
        if (error instanceof AkanRedirectError) return error.location;
        throw error;
      }
      throw new Error("no redirect");
    };

    expect(locationOf("en")).toBe("/users?tab=a");
    expect(locationOf("ko")).toBe("/ko/users?tab=a");
  });

  test("a guard's request path is one router.redirect sends back to the same page", async () => {
    envState.side = "server";
    const { AkanRedirectError, getRequestRoutePath, router } = await import("./router");
    const roundTrip = (url: string, headers: [string, string][]) => {
      requestState.request = new Request(url);
      requestState.headers = new Map(headers);
      const path = getRequestRoutePath("en");
      try {
        router.redirect(path ?? "/missing");
      } catch (error) {
        if (error instanceof AkanRedirectError) return [path, error.location];
        throw error;
      }
      throw new Error("no redirect");
    };

    process.env.AKAN_PUBLIC_BASE_PATHS = "admin,console";
    const underBase = roundTrip("https://example.test/en/admin/org/a/checkin?seat=3&ok=1", [
      ["x-locale", "en"],
      ["x-base-path", "admin"],
    ]);
    expect(underBase).toEqual(["/org/a/checkin?seat=3&ok=1", "/en/admin/org/a/checkin?seat=3&ok=1"]);
    envState.operationMode = "main";
    expect(roundTrip("https://site.test/en/org/a?seat=3", [["x-locale", "en"]])).toEqual([
      "/org/a?seat=3",
      "/en/org/a?seat=3",
    ]);
    envState.localePrefix = "as-needed";
    expect(roundTrip("https://site.test/org/a", [["x-locale", "en"]])).toEqual(["/org/a", "/org/a"]);
    expect(roundTrip("https://site.test/ko/org/a", [["x-locale", "ko"]])).toEqual(["/org/a", "/ko/org/a"]);
    requestState.renderSearch = "?a=1&b=2";
    expect(roundTrip("https://site.test/ko/org/a?b=2&utm_source=x&a=1", [["x-locale", "ko"]])).toEqual([
      "/org/a?a=1&b=2",
      "/ko/org/a?a=1&b=2",
    ]);
    requestState.renderSearch = undefined;
    for (const hostile of ["//evil.com", "/%5Cevil.com", "/https://evil.com"]) {
      const [, location] = roundTrip(`https://site.test/ko${hostile}`, [["x-locale", "ko"]]);
      expect(location?.startsWith("/ko/")).toBe(true);
    }
    requestState.request = undefined;
    expect(getRequestRoutePath("en")).toBeUndefined();
    envState.side = "client";
    requestState.request = new Request("https://site.test/en/org/a");
    expect(getRequestRoutePath("en")).toBeUndefined();
  });

  test("throws initialized guard before init and server redirect/notFound errors", async () => {
    envState.side = "client";
    installClientWindow();
    const { AkanNotFoundError, AkanRedirectError, router } = await import("./router");

    envState.side = "server";
    process.env.AKAN_PUBLIC_BASE_PATHS = "admin,console";
    requestState.request = new Request("https://example.test/en/admin/current");
    requestState.headers = new Map([
      ["x-locale", "en"],
      ["x-base-path", "admin"],
    ]);
    expect(() => router.redirect("/users?tab=a")).toThrow(AkanRedirectError);
    try {
      router.redirect("/users?tab=a");
    } catch (error) {
      expect(error).toBeInstanceOf(AkanRedirectError);
      expect((error as Error & { location: string; method: string; status: number }).location).toBe(
        "/en/admin/users?tab=a",
      );
      expect((error as Error & { method: string; status: number }).method).toBe("replace");
      expect((error as Error & { status: number }).status).toBe(307);
    }
    try {
      router.redirect("/users?tab=a", { method: "push", status: 308 });
    } catch (error) {
      expect(error).toBeInstanceOf(AkanRedirectError);
      expect((error as Error & { method: string; status: number }).method).toBe("push");
      expect((error as Error & { status: number }).status).toBe(308);
    }
    envState.operationMode = "main";
    expect(() => router.redirect("/users?tab=a")).toThrow(AkanRedirectError);
    try {
      router.redirect("/users?tab=a");
    } catch (error) {
      expect(error).toBeInstanceOf(AkanRedirectError);
      expect((error as Error & { location: string; method: string }).location).toBe("/en/users?tab=a");
    }
    expect(() => router.notFound()).toThrow(AkanNotFoundError);
  });

  test("a server redirect weighs its target against the origin the browser asked for", async () => {
    envState.side = "server";
    envState.operationMode = "main";
    const { AkanRedirectError, router } = await import("./router");
    const locationOf = (redirect: () => void) => {
      try {
        redirect();
      } catch (error) {
        if (error instanceof AkanRedirectError) return error.location;
        throw error;
      }
      throw new Error("no redirect");
    };
    const request = new Request("http://10.0.0.7:4200/en/signin", {
      headers: { "x-locale": "en", "x-forwarded-host": "site.test", "x-forwarded-proto": "https" },
    });
    requestState.request = request;
    requestState.headers = new Map(request.headers);

    expect(locationOf(() => router.redirect("https://evil.example/x"))).toBe("/en");
    expect(locationOf(() => router.redirect("https://site.test/en/x"))).toBe("https://site.test/en/x");
    expect(locationOf(() => router.redirect("https://sso.example/authorize", { external: true }))).toBe(
      "https://sso.example/authorize",
    );

    requestState.request = undefined;
    requestState.headers = new Map([["x-locale", "en"]]);
    expect(locationOf(() => router.redirect("https://site.test/en/x"))).toBe("/en");
  });

  test("points a server-side push or replace at redirect(), which is what redirects there", async () => {
    envState.side = "server";
    const { router } = await import("./router");
    router.init({ type: "ssr", side: "server", lang: "en" });

    router.push("/users?tab=a");
    router.replace("/users");

    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toContain("router.push");
    expect(warnings[0]).toContain("/en/users?tab=a");
    expect(warnings[1]).toContain("router.replace");
    for (const warning of warnings) expect(warning).toContain("router.redirect()");
  });

  test("a shallow move a component makes as the server draws it is warned of like any other", async () => {
    envState.side = "server";
    const { router } = await import("./router");
    router.init({ type: "ssr", side: "server", lang: "en" });

    router.push("/users?peek=1", { shallow: true });
    router.replace("/users?peek=2", { shallow: true });

    expect(warnings).toEqual([
      expect.stringContaining("/en/users?peek=1"),
      expect.stringContaining("/en/users?peek=2"),
    ]);
  });
});

describe("router backOrReplace", () => {
  const stackRouter = async (type: "ssr" | "csr", calls: unknown[], replaceOptions: unknown[] = []) => {
    const { router } = await import("./router");
    const { csrLocation } = await import("./csrLocation");
    const pathOf = (href: string) => href.split("?")[0];
    const instance: RouterInstance = {
      ...recordingRouter(calls),
      //? As the CSR stack does: a push that keeps the pathname rewrites the entry on screen.
      push: (href) => {
        if (type === "csr" && pathOf(href) === pathOf(csrLocation.href)) csrLocation.replace({ akanEntryId: 1 }, href);
        else csrLocation.push(null, href);
      },
      replace: (href, routeOptions) => {
        calls.push(["replace", href]);
        replaceOptions.push(routeOptions);
        csrLocation.replace(null, href);
      },
      back: () => {
        calls.push(["back"]);
        return csrLocation.back();
      },
    };
    if (type === "csr") router.init({ type, lang: "en", router: { ...instance, canGoBack: () => true } });
    else router.init({ type, side: "client", lang: "en", router: instance });
    return router;
  };

  test("router.navigation() after a back settles once its pop has moved the address, not when it is asked", async () => {
    envState.side = "client";
    envState.basePaths = "";
    const { settle } = installSessionHistory("/en/board");
    const router = await stackRouter("ssr", []);
    router.push("/board/1");
    const landed: { at?: string } = {};

    router.back();
    void router.navigation().then(() => {
      landed.at = window.location.pathname;
    });
    await Promise.resolve();
    expect(landed.at).toBeUndefined();
    await settle();

    expect(landed.at).toBe("/en/board");
  });

  test("steps back from a state a push stacked, as the browser's back does", async () => {
    envState.side = "client";
    envState.basePaths = "";
    const { settle, at } = installSessionHistory("/en/board");
    const calls: unknown[] = [];
    const router = await stackRouter("ssr", calls);

    router.push("/board?ticketId=1");
    router.backOrReplace("/board");
    await settle();

    expect(calls).toEqual([["back"]]);
    expect(at()).toBe("/en/board");
  });

  test("rewrites the entry where the page under it is another one, or none", async () => {
    envState.side = "client";
    envState.basePaths = "";
    const { settle, at } = installSessionHistory("/en/board?ticketId=1");
    const calls: unknown[] = [];
    const router = await stackRouter("ssr", calls);

    router.backOrReplace("/board");
    await settle();
    expect(calls).toEqual([["replace", "/en/board"]]);

    router.push("/board/archive?ticketId=2");
    router.backOrReplace("/board/archive");
    await settle();
    expect(calls.at(-1)).toEqual(["replace", "/en/board/archive"]);
    expect(at()).toBe("/en/board/archive");
  });

  test("still rewrites the entry after a back that had no entry under it to land on", async () => {
    envState.side = "client";
    envState.basePaths = "";
    const { settle, at } = installSessionHistory("/en/board?ticketId=1");
    const calls: unknown[] = [];
    const router = await stackRouter("ssr", calls);

    router.back();
    await settle();
    router.backOrReplace("/board");
    await settle();

    expect(calls.at(-1)).toEqual(["replace", "/en/board"]);
    expect(at()).toBe("/en/board");
  });

  test("keeps the scroll where it rewrites the entry, unless the caller asks for the top", async () => {
    envState.side = "client";
    envState.basePaths = "";
    const { settle } = installSessionHistory("/en/board?ticketId=1");
    const replaceOptions: unknown[] = [];
    const router = await stackRouter("ssr", [], replaceOptions);

    router.backOrReplace("/board");
    router.backOrReplace("/board", { scrollToTop: true });
    await settle();

    expect(replaceOptions).toEqual([{ scrollToTop: false }, { scrollToTop: true }]);
  });

  test("rewrites the entry a CSR stack kept for a push on one pathname, and still steps back to the page under it", async () => {
    envState.side = "client";
    envState.basePaths = "";
    const { settle, at } = installSessionHistory("/en/home");
    const calls: unknown[] = [];
    const router = await stackRouter("csr", calls);

    router.push("/board");
    router.push("/board?ticketId=1");
    router.backOrReplace("/board");
    await settle();
    expect(calls).toEqual([["replace", "/en/board"]]);
    expect(at()).toBe("/en/board");

    router.backOrReplace("/home");
    await settle();
    expect(calls.at(-1)).toEqual(["back"]);
    expect(at()).toBe("/en/home");
  });

  test("steps back to the page under at a fragment when `href` names none, and matches a fragment it names", async () => {
    envState.side = "client";
    envState.basePaths = "";
    const { settle, at } = installSessionHistory("/en/board#done");
    const calls: unknown[] = [];
    const router = await stackRouter("ssr", calls);

    router.push("/board?ticketId=1");
    router.backOrReplace("/board");
    await settle();
    expect(calls).toEqual([["back"]]);
    expect(at()).toBe("/en/board#done");

    router.push("/board?ticketId=2");
    router.backOrReplace("/board#todo");
    await settle();
    expect(calls.at(-1)).toEqual(["replace", "/en/board#todo"]);
  });

  test("a second tap before the first one's back lands does not step back past `href`", async () => {
    envState.side = "client";
    envState.basePaths = "";
    const { settle, at } = installSessionHistory("/en/home");
    const calls: unknown[] = [];
    const router = await stackRouter("ssr", calls);
    router.push("/board");
    router.push("/board?ticketId=1");

    router.backOrReplace("/board");
    await Promise.resolve();
    router.backOrReplace("/board");
    await settle();

    expect(calls).toEqual([["back"]]);
    expect(at()).toBe("/en/board");
  });

  test("a second tap waits out a shell's back still playing its leave, and goes again once a back moved nothing", async () => {
    envState.side = "client";
    envState.basePaths = "";
    const { settle, at } = installSessionHistory("/en/board");
    const { router } = await import("./router");
    const { csrLocation } = await import("./csrLocation");
    const calls: unknown[] = [];
    const shell: { movesNothing: boolean; land: () => void } = { movesNothing: false, land: () => undefined };
    router.init({
      type: "csr",
      lang: "en",
      router: {
        ...recordingRouter(calls),
        push: (href) => csrLocation.push(null, href),
        canGoBack: () => true,
        back: async () => {
          calls.push(["back"]);
          if (shell.movesNothing) return;
          await new Promise<void>((resolve) => {
            shell.land = resolve;
          });
          csrLocation.back();
        },
      },
    });
    router.push("/board/1");

    router.backOrReplace("/board");
    await Promise.resolve();
    router.backOrReplace("/board");
    shell.land();
    await settle();
    expect(calls).toEqual([["back"]]);
    expect(at()).toBe("/en/board");

    router.push("/board/2");
    shell.movesNothing = true;
    router.backOrReplace("/board");
    await settle();
    router.backOrReplace("/board");
    expect(calls).toEqual([["back"], ["back"], ["back"]]);
  });
});

describe("router navigation guards", () => {
  const ssrRouter = async (calls: unknown[], shell = { backMovesNothing: false }) => {
    const { router } = await import("./router");
    const { csrLocation } = await import("./csrLocation");
    router.init({
      type: "ssr",
      side: "client",
      lang: "en",
      prefix: "admin",
      router: {
        ...recordingRouter(calls),
        push: (href) => {
          calls.push(["push", href]);
          csrLocation.push(null, href);
        },
        back: () => {
          if (!shell.backMovesNothing) csrLocation.back();
        },
      },
    });
    return router;
  };

  test("a guard answering false keeps the page for push, replace and back, and navigation() says so", async () => {
    envState.side = "client";
    installSessionHistory("/en/admin/doc/1");
    const calls: unknown[] = [];
    const router = await ssrRouter(calls);
    const asked: unknown[] = [];
    const remove = router.addNavigationGuard((navigation) => {
      asked.push(navigation);
      return false;
    });

    router.push("/en/admin/list?tab=a");
    await expect(router.navigation()).rejects.toThrow(
      "A navigation guard kept /doc/1 instead of moving to /list?tab=a",
    );
    router.replace("/list");
    await expect(router.navigation()).rejects.toMatchObject({ name: "NavigationRefused" });
    router.back();
    await expect(router.navigation()).rejects.toMatchObject({ name: "NavigationRefused" });

    expect(calls).toEqual([]);
    expect(router.navigationCount()).toBe(0);
    expect(asked).toEqual([
      { kind: "push", isBack: false, from: "/doc/1", to: "/list?tab=a" },
      { kind: "replace", isBack: false, from: "/doc/1", to: "/list" },
      { kind: "back", isBack: true, from: "/doc/1", to: null },
    ]);

    remove();
    router.push("/list");
    expect(calls).toEqual([["push", "/en/admin/list"]]);
  });

  describe("while an async guard decides on a move", () => {
    const settleMicrotasks = async () => {
      for (let turn = 0; turn < 20; turn++) await Promise.resolve();
    };
    const decidingRouter = async (path = "/en/admin/doc/1") => {
      envState.side = "client";
      const session = installSessionHistory(path);
      const calls: unknown[] = [];
      const router = await ssrRouter(calls);
      const asked: (string | null)[] = [];
      const answers: ((value: boolean) => void)[] = [];
      const holdMoves = () =>
        router.addNavigationGuard(({ to }) => {
          asked.push(to);
          return new Promise<boolean>((resolve) => answers.push(resolve));
        });
      return { router, session, calls, asked, answers, holdMoves };
    };

    test("the newest move asked for meanwhile takes its place, and navigation() of each follows that one", async () => {
      const { router, calls, asked, answers, holdMoves } = await decidingRouter();
      holdMoves();
      const moves = ["/list", "/second", "/other"].map((href) => {
        router.push(href);
        return router.navigation();
      });
      await settleMicrotasks();
      expect([calls, asked]).toEqual([[], ["/list"]]);

      answers[0]?.(true);
      await settleMicrotasks();
      expect([calls, asked]).toEqual([[], ["/list", "/other"]]);
      answers[1]?.(true);
      await Promise.all(moves);
      expect(calls).toEqual([["push", "/en/admin/other"]]);
    });

    test("a refusal keeps the page from that move alone: the one asked for meanwhile is asked about itself", async () => {
      const { router, calls, asked, answers, holdMoves } = await decidingRouter();
      holdMoves();
      router.push("/list");
      const first = router.navigation();
      router.replace("/other");
      answers[0]?.(false);
      await expect(first).rejects.toMatchObject({ name: "NavigationRefused" });
      await settleMicrotasks();
      expect(asked).toEqual(["/list", "/other"]);
      answers[1]?.(true);
      await router.navigation();
      expect(calls).toEqual([["replace", "/en/admin/other", undefined]]);
    });

    test("the same move asked for again is made once and not asked about twice", async () => {
      const { router, calls, asked, answers, holdMoves } = await decidingRouter();
      holdMoves();
      router.push("/list");
      const first = router.navigation();
      router.push("/list");
      answers[0]?.(true);
      await Promise.all([first, router.navigation()]);
      expect([calls, asked]).toEqual([[["push", "/en/admin/list"]], ["/list"]]);

      router.push("/doc/2");
      router.push("/doc/2");
      answers[1]?.(false);
      await expect(router.navigation()).rejects.toMatchObject({ name: "NavigationRefused" });
      expect(asked).toEqual(["/list", "/doc/2"]);
    });

    test("an address the page writes meanwhile gives way to it, and is asked about once that move is refused", async () => {
      const { router, calls, asked, answers, holdMoves } = await decidingRouter();
      holdMoves();
      const writes = (query: string) => router.replace(`/doc/1?${query}`, { shallow: true });
      router.push("/list");
      const pressed = router.navigation();
      writes("tab=1");
      await settleMicrotasks();
      answers[0]?.(true);
      await pressed;
      await settleMicrotasks();
      expect([calls, asked]).toEqual([[["push", "/en/admin/list"]], ["/list"]]);

      calls.length = 0;
      router.push("/doc/1");
      answers[1]?.(true);
      await router.navigation();
      router.push("/other");
      const refused = router.navigation();
      writes("tab=2");
      writes("tab=3");
      answers[2]?.(false);
      await expect(refused).rejects.toMatchObject({ name: "NavigationRefused" });
      await settleMicrotasks();
      expect(asked.slice(2)).toEqual(["/other", "/doc/1?tab=3"]);
      answers[3]?.(true);
      await settleMicrotasks();
      expect(calls.slice(1)).toEqual([["replace", "/en/admin/doc/1?tab=3", { shallow: true }]]);
    });

    describe("a guard that is taken away before it has answered", () => {
      type AppRouter = Awaited<ReturnType<typeof ssrRouter>>;
      const moves = {
        "a page pressed since": (router: AppRouter) => router.push("/other"),
        "a back since": (router: AppRouter) => router.back(),
      };
      for (const [name, move] of Object.entries(moves))
        test(`does not lead to the page it was asked about over ${name}`, async () => {
          const { VisitorMove } = await import("./visitorMove");
          const { router, session, calls, answers, holdMoves } = await decidingRouter("/en/admin/list");
          router.push("/doc/1");
          const stop = holdMoves();
          router.push("/orders");
          const first = router.navigation();
          stop();
          VisitorMove.make(() => move(router));
          await session.settle();
          const [at, made] = [session.at(), calls.length];
          answers[0]?.(true);
          await first;
          await session.settle();
          expect([session.at(), calls.length]).toEqual([at, made]);
          expect(at).not.toBe("/en/admin/doc/1");
        });

      test("does not lead there over the browser's back since", async () => {
        const { router, session, answers, holdMoves } = await decidingRouter("/en/admin/list");
        router.push("/doc/1");
        const stop = holdMoves();
        router.push("/orders");
        stop();
        session.browserBack();
        answers[0]?.(true);
        await session.settle();
        expect(session.at()).toBe("/en/admin/list");
      });

      test("does not go back where the browser's back was asked about, over a page pressed since", async () => {
        const { VisitorMove } = await import("./visitorMove");
        const { router, session, answers, holdMoves } = await decidingRouter("/en/admin/list");
        router.push("/doc/1");
        const stop = holdMoves();
        session.browserBack();
        await session.settle();
        stop();
        VisitorMove.make(() => router.push("/other"));
        answers[0]?.(true);
        await session.settle();
        expect(session.at()).toBe("/en/admin/other");
      });

      test("holds up no move on the page the visitor went on to, though it never answers", async () => {
        const { router, session, calls, holdMoves } = await decidingRouter("/en/admin/list");
        router.push("/doc/1");
        const stop = holdMoves();
        router.push("/orders");
        stop();
        router.push("/other");
        await session.settle();
        calls.length = 0;
        router.addNavigationGuard(() => true);
        router.replace("/other?tab=1", { shallow: true });
        router.push("/second");
        await session.settle();
        expect(calls.map((call) => (call as unknown[])[1])).toEqual(["/en/admin/other?tab=1", "/en/admin/second"]);
      });

      const closings = {
        "takes the editor off the page's address": (router: AppRouter) => router.replace("/doc/1", { shallow: true }),
        "opens the page anew without its editor": (router: AppRouter) => router.replace("/doc/1"),
      };
      for (const [name, close] of Object.entries(closings))
        test(`leads there though the button that answers it ${name} as well`, async () => {
          const { VisitorMove } = await import("./visitorMove");
          const { router, session, answers, holdMoves } = await decidingRouter("/en/admin/doc/1");
          router.push("/doc/1?edit=1");
          const stop = holdMoves();
          VisitorMove.make(() => router.push("/orders"));
          VisitorMove.make(() => {
            stop();
            close(router);
            answers[0]?.(true);
          });
          await session.settle();
          expect(session.at()).toBe("/en/admin/orders");
        });

      test("leads there though that button writes an address the browser shows percent-encoded", async () => {
        const { VisitorMove } = await import("./visitorMove");
        const { router, session, answers, holdMoves } = await decidingRouter(encodeURI("/en/admin/doc/한글?edit=1"));
        const stop = holdMoves();
        VisitorMove.make(() => router.push("/orders"));
        VisitorMove.make(() => {
          stop();
          router.replace("/doc/한글", { shallow: true });
          answers[0]?.(true);
        });
        await session.settle();
        expect(session.at()).toBe("/en/admin/orders");
      });

      test.each([
        [
          "the browser's back",
          (_: AppRouter, session: ReturnType<typeof installSessionHistory>) => session.browserBack(),
        ],
        ["a back of the app's", (router: AppRouter) => router.back()],
      ] as const)("leads there though %s has closed a dialog with an entry of its own", async (_, close) => {
        const { VisitorMove } = await import("./visitorMove");
        const { router, session, answers, holdMoves } = await decidingRouter("/en/admin/doc/1");
        router.push("/doc/1?dialog=1");
        const stop = holdMoves();
        VisitorMove.make(() => router.push("/orders"));
        stop();
        VisitorMove.make(() => close(router, session));
        await session.settle();
        expect(session.at()).toBe("/en/admin/doc/1");
        answers[0]?.(true);
        await session.settle();
        expect(session.at()).toBe("/en/admin/orders");
      });

      test("holds up no move of the same page opened again, though it never answers", async () => {
        const { VisitorMove } = await import("./visitorMove");
        const { router, session, holdMoves } = await decidingRouter();
        const stop = holdMoves();
        VisitorMove.make(() => router.push("/orders"));
        stop();
        for (const href of ["/list", "/doc/1"]) VisitorMove.make(() => router.push(href));
        await session.settle();
        router.addNavigationGuard(() => true);
        VisitorMove.make(() => router.push("/other"));
        await session.settle();
        expect(session.at()).toBe("/en/admin/other");
      });

      test("is still waited for on a page the app moved on to where it is not taken away", async () => {
        const { router, session, asked, answers, holdMoves } = await decidingRouter("/en/admin/list");
        holdMoves();
        router.push("/orders");
        window.history.pushState(null, "", "/en/admin/doc/1");
        router.push("/other");
        await session.settle();
        expect(asked).toEqual(["/orders"]);
        answers[0]?.(true);
        await session.settle();
        expect(asked).toEqual(["/orders", "/other"]);
      });

      test("leads there though the page moved by itself since, or a back had no page to go to", async () => {
        const { VisitorMove } = await import("./visitorMove");
        const { router, session, calls, answers, holdMoves } = await decidingRouter();
        const stop = holdMoves();
        router.push("/orders");
        stop();
        router.replace("/doc/1?tab=1", { shallow: true });
        router.replace("/doc/2");
        VisitorMove.make(() => router.back());
        await session.settle();
        answers[0]?.(true);
        await settleMicrotasks();
        const pages = ["/en/admin/doc/1?tab=1", "/en/admin/doc/2", "/en/admin/orders"];
        expect(calls.map((call) => (call as unknown[])[1])).toEqual(pages);
      });
    });

    test("an address the visitor presses meanwhile takes its place", async () => {
      const { router, calls, asked, answers, holdMoves } = await decidingRouter();
      const { VisitorMove } = await import("./visitorMove");
      holdMoves();
      VisitorMove.make(() => router.push("/list"));
      VisitorMove.make(() => router.replace("/doc/1?tab=1", { shallow: true }));
      answers[0]?.(true);
      await settleMicrotasks();
      answers[1]?.(true);
      await router.navigation();
      expect(asked).toEqual(["/list", "/doc/1?tab=1"]);
      expect(calls).toEqual([["replace", "/en/admin/doc/1?tab=1", { shallow: true }]]);
    });

    test("a page pressed as the browser's back is made again opens over the page that back leads to", async () => {
      const { router, session, calls, answers, holdMoves } = await decidingRouter("/en/admin/list");
      router.push("/doc/1");
      calls.length = 0;
      const stop = holdMoves();
      session.browserBack();
      await session.settle();
      stop();
      router.addNavigationGuard(() => true);
      answers[0]?.(true);
      await settleMicrotasks();
      router.push("/other");
      expect([session.at(), calls]).toEqual(["/en/admin/doc/1", []]);
      await router.navigation();
      expect([session.at(), calls]).toEqual(["/en/admin/other", [["push", "/en/admin/other"]]]);
      session.browserBack();
      expect(session.at()).toBe("/en/admin/list");
    });

    test("a page pressed once the browser's back was let through is made in the place of that one", async () => {
      const { router, session, calls, asked, answers, holdMoves } = await decidingRouter("/en/admin/list");
      router.push("/doc/1");
      calls.length = 0;
      holdMoves();
      session.browserBack();
      answers[0]?.(true);
      await settleMicrotasks();
      router.push("/other");
      await session.settle();
      expect(session.at()).toBe("/en/admin/doc/1");
      answers[1]?.(true);
      await router.navigation();
      expect([asked, calls]).toEqual([["/list", "/other"], [["push", "/en/admin/other"]]]);
    });

    test("a guard is told of the page on screen while the browser undoes a back", async () => {
      const { router, session } = await decidingRouter("/en/admin/list");
      router.push("/doc/1");
      const asked: (string | null)[][] = [];
      router.addNavigationGuard(async ({ from, to }) => {
        asked.push([from, to]);
        return false;
      });
      session.browserBack();
      router.push("/other");
      await session.settle();
      expect(asked).toEqual([
        ["/doc/1", "/list"],
        ["/doc/1", "/other"],
      ]);
    });

    test("an address the page writes while the browser undoes a back that was let through gives way to it", async () => {
      const { router, session, calls, asked, answers, holdMoves } = await decidingRouter("/en/admin/list");
      router.push("/doc/1");
      calls.length = 0;
      holdMoves();
      session.browserBack();
      answers[0]?.(true);
      await settleMicrotasks();
      router.replace("/doc/1?tab=1", { shallow: true });
      await session.settle();
      expect([session.at(), asked, calls]).toEqual(["/en/admin/list", ["/list"], []]);
    });

    test("an address the page writes while the browser undoes a back that was refused is written", async () => {
      const { router, session, calls, answers, holdMoves } = await decidingRouter("/en/admin/list");
      const letGo = holdMoves();
      router.push("/doc/1");
      answers[0]?.(true);
      await router.navigation();
      letGo();
      calls.length = 0;
      router.addNavigationGuard(({ kind }) => kind !== "pop");
      session.browserBack();
      router.replace("/doc/1?tab=1", { shallow: true });
      await session.settle();
      expect(session.at()).toBe("/en/admin/doc/1");
      expect(calls).toEqual([["replace", "/en/admin/doc/1?tab=1", { shallow: true }]]);
    });

    test("the newer of two addresses is written though the older one is only made while a guard thinks", async () => {
      const { VisitorMove } = await import("./visitorMove");
      const { router, session, calls } = await decidingRouter("/en/admin/list");
      router.push("/doc/1");
      await session.settle();
      calls.length = 0;
      const thinks = Promise.withResolvers<boolean>();
      const stop = router.addNavigationGuard(({ to }) => (to === "/orders" ? thinks.promise : to !== "/list"));
      session.browserBack();
      router.replace("/doc/1?q=1", { shallow: true });
      VisitorMove.make(() => router.push("/orders"));
      router.replace("/doc/1?q=2", { shallow: true });
      await session.settle();
      thinks.resolve(false);
      for (let turn = 0; turn < 10; turn++) await settleMicrotasks();
      stop();
      expect(calls.map((call) => (call as unknown[])[1])).toEqual(["/en/admin/doc/1?q=1", "/en/admin/doc/1?q=2"]);
    });

    test("an address that waits is written though a back is asked for with no page to go to", async () => {
      const { VisitorMove } = await import("./visitorMove");
      const { router, calls } = await decidingRouter();
      const thinks = Promise.withResolvers<boolean>();
      const stop = router.addNavigationGuard(({ to }) => (to === "/orders" ? thinks.promise : true));
      VisitorMove.make(() => router.push("/orders"));
      router.replace("/doc/1?tab=2", { shallow: true });
      stop();
      VisitorMove.make(() => router.back());
      thinks.resolve(false);
      for (let turn = 0; turn < 10; turn++) await settleMicrotasks();
      expect(calls).toContainEqual(["replace", "/en/admin/doc/1?tab=2", { shallow: true }]);
    });

    test("navigation() follows an address written while the browser undoes a back that was refused", async () => {
      const { router, session, calls } = await decidingRouter("/en/admin/list");
      router.push("/doc/1");
      calls.length = 0;
      router.addNavigationGuard(({ kind }) => kind !== "pop");
      session.browserBack();
      router.replace("/doc/1?tab=1", { shallow: true });
      const written = router.navigation().then(() => calls.length);
      await session.settle();
      expect(await written).toBe(1);
    });

    test("an address the page writes gives way to the move of a guard that refused and sent the visitor elsewhere", async () => {
      const { router, calls, asked, answers, holdMoves } = await decidingRouter();
      router.addNavigationGuard(({ to }) => {
        if (to !== "/orders") return true;
        router.push("/signin");
        return false;
      });
      holdMoves();
      router.push("/orders");
      router.replace("/doc/1?tab=1", { shallow: true });
      await settleMicrotasks();
      for (const answer of answers) answer(true);
      await settleMicrotasks();
      expect([asked, calls]).toEqual([["/signin"], [["push", "/en/admin/signin"]]]);
    });

    describe("a replace the same press asks for next", () => {
      const pressed = async (before: string[] = []) => {
        const { VisitorMove } = await import("./visitorMove");
        const held = await decidingRouter();
        held.holdMoves();
        for (const href of before) held.router.push(href);
        VisitorMove.make(() => {
          held.router.push("/orders");
          held.router.replace("/orders?tab=new", { shallow: true });
        });
        return held;
      };

      test("is made after the move, as with a guard that answers at once", async () => {
        const { router, calls, asked, answers } = await pressed();
        const moved = router.navigation().then(() => calls.length);
        answers[0]?.(true);
        await settleMicrotasks();
        expect([asked, calls]).toEqual([["/orders", "/orders?tab=new"], [["push", "/en/admin/orders"]]]);
        answers[1]?.(true);
        expect(await moved).toBe(2);
        expect(calls.at(-1)).toEqual(["replace", "/en/admin/orders?tab=new", { shallow: true }]);
      });

      test("is asked about by itself where the move is refused", async () => {
        const { calls, asked, answers } = await pressed();
        answers[0]?.(false);
        await settleMicrotasks();
        answers[1]?.(true);
        await settleMicrotasks();
        expect(asked).toEqual(["/orders", "/orders?tab=new"]);
        expect(calls).toEqual([["replace", "/en/admin/orders?tab=new", { shallow: true }]]);
      });

      test("is made after the move that took the place of an older one", async () => {
        const { calls, asked, answers } = await pressed(["/list"]);
        for (const at of [0, 1, 2]) {
          answers[at]?.(true);
          await settleMicrotasks();
        }
        expect(asked).toEqual(["/list", "/orders", "/orders?tab=new"]);
        expect(calls).toEqual([
          ["push", "/en/admin/orders"],
          ["replace", "/en/admin/orders?tab=new", { shallow: true }],
        ]);
      });

      test("is given up with the move for one pressed later", async () => {
        const { router, calls, asked, answers } = await pressed();
        router.push("/list");
        for (const allowed of [true, true]) {
          answers.at(-1)?.(allowed);
          await settleMicrotasks();
        }
        expect([asked, calls]).toEqual([["/orders", "/list"], [["push", "/en/admin/list"]]]);
      });

      test("is given up with the move for the browser's back, which the guard lets through at once", async () => {
        const { router, session, calls } = await decidingRouter("/en/admin/list");
        const { VisitorMove } = await import("./visitorMove");
        router.push("/doc/1");
        calls.length = 0;
        const thinks = Promise.withResolvers<boolean>();
        router.addNavigationGuard(({ to }) => (to === "/orders" ? thinks.promise : true));
        VisitorMove.make(() => {
          router.push("/orders");
          router.replace("/orders?tab=new", { shallow: true });
        });
        session.browserBack();
        await session.settle();
        thinks.resolve(true);
        await settleMicrotasks();
        await session.settle();
        expect([session.at(), calls]).toEqual(["/en/admin/list", []]);
      });

      test("is asked about where the move is refused, though the page wrote its address meanwhile", async () => {
        const { router, calls, asked, answers } = await pressed();
        router.replace("/doc/1?tab=1", { shallow: true });
        await settleMicrotasks();
        for (const allowed of [false, true, true]) {
          answers.shift()?.(allowed);
          await settleMicrotasks();
        }
        expect(asked).toContain("/orders?tab=new");
        expect(calls.at(-1)).toEqual(["replace", "/en/admin/orders?tab=new", { shallow: true }]);
      });

      test("leaves `navigation()` that was read before it to the first move, and settles its own", async () => {
        const { VisitorMove } = await import("./visitorMove");
        const fateOf = async (moved: Promise<void>) =>
          await moved.then(
            () => "made",
            (error: Error) => error.name,
          );
        const ends = {
          "both let through": { allow: [true, true], fates: ["made", "made"] },
          "the first refused": { allow: [false, true], fates: ["NavigationRefused", "made"] },
          "the second refused": { allow: [true, false], fates: ["made", "NavigationRefused"] },
          "both refused": { allow: [false, false], fates: ["NavigationRefused", "NavigationRefused"] },
        };
        for (const [name, { allow, fates }] of Object.entries(ends)) {
          const { router, answers, holdMoves } = await decidingRouter();
          const stop = holdMoves();
          const read: Promise<string>[] = [];
          VisitorMove.make(() => {
            router.push("/orders");
            read.push(fateOf(router.navigation()));
            router.replace("/other");
            read.push(fateOf(router.navigation()));
          });
          for (const allowed of allow) {
            answers.shift()?.(allowed);
            await settleMicrotasks();
          }
          expect([name, await Promise.all(read)]).toEqual([name, fates]);
          stop();
        }
      });

      test("is made though the move before it throws, and settles `navigation()` where it throws itself", async () => {
        const { VisitorMove } = await import("./visitorMove");
        const { router, session } = await decidingRouter();
        const made: string[] = [];
        const move = (href: string) => {
          made.push(href.replace("/en/admin", ""));
          if (href.includes("nowhere")) throw new Error("no such page");
        };
        router.init({
          type: "ssr",
          side: "client",
          lang: "en",
          prefix: "admin",
          router: { ...recordingRouter([]), push: move, replace: move },
        });
        const thinks = Promise.withResolvers<boolean>();
        router.addNavigationGuard(({ to }) => (to === "/nowhere" ? thinks.promise : true));
        const read: Promise<string>[] = [];
        VisitorMove.make(() => {
          for (const [kind, href] of [
            ["push", "/nowhere"],
            ["replace", "/nowhere?again"],
            ["replace", "/other"],
          ] as const) {
            router[kind](href);
            const moved = router.navigation();
            read.push(
              moved.then(
                () => "made",
                (error: Error) => error.message,
              ),
            );
          }
        });
        thinks.resolve(true);
        expect(await Promise.all(read)).toEqual(["no such page", "no such page", "made"]);
        expect(made).toEqual(["/nowhere", "/nowhere?again", "/other"]);
        await session.settle();
      });

      test("gives way to an address the page wrote meanwhile only where one of the two is let through", async () => {
        const { VisitorMove } = await import("./visitorMove");
        for (const allowed of ["/doc/1", "/other", "/orders"]) {
          const { router, calls } = await decidingRouter();
          const stop = router.addNavigationGuard(async ({ to }) => {
            await settleMicrotasks();
            return !!to?.startsWith(allowed);
          });
          VisitorMove.make(() => {
            router.push("/orders");
            router.replace("/other");
          });
          router.replace("/doc/1?tab=1", { shallow: true });
          for (let turn = 0; turn < 10; turn++) await settleMicrotasks();
          stop();
          const [kind, href] = { "/orders": ["push", "/orders"], "/other": ["replace", "/other"] }[allowed] ?? [
            "replace",
            "/doc/1?tab=1",
          ];
          expect(calls.map((call) => (call as unknown[]).slice(0, 2))).toEqual([[kind, `/en/admin${href}`]]);
        }
      });

      test("keeps what it wrote on the page's own address, however soon the guard lets it through", async () => {
        const { VisitorMove } = await import("./visitorMove");
        for (const isSlow of [false, true]) {
          const { router, calls } = await decidingRouter();
          const thinks = Promise.withResolvers<boolean>();
          const stop = router.addNavigationGuard(({ to }) => {
            if (to === "/orders") return thinks.promise;
            return isSlow ? settleMicrotasks().then(() => true) : true;
          });
          VisitorMove.make(() => {
            router.push("/orders");
            router.replace("/doc/1?saved=1");
          });
          router.replace("/doc/1?tab=1", { shallow: true });
          thinks.resolve(false);
          for (let turn = 0; turn < 10; turn++) await settleMicrotasks();
          stop();
          expect(calls).toEqual([["replace", "/en/admin/doc/1?saved=1", undefined]]);
        }
      });

      test("refused after a double press, leaves the first press's push as made", async () => {
        const { VisitorMove } = await import("./visitorMove");
        const { router, calls } = await decidingRouter();
        router.addNavigationGuard(async ({ to }) => {
          await settleMicrotasks();
          return to !== "/other";
        });
        const read: Promise<string>[] = [];
        for (let time = 0; time < 2; time++)
          VisitorMove.make(() => {
            router.push("/orders");
            const moved = router.navigation();
            read.push(
              moved.then(
                () => "made",
                (error: Error) => error.name,
              ),
            );
            router.replace("/other");
          });
        expect(await Promise.all(read)).toEqual(["made", "made"]);
        expect(calls).toEqual([["push", "/en/admin/orders", undefined]]);
      });

      test("lets `navigation()` follow a later press that takes its place", async () => {
        const { router, calls, answers } = await pressed();
        const moved = router.navigation().then(() => calls.length);
        router.push("/list");
        for (let turn = 0; turn < 3; turn++) {
          answers.shift()?.(true);
          await settleMicrotasks();
        }
        expect([await moved, calls]).toEqual([1, [["push", "/en/admin/list"]]]);
      });
    });

    test("of two addresses one press writes while the browser undoes a back, the last one stays", async () => {
      const { router, session, calls, answers, holdMoves } = await decidingRouter("/en/admin/list");
      const { VisitorMove } = await import("./visitorMove");
      router.push("/doc/1");
      await session.settle();
      holdMoves();
      session.browserBack();
      answers.shift()?.(false);
      VisitorMove.make(() => {
        for (const query of ["a=1", "a=1&b=2"]) router.replace(`/doc/1?${query}`, { shallow: true });
      });
      for (let turn = 0; turn < 4; turn++) {
        for (const answer of answers.splice(0)) answer(true);
        await settleMicrotasks();
        await session.settle();
      }
      expect(calls.at(-1)).toEqual(["replace", "/en/admin/doc/1?a=1&b=2", { shallow: true }]);
    });

    test("the browser's back asked for meanwhile is made in its place", async () => {
      const { router, session, calls, asked, answers, holdMoves } = await decidingRouter("/en/admin/list");
      router.push("/doc/1");
      calls.length = 0;
      holdMoves();
      router.push("/other");
      const first = router.navigation();
      session.browserBack();
      await session.settle();
      expect(session.at()).toBe("/en/admin/doc/1");

      answers[0]?.(true);
      await first;
      await settleMicrotasks();
      answers[1]?.(true);
      await session.settle();
      expect(asked).toEqual(["/other", "/list"]);
      expect(calls).toEqual([]);
      expect(session.at()).toBe("/en/admin/list");
    });
  });

  test("guards are asked in turn, and one that throws or rejects keeps the page", async () => {
    envState.side = "client";
    installSessionHistory("/en/admin/doc/1");
    const calls: unknown[] = [];
    const router = await ssrRouter(calls);
    const order: string[] = [];
    const removeFirst = router.addNavigationGuard(async () => {
      order.push("first");
      throw new Error("save failed");
    });
    router.addNavigationGuard(() => {
      order.push("second");
      return true;
    });

    router.push("/list");
    await expect(router.navigation()).rejects.toMatchObject({ name: "NavigationRefused" });
    expect(order).toEqual(["first"]);
    expect(errors[0]).toContain("save failed");

    removeFirst();
    const removeThrowing = router.addNavigationGuard(() => {
      throw new Error("broken");
    });
    router.push("/list");
    await expect(router.navigation()).rejects.toMatchObject({ name: "NavigationRefused" });
    expect(order).toEqual(["first", "second"]);
    removeThrowing();
    router.push("/list");
    expect(calls).toEqual([["push", "/en/admin/list"]]);
  });

  test("a redirect, a not-found, a locale switch and a move off the origin are not asked", async () => {
    envState.side = "client";
    installSessionHistory("/en/admin/doc/1");
    const restoreTimeout = queueTimeouts();
    const calls: unknown[] = [];
    const router = await ssrRouter(calls);
    let asks = 0;
    router.addNavigationGuard(() => {
      asks += 1;
      return false;
    });

    router.redirect("/signin");
    router.notFound();
    router.setLang("ko");
    router.push("https://sso.example/authorize", { external: true });
    flushTimeouts();

    expect(asks).toBe(0);
    expect(calls).toEqual([
      ["replace", "/en/admin/signin", {}],
      ["replace", "/en/admin/404", {}],
      ["replace", "/ko/admin/doc/1", inPlace],
      ["push", "https://sso.example/authorize"],
    ]);
    restoreTimeout();
  });

  test("a browser back a guard refuses is undone before the shell sees it, and one it allows later is replayed", async () => {
    envState.side = "client";
    const session = installSessionHistory("/en/admin/list");
    const router = await ssrRouter([]);
    router.push("/doc/1");
    const answers: ((value: boolean) => void)[] = [];
    const asked: unknown[] = [];
    router.addNavigationGuard((navigation) => {
      asked.push(navigation);
      return answers.length ? new Promise<boolean>((resolve) => answers.push(resolve)) : false;
    });

    session.browserBack();
    await session.settle();
    expect(session.at()).toBe("/en/admin/doc/1");
    expect(session.shown).toEqual([]);
    expect(asked).toEqual([{ kind: "pop", isBack: true, from: "/doc/1", to: "/list" }]);

    answers.push(() => undefined);
    session.browserBack();
    await session.settle();
    expect(session.at()).toBe("/en/admin/doc/1");
    answers[1]?.(true);
    await session.settle();
    expect(session.at()).toBe("/en/admin/list");
    expect(session.shown).toEqual(["/en/admin/list"]);
    expect(asked).toHaveLength(2);
  });

  test("a browser back from a page that has not come gives that page up, and asks no guard about it", async () => {
    envState.side = "client";
    const session = installSessionHistory("/en/admin/list");
    const router = await ssrRouter([]);
    const { PendingNavigation } = await import("./pendingNavigation");
    router.push("/doc/1");
    let asks = 0;
    router.addNavigationGuard(() => {
      asks += 1;
      return false;
    });
    const pending = PendingNavigation.begin("https://example.test/en/admin/doc/2");
    pending.drop = () => PendingNavigation.end(pending);

    session.browserBack();
    await session.settle();
    expect(PendingNavigation.target()).toBeNull();
    expect([session.at(), session.shown, asks]).toEqual(["/en/admin/doc/1", [], 0]);
  });

  test("a move the app makes to an entry of its own, back to the page on screen, asks no guard", async () => {
    envState.side = "client";
    const session = installSessionHistory("/en/admin/list");
    const router = await ssrRouter([]);
    const { csrLocation } = await import("./csrLocation");
    router.push("/doc/1");
    session.browserBack();
    let asks = 0;
    router.addNavigationGuard(() => {
      asks += 1;
      return false;
    });

    csrLocation.go(1);
    await session.settle();
    expect([session.at(), session.shown, asks]).toEqual(["/en/admin/doc/1", ["/en/admin/list", "/en/admin/doc/1"], 0]);
  });

  test("a guard is told a browser back from a browser forward", async () => {
    envState.side = "client";
    const session = installSessionHistory("/en/admin/list");
    const router = await ssrRouter([]);
    router.push("/doc/1");
    const asked: unknown[] = [];
    router.addNavigationGuard((navigation) => {
      asked.push(navigation);
      return true;
    });

    session.browserBack();
    await session.settle();
    session.browserForward();
    await session.settle();
    expect(session.at()).toBe("/en/admin/doc/1");
    expect(asked).toEqual([
      { kind: "pop", isBack: true, from: "/doc/1", to: "/list" },
      { kind: "pop", isBack: false, from: "/list", to: "/doc/1" },
    ]);
  });

  test("a guard is told a back with no page under from the app's own replace to the same page", async () => {
    envState.side = "client";
    installSessionHistory("/en/chat/1");
    const { router } = await import("./router");
    router.init({ type: "csr", lang: "en", router: { ...recordingRouter([]), canGoBack: () => false } });
    const asked: unknown[] = [];
    router.addNavigationGuard((navigation) => {
      asked.push(navigation);
      return false;
    });

    router.backOrFallback("/home");
    router.replace("/home");
    router.backOrReplace("/home");
    expect(asked).toEqual([
      { kind: "replace", isBack: true, from: "/chat/1", to: "/home" },
      { kind: "replace", isBack: false, from: "/chat/1", to: "/home" },
      { kind: "replace", isBack: false, from: "/chat/1", to: "/home" },
    ]);
  });

  test("router.back() is asked once, not again when its popstate arrives", async () => {
    envState.side = "client";
    const session = installSessionHistory("/en/admin/list");
    const router = await ssrRouter([]);
    router.push("/doc/1");
    const asked: unknown[] = [];
    router.addNavigationGuard((navigation) => {
      asked.push(navigation);
      return true;
    });

    router.back();
    await session.settle();

    expect(session.at()).toBe("/en/admin/list");
    expect(session.shown).toEqual(["/en/admin/list"]);
    expect(asked).toEqual([{ kind: "back", isBack: true, from: "/doc/1", to: null }]);
  });

  test("a router.back() the shell does not carry out leaves the next browser back to be asked", async () => {
    envState.side = "client";
    const session = installSessionHistory("/en/admin/list");
    const shell = { backMovesNothing: true };
    const router = await ssrRouter([], shell);
    router.push("/doc/1");
    let isDirty = false;
    const asked: unknown[] = [];
    router.addNavigationGuard((navigation) => {
      asked.push(navigation);
      return !isDirty;
    });

    router.back();
    await session.settle();
    expect(session.at()).toBe("/en/admin/doc/1");

    isDirty = true;
    session.browserBack();
    await session.settle();
    expect(session.at()).toBe("/en/admin/doc/1");
    expect(session.shown).toEqual([]);
    expect(asked).toEqual([
      { kind: "back", isBack: true, from: "/doc/1", to: null },
      { kind: "pop", isBack: true, from: "/doc/1", to: "/list" },
    ]);
  });

  test("a router.back() nobody guarded lands, even when the page it returns to adds a guard before the pop", async () => {
    envState.side = "client";
    const session = installSessionHistory("/en/admin/list");
    const router = await ssrRouter([]);
    router.push("/doc/1");
    const asked: unknown[] = [];

    router.back();
    router.addNavigationGuard((navigation) => {
      asked.push(navigation);
      return false;
    });
    await session.settle();
    expect(session.at()).toBe("/en/admin/list");
    expect(asked).toEqual([]);
  });

  test("a second browser back while an async guard decides is refused, and the first still replays once allowed", async () => {
    envState.side = "client";
    const session = installSessionHistory("/en/admin/list");
    const router = await ssrRouter([]);
    router.push("/doc/1");
    router.push("/doc/2");
    const answers: ((value: boolean) => void)[] = [];
    router.addNavigationGuard(() => new Promise<boolean>((resolve) => answers.push(resolve)));

    session.browserBack();
    session.browserBack();
    await session.settle();
    await session.settle();
    expect(session.at()).toBe("/en/admin/doc/2");
    expect(answers).toHaveLength(1);

    answers[0]?.(true);
    await session.settle();
    expect(session.at()).toBe("/en/admin/doc/1");
    expect(session.shown).toEqual(["/en/admin/doc/1"]);
  });

  test("a guard added on the server is not kept, so a server push still only points at redirect()", async () => {
    envState.side = "server";
    const { router } = await import("./router");
    router.init({ type: "ssr", side: "server", lang: "en" });
    const remove = router.addNavigationGuard(() => false);

    expect(() => router.push("/list")).not.toThrow();
    expect(warnings).toEqual(["router.push(/en/list) does not navigate on the server; use router.redirect() there"]);
    remove();
  });

  test("a deep link that resets the stack is asked once for the whole stack", async () => {
    envState.side = "client";
    installSessionHistory("/en/org");
    const restoreTimeout = queueTimeouts();
    const calls: unknown[] = [];
    const { router } = await import("./router");
    router.init({
      type: "csr",
      lang: "en",
      router: recordingRouter(calls),
      routeManifest: ["/", "/:lang/org", "/:lang/org/o1"],
    });
    const asked: unknown[] = [];
    router.addNavigationGuard((navigation) => {
      asked.push(navigation);
      return true;
    });

    router.enterDeepLink("/org/o1", { resetStack: true });
    flushTimeouts();

    expect(asked).toEqual([{ kind: "replace", isBack: false, from: "/org", to: "/org/o1" }]);
    expect(calls).toEqual([
      ["replace", "/en/org", {}],
      ["push", "/en/org/o1", {}],
    ]);
    restoreTimeout();
  });

  test("a push made before init is asked when it runs", async () => {
    envState.side = "client";
    installSessionHistory("/en/doc/1");
    const calls: unknown[] = [];
    const { router } = await import("./router");
    const asked: unknown[] = [];
    router.addNavigationGuard((navigation) => {
      asked.push(navigation);
      return false;
    });

    router.push("/list");
    const pending = router.navigation();
    expect(asked).toEqual([]);
    router.init({ type: "ssr", side: "client", lang: "en", router: recordingRouter(calls) });

    await expect(pending).rejects.toMatchObject({ name: "NavigationRefused" });
    expect(asked).toEqual([{ kind: "push", isBack: false, from: "/doc/1", to: "/list" }]);
    expect(calls).toEqual([]);
  });
});
