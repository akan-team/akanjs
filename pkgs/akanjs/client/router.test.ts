import "../test/registerDom";
import { afterEach, beforeAll, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import * as base from "akanjs/base";
import { Logger } from "akanjs/common";
import { setTestEnv } from "../store/store.fixture";
import { csrLocation } from "./csrLocation";
import type { NavigationAttempt } from "./navigationGuards";
import { PendingNavigation } from "./pendingNavigation";
import type { RouteManifest, RouteOptions, RouterInstance } from "./router";
import { serverMoveOptions } from "./serverMove";
import { VisitorMove } from "./visitorMove";

const origin = "http://localhost";
const env = { side: "client" as "client" | "server", operationMode: "local" };
let routerModule: typeof import("./router");

beforeAll(async () => {
  setTestEnv("routertest");
  process.env.AKAN_PUBLIC_LOCALES = "en,ko";
  process.env.AKAN_PUBLIC_DEFAULT_LOCALE = "en";
  (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL(`${origin}/en`);
  const { getEnv } = base;
  mock.module("akanjs/base", () => ({ ...base, getEnv: () => ({ ...getEnv(), ...env }) }));
  routerModule = await import("./router");
});

const showAddress = (href: string) => window.history.replaceState(null, "", `${origin}${href}`);

type Call = [does: string, href?: string, options?: unknown];

interface ShellOptions {
  type?: "csr" | "ssr";
  lang?: string;
  prefix?: string;
  routes?: RouteManifest | string[];
  indexPath?: string;
  shell?: Partial<RouterInstance>;
}

/** A router over a shell that writes down what it is asked and moves the address as a browser would. */
const routerOver = (
  calls: Call[],
  { type = "csr", lang = "en", prefix, routes, indexPath, shell = {} }: ShellOptions = {},
) => {
  const router: RouterInstance = {
    push: (href, options) => void calls.push(["push", href, options]),
    replace: (href, options) => void calls.push(["replace", href, options]),
    back: (options) => void calls.push(["back", undefined, options]),
    refresh: (options) => void calls.push(["refresh", undefined, options]),
    ...shell,
  };
  const options = { lang, prefix, routeManifest: routes, indexPath, router };
  if (type === "csr") routerModule.router.init({ type, ...options });
  else routerModule.router.init({ type, side: "client", ...options });
  return routerModule.router;
};

const doneOf = (calls: Call[]) => calls.map(([does, href]) => (href ? `${does} ${href}` : does));
const turn = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The timers a deep link sets, run in the order it set them, whatever each one waits. */
const heldTimers = () => {
  const held: (() => void)[] = [];
  const timer = spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void) =>
    held.push(run)) as unknown as typeof setTimeout);
  return {
    next: () => held.shift()?.(),
    left: () => held.length,
    [Symbol.dispose]: () => timer.mockRestore(),
  };
};

beforeEach(() => {
  env.side = "client";
  env.operationMode = "local";
  globalThis.__AKAN_ROUTER__ = undefined;
  showAddress("/en");
});

afterEach(() => {
  mock.restore();
  delete process.env.AKAN_PUBLIC_LOCALE_PREFIX;
  PendingNavigation.clear();
  globalThis.__AKAN_DEV_SYNC_NAVIGATION__ = undefined;
  globalThis.__AKAN_DEV_SYNC_NAVIGATION_APPLYING__ = undefined;
});

describe("a router that cannot serve a call", () => {
  test("says it is not initialized, where a push, a replace or a deep link would wait for it", () => {
    const { router } = routerModule;
    expect(router.isInitialized).toBe(false);
    for (const call of [
      () => router.back(),
      () => router.refresh(),
      () => router.backOrReplace("/docs"),
      () => router.setLang("ko"),
      () => router.notFound(),
      () => router.resolveDeepLinkStack("/docs"),
    ])
      expect(call).toThrow(expect.objectContaining({ code: "routerNotInitialized" }));
  });

  test("refuses on the server what only a browser has, and has no page to go back to there", async () => {
    env.side = "server";
    const { router } = routerModule;
    for (const call of [
      () => router.back(),
      () => router.refresh(),
      () => router.backOrReplace("/docs"),
      () => router.setLang("ko"),
      () => router.getPath(),
      () => router.getFullPath(),
      () => router.getDestination(),
    ])
      expect(call).toThrow(expect.objectContaining({ code: "clientOnly" }));
    await expect(router.keepLang("ko")).rejects.toMatchObject({ code: "clientOnly" });
    expect(router.canGoBack()).toBe(false);
  });
});

describe("a move made before the router is initialized", () => {
  test("that fails as it runs rejects navigation(), is logged, and leaves the moves after it", async () => {
    const error = spyOn(Logger, "error").mockImplementation(() => undefined);
    const { router } = routerModule;
    router.push("/broken");
    const broken = router.navigation();
    router.push("/docs");
    const calls: Call[] = [];
    routerOver(calls, {
      shell: {
        push: (href) => {
          if (href.includes("/broken")) throw new Error("the shell broke");
          calls.push(["push", href]);
        },
      },
    });

    await expect(broken).rejects.toThrow("the shell broke");
    await expect(router.navigation()).resolves.toBeUndefined();
    expect(doneOf(calls)).toEqual(["push /en/docs"]);
    expect(error.mock.calls.flat().join()).toContain("before the router was initialized failed");
  });
});

describe("what a router counts", () => {
  test("a move is counted once it is made, a redirect and a not-found as both, a refusal and a locale switch as none", async () => {
    spyOn(Logger, "warn").mockImplementation(() => undefined);
    const calls: Call[] = [];
    const router = routerOver(calls);
    const counts = () => [router.navigationCount(), router.redirectCount()];

    router.push("/a");
    router.replace("/b");
    router.back();
    expect(counts()).toEqual([3, 0]);
    router.redirect("/c");
    router.notFound();
    expect(counts()).toEqual([5, 2]);
    const last = router.navigation();
    router.setLang("ko");
    router.push("https://elsewhere.test/x");
    const remove = router.addNavigationGuard(() => false);
    router.push("/d");
    remove();
    expect(counts()).toEqual([5, 2]);
    expect(router.navigation()).not.toBe(last);
    await expect(router.navigation()).rejects.toMatchObject({ code: "navigationRefused" });
  });

  test("navigation() is the last push, replace or back, which a redirect after it does not change", () => {
    const router = routerOver([]);
    router.push("/a");
    const pushed = router.navigation();
    router.redirect("/b");
    router.notFound();
    router.refresh();
    expect(router.navigation()).toBe(pushed);
  });

  test("a shell hears each move before it is asked to make it, and takes a redirect over when it says so", () => {
    const calls: Call[] = [];
    const router = routerOver(calls, {
      shell: {
        noteMove: () => void calls.push(["note"]),
        makeRedirect: (href, options, make) => {
          calls.push(["redirect", href, options]);
          make();
        },
      },
    });
    router.push("/a");
    router.back();
    router.redirect("/b", { method: "push" });
    expect(doneOf(calls)).toEqual(["note", "push /en/a", "note", "back", "redirect /b", "push /en/b"]);
  });
});

describe("a move between servers", () => {
  test("changes the server before the page there is asked for, in the same turn, and tells of it after", () => {
    const calls: Call[] = [];
    const router = routerOver(calls);
    const step = serverMoveOptions({
      change: () => void calls.push(["change"]),
      tell: () => void calls.push(["tell"]),
    });
    router.replace("/home", step);
    expect(doneOf(calls)).toEqual(["change", "replace /en/home", "tell"]);
    expect(router.getDestination().path).toBe("/");
  });
});

describe("the page a frame hears of", () => {
  const heard: string[] = [];
  beforeEach(() => {
    heard.length = 0;
    Object.defineProperty(window, "parent", {
      value: { postMessage: ({ path }: { path: string }) => heard.push(path) },
      configurable: true,
    });
  });
  afterEach(() => {
    Object.defineProperty(window, "parent", { value: window, configurable: true });
  });

  test("on a refresh is the one a server-rendered app is loading, or the one on screen", () => {
    showAddress("/en/docs/1?tab=a");
    const calls: Call[] = [];
    const router = routerOver(calls, { type: "ssr" });
    router.refresh();
    PendingNavigation.begin("/en/docs/2");
    router.refresh({ scope: "page" });
    expect(heard).toEqual(["/docs/1", "/docs/2"]);
    expect(calls).toEqual([
      ["refresh", undefined, undefined],
      ["refresh", undefined, { scope: "page" }],
    ]);
  });

  test("on a refresh is the one on screen in a CSR app, and a redirect tells of the page it leads to", () => {
    showAddress("/en/docs/1?tab=a");
    const router = routerOver([]);
    PendingNavigation.begin("/en/docs/2");
    router.refresh();
    router.redirect("/docs/3", { method: "push" });
    expect(heard).toEqual(["/docs/1", "/docs/3"]);
  });
});

describe("a dev server's other screens", () => {
  test("hear of a push and a replace, and not of a back or a redirect", () => {
    const heard: string[] = [];
    globalThis.__AKAN_DEV_SYNC_NAVIGATION__ = (href, kind) => void heard.push(`${kind} ${href}`);
    const router = routerOver([], { prefix: "admin" });
    router.push("/en/admin/list?tab=a#top");
    router.replace("/list");
    router.back();
    router.redirect("/home");
    expect(heard).toEqual(["push /list?tab=a#top", "replace /list"]);
  });

  test("replay a move without asking a guard, which was asked where it was made, and without telling again", () => {
    const heard: unknown[] = [];
    globalThis.__AKAN_DEV_SYNC_NAVIGATION__ = (href) => void heard.push(href);
    const calls: Call[] = [];
    const router = routerOver(calls);
    router.addNavigationGuard(() => false);
    globalThis.__AKAN_DEV_SYNC_NAVIGATION_APPLYING__ = true;
    router.push("/list");
    expect(doneOf(calls)).toEqual(["push /en/list"]);
    expect(heard).toEqual([]);
  });
});

describe("the index page", () => {
  const routes = ["/", "/:lang/docs", "/:lang/docs/:id"];

  test("is the app's root where the manifest lacks the one named, for a deep link, a redirect and a back", () => {
    const calls: Call[] = [];
    const router = routerOver(calls, {
      type: "ssr",
      routes,
      indexPath: "/gone?from=config",
      shell: { canGoBack: undefined },
    });
    spyOn(Logger, "warn").mockImplementation(() => undefined);
    expect(router.resolveDeepLinkStack("/docs")).toEqual(["/", "/docs"]);
    router.redirect("https://elsewhere.test/x");
    router.backOrFallback();
    expect(doneOf(calls)).toEqual(["replace /en", "replace /en"]);
  });

  test("is named again by a second init, which reads its own manifest", () => {
    routerOver([], { routes, indexPath: "/gone" });
    const router = routerOver([], { routes: { routes: ["/", "/home", "/docs"] }, indexPath: "/home/?a=1" });
    expect(router.resolveDeepLinkStack("/docs")).toEqual(["/home", "/docs"]);
    expect(router.resolveDeepLinkStack("/home#top")).toEqual(["/home#top"]);
    expect(router.resolveDeepLinkStack("/docs/1")).toEqual([]);
  });

  test("is not gone to while there is a page to go back to", () => {
    const calls: Call[] = [];
    const router = routerOver(calls, { shell: { canGoBack: () => true } });
    router.backOrFallback("/docs", { scrollToTop: false });
    expect(calls).toEqual([["back", undefined, { scrollToTop: false }]]);
  });

  test("under a deep link is a page every link opens without a manifest", () => {
    const router = routerOver([], { indexPath: "/home" });
    expect(router.resolveDeepLinkStack("/docs/1?tab=a")).toEqual(["/home", "/docs/1?tab=a"]);
    expect(router.resolveDeepLinkStack("/home")).toEqual(["/home"]);
  });
});

describe("a deep link", () => {
  const manifest: RouteManifest = {
    routes: ["/:lang/office", "/:lang/office/docs", "/:lang/office/docs/:id"],
    stackOn: { "/:lang/office/docs/:id": "/docs" },
  };

  test("moves one page at a time with the options it was given, each the last move in its turn", async () => {
    showAddress("/en/office");
    const calls: Call[] = [];
    const router = routerOver(calls, { prefix: "office", routes: manifest });
    using timers = heldTimers();
    const options: RouteOptions = { scrollToTop: true };
    expect(router.enterDeepLink("https://app.test/en/office/docs/7?tab=a#top", options)).toBe(true);
    const first = router.navigation();
    expect(calls).toEqual([["push", "/en/office/docs", options]]);
    expect(timers.left()).toBe(1);
    timers.next();
    expect(calls).toEqual([
      ["push", "/en/office/docs", options],
      ["push", "/en/office/docs/7?tab=a#top", options],
    ]);
    expect(router.navigation()).not.toBe(first);
    expect(router.navigationCount()).toBe(2);
  });

  test("a guard refuses moves nothing and leaves the app in the language it was in", async () => {
    showAddress("/en/office/docs");
    const calls: Call[] = [];
    const router = routerOver(calls, { prefix: "office", routes: manifest });
    const asked: NavigationAttempt[] = [];
    const remove = router.addNavigationGuard((navigation) => {
      asked.push(navigation);
      return asked.length > 1;
    });
    expect(router.enterDeepLink("/ko/office/docs/7")).toBe(true);
    await expect(router.navigation()).rejects.toMatchObject({ code: "navigationRefused" });
    expect(calls).toEqual([]);
    expect(router.getPrefixedPath("/docs")).toBe("/en/office/docs");

    expect(router.enterDeepLink("/ko/office/docs/7")).toBe(true);
    remove();
    expect(asked.map(({ kind, from }) => `${kind} ${from}`)).toEqual(["push /docs", "push /docs"]);
    expect(doneOf(calls)).toEqual(["push /ko/office/docs/7"]);
    expect(router.getPrefixedPath("/docs")).toBe("/ko/office/docs");
  });

  test("the manifest lacks is refused when it resets the stack, and opened alone when it does not", () => {
    showAddress("/en/office");
    const calls: Call[] = [];
    const router = routerOver(calls, { prefix: "office", routes: manifest });
    expect(router.enterDeepLink("/gone/1", { resetStack: true })).toBe(false);
    expect(calls).toEqual([]);
    expect(router.enterDeepLink("/gone/1")).toBe(true);
    expect(doneOf(calls)).toEqual(["push /en/office/gone/1"]);
  });
});

describe("a deep link an SSR app opens page by page", () => {
  const routes: RouteManifest = {
    routes: ["/:lang/home", "/:lang/docs", "/:lang/docs/:id", "/:lang/desk"],
    stackOn: { "/:lang/docs/:id": "/docs" },
  };

  /** A shell whose pages come when they are answered; a newer move takes the place of the one on its way. */
  const answeringRouter = () => {
    showAddress("/en/home");
    const calls: Call[] = [];
    const asked: { land: () => void; refuse: () => void }[] = [];
    let last: object | null = null;
    const ask =
      (kind: "push" | "replace") =>
      (href: string): Promise<void> => {
        calls.push([kind, href]);
        const move = {};
        last = move;
        return new Promise<void>((resolve, reject) => {
          asked.push({
            land: () => {
              if (last === move) csrLocation[kind]({}, href);
              resolve();
            },
            refuse: () => reject(new Error("no such page")),
          });
        });
      };
    const router = routerOver(calls, { type: "ssr", routes, shell: { push: ask("push"), replace: ask("replace") } });
    const settled = async () => {
      for (let round = 0; round < 10; round++) await Promise.resolve();
    };
    const answer = async (does: "land" | "refuse") => {
      asked.shift()?.[does]();
      await settled();
    };
    return { calls, router, answer };
  };

  test("is not taken the place of by a page it leaves that moves by itself while the next one is on its way", async () => {
    const { calls, router, answer } = answeringRouter();
    using timers = heldTimers();
    router.enterDeepLink("/docs/7");
    router.replace("/desk");
    await answer("land");
    expect([doneOf(calls), csrLocation.href]).toEqual([["push /en/docs"], "/en/docs"]);

    timers.next();
    router.replace("/desk");
    await answer("land");
    expect([doneOf(calls), csrLocation.href]).toEqual([["push /en/docs", "push /en/docs/7"], "/en/docs/7"]);
    await expect(router.navigation()).resolves.toBeUndefined();
  });

  test("lets the page under it leave between two steps, and opens its own over where that led", async () => {
    const { calls, router, answer } = answeringRouter();
    using timers = heldTimers();
    router.enterDeepLink("/docs/7");
    await answer("land");
    router.replace("/desk");
    await answer("land");
    timers.next();
    await answer("land");
    expect(doneOf(calls)).toEqual(["push /en/docs", "replace /en/desk", "push /en/docs/7"]);
  });

  test("whose page is refused leaves the page on screen free to move, as it asked to", async () => {
    const { calls, router, answer } = answeringRouter();
    router.enterDeepLink("/docs");
    router.replace("/desk");
    await answer("refuse");
    expect(doneOf(calls)).toEqual(["push /en/docs", "replace /en/desk"]);
  });

  test("leaves the page on screen no say in what the visitor pressed over the link", async () => {
    const { calls, router, answer } = answeringRouter();
    router.enterDeepLink("/docs");
    router.replace("/desk");
    VisitorMove.make(() => router.push("/home"));
    await answer("refuse");
    expect(doneOf(calls)).toEqual(["push /en/docs", "push /en/home"]);
  });

  test("gives way to a press, and to a back that has nothing under it", async () => {
    const { calls, router } = answeringRouter();
    router.enterDeepLink("/docs");
    VisitorMove.make(() => router.replace("/desk"));
    expect(doneOf(calls)).toEqual(["push /en/docs", "replace /en/desk"]);

    const back = answeringRouter();
    back.router.enterDeepLink("/docs");
    back.router.backOrFallback("/home");
    expect(doneOf(back.calls)).toEqual(["push /en/docs", "replace /en/home"]);
  });
});

describe("an address", () => {
  test("is the app's own with or without a basePath, and in the locale asked for", () => {
    showAddress("/en/office/docs/7?tab=a");
    const router = routerOver([], { prefix: "office" });
    expect(router.getPrefix()).toBe("office");
    expect(router.getPath()).toBe("/docs/7");
    expect(router.getPath("/en/office")).toBe("/");
    expect(router.routeOf("/ko/office/docs", "ko")).toBe("/docs");
    expect(router.routeOf("/ko/office/docs")).toBe("/ko/office/docs");
    expect(router.getPrefixedPath("/docs")).toBe("/en/office/docs");

    showAddress("/en/docs/7");
    const bare = routerOver([]);
    expect(bare.getPrefix()).toBe("");
    expect(bare.getPrefixedPath("/docs")).toBe("/docs");
  });

  describe("of the page on screen, whole, is what the router makes of its route", () => {
    const fullPathsAt = (shown: string, options: ShellOptions = {}) => {
      showAddress(shown);
      const router = routerOver([], options);
      const { href } = routerModule.getPathInfo(router.getPath(), options.lang ?? "en", options.prefix ?? "");
      return { routed: href, full: router.getFullPath(), withoutLang: router.getFullPath(false) };
    };

    test("without a basePath", () => {
      expect(fullPathsAt("/en/docs/7?tab=a#top")).toEqual({
        routed: "/en/docs/7",
        full: "/en/docs/7",
        withoutLang: "/docs/7",
      });
      expect(fullPathsAt("/en")).toEqual({ routed: "/en", full: "/en", withoutLang: "/" });
    });

    test("with a basePath, which an address without it gains", () => {
      const office = { routed: "/en/office/docs/7", full: "/en/office/docs/7", withoutLang: "/office/docs/7" };
      expect(fullPathsAt("/en/office/docs/7", { prefix: "office" })).toEqual(office);
      expect(fullPathsAt("/en/office", { prefix: "office" })).toEqual({
        routed: "/en/office",
        full: "/en/office",
        withoutLang: "/office",
      });
      env.operationMode = "cloud";
      expect(fullPathsAt("/en/docs/7", { type: "ssr", prefix: "office" })).toEqual(office);
    });

    test("where the default locale has no segment", () => {
      process.env.AKAN_PUBLIC_LOCALE_PREFIX = "as-needed";
      const ssr = (prefix?: string) => ({ type: "ssr" as const, prefix });
      expect(fullPathsAt("/docs/7", ssr())).toEqual({ routed: "/docs/7", full: "/docs/7", withoutLang: "/docs/7" });
      expect(fullPathsAt("/", ssr())).toEqual({ routed: "/", full: "/", withoutLang: "/" });
      expect(fullPathsAt("/office/docs/7", ssr("office"))).toEqual({
        routed: "/office/docs/7",
        full: "/office/docs/7",
        withoutLang: "/office/docs/7",
      });
      expect(fullPathsAt("/ko/docs/7", { type: "ssr", lang: "ko" })).toEqual({
        routed: "/ko/docs/7",
        full: "/ko/docs/7",
        withoutLang: "/docs/7",
      });
    });

    test("in a CSR app, whose addresses keep the segment", () => {
      process.env.AKAN_PUBLIC_LOCALE_PREFIX = "as-needed";
      expect(fullPathsAt("/en/docs/7")).toMatchObject({ full: "/en/docs/7", withoutLang: "/docs/7" });
    });

    test("starts with one slash where the address on screen has two", () => {
      expect(fullPathsAt("/en//docs/7").withoutLang).toBe("/docs/7");
    });
  });

  test("hides the basePath from a server-rendered app outside local mode, for a guard and the destination too", () => {
    env.operationMode = "cloud";
    showAddress("/en/docs/7?tab=a");
    const asked: NavigationAttempt[] = [];
    const calls: Call[] = [];
    const router = routerOver(calls, { type: "ssr", prefix: "office" });
    router.addNavigationGuard((navigation) => {
      asked.push(navigation);
      return true;
    });
    router.push("/office/list");
    expect(asked).toEqual([{ kind: "push", isBack: false, from: "/docs/7?tab=a", to: "/list" }]);
    expect(doneOf(calls)).toEqual(["push /en/office/list"]);
    PendingNavigation.begin(`${origin}/en/office/list`);
    expect(router.getDestination()).toMatchObject({ href: "/en/office/list", path: "/office/list" });
  });

  test("a CSR app is going to is read past its basePath in every mode", async () => {
    env.operationMode = "cloud";
    showAddress("/en/office/docs/7");
    const router = routerOver([], { prefix: "office" });
    router.replace("/list?tab=a");
    expect(router.getDestination()).toEqual({
      href: "/en/office/list?tab=a",
      pathname: "/en/office/list",
      path: "/list",
      searchParams: { tab: "a" },
    });
    await turn();
    expect(router.getDestination().path).toBe("/docs/7");
  });

  test("of a link from outside is a path on the app, however the link writes it", () => {
    const { normalizeDeepLinkHref } = routerModule;
    expect(
      ["", "/", "/docs//?q=1", "app://", "app://docs/", "app:/docs/7?q=1#top", "//cdn.test/x", "docs/7"].map((href) =>
        normalizeDeepLinkHref(href, origin),
      ),
    ).toEqual(["/", "/", "/docs?q=1", "/", "/docs", "/docs/7?q=1#top", "/x", "/docs/7"]);
  });
});
