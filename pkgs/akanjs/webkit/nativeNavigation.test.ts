import { afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { installMockHost, type MockHost } from "@akanjs/native/core/testing";
import type { NativeBackState } from "./nativeNavigation";

const routerState = {
  isInitialized: true,
  entered: [] as { href: string; resetStack: boolean }[],
  fallbacks: [] as string[],
  navigations: 0,
  redirects: 0,
};
const redirect = () => {
  routerState.navigations += 1;
  routerState.redirects += 1;
};
const events = { exits: 0, backs: 0, dismissed: 0 };
const presentations: unknown[] = [];
let host: MockHost | null = null;

beforeAll(() => {
  mock.module("akanjs/client", () => ({
    debugFrame: () => undefined,
    normalizeDeepLinkHref: (url: string) => url.replace(/^[a-z]+:\/\//, "/"),
    router: {
      get isInitialized() {
        return routerState.isInitialized;
      },
      enterDeepLink: (href: string, { resetStack }: { resetStack: boolean }) => {
        routerState.entered.push({ href, resetStack });
        return true;
      },
      backOrFallback: (path: string) => {
        routerState.fallbacks.push(path);
        routerState.navigations += 1;
      },
      navigationCount: () => routerState.navigations,
      redirectCount: () => routerState.redirects,
      navigation: () => Promise.resolve(),
    },
  }));
});

const installShell = (platform: "ios" | "android" = "android", { withPush = false } = {}) => {
  host = installMockHost({
    platform,
    plugins: {
      app: {
        methods: {
          exit: () => {
            events.exits += 1;
          },
        },
        events: ["urlOpen", "backButton"],
      },
      ...(withPush
        ? {
            push: {
              methods: {
                setForegroundPresentation: (args: unknown) => {
                  presentations.push(args);
                },
              },
              events: ["action"],
            },
          }
        : {}),
    },
  });
  Object.defineProperty(globalThis, "window", {
    value: { __AKAN_MOBILE_TARGET__: { name: "default", basePath: "admin", indexPath: "/explore" }, setTimeout },
    configurable: true,
  });
  return host;
};

const navigationOf = async (state: Partial<NativeBackState> & { historyIdx?: number } = {}) => {
  const { NativeNavigation } = await import("./nativeNavigation");
  const backState: NativeBackState = {
    path: "/:lang/admin/explore",
    keyboardHeight: 0,
    keyboardVisible: false,
    router: {
      back: () => {
        events.backs += 1;
      },
    },
    ...state,
  };
  return new NativeNavigation({
    historyIdx: () => state.historyIdx ?? 0,
    backState: () => backState,
    dismissKeyboard: () => {
      events.dismissed += 1;
    },
  });
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  host?.uninstall();
  host = null;
  routerState.isInitialized = true;
  routerState.entered.length = 0;
  routerState.fallbacks.length = 0;
  routerState.navigations = 0;
  routerState.redirects = 0;
  Object.assign(events, { exits: 0, backs: 0, dismissed: 0 });
  presentations.length = 0;
  Object.defineProperty(globalThis, "window", { value: undefined, configurable: true });
});

describe("NativeNavigation", () => {
  test("the launch link starts a fresh stack and a later one pushes, each once", async () => {
    const shell = installShell();
    const stop = (await navigationOf()).listen();
    await settle();

    shell.emit("app", "urlOpen", { url: "minimal://en/orders/1" });
    shell.emit("app", "urlOpen", { url: "minimal://en/orders/1" });
    await settle();
    expect(routerState.entered).toEqual([{ href: "/en/orders/1", resetStack: true }]);

    shell.emit("app", "urlOpen", { url: "minimal://en/orders/2" });
    await settle();
    expect(routerState.entered.at(-1)).toEqual({ href: "/en/orders/2", resetStack: false });

    stop();
    await settle();
    expect(shell.subscriptions("app", "urlOpen")).toBe(0);
  });

  test("the page for what other apps send opens as a link does, and stays when it is the one on screen", async () => {
    installShell();
    const away = await navigationOf();
    away.openIncoming("/incoming?tab=new");
    expect(routerState.entered).toEqual([{ href: "/incoming?tab=new", resetStack: true }]);
    const there = await navigationOf({ path: "/:lang/admin/incoming" });
    there.openIncoming("/incoming?tab=new");
    expect(routerState.entered).toHaveLength(1);
  });

  test("a link that arrives before the router is up is handed to it at once, which holds it until init", async () => {
    installShell();
    routerState.isInitialized = false;
    const navigation = await navigationOf();

    navigation.openDeepLink("minimal://en/orders/1");
    expect(routerState.entered).toEqual([{ href: "/en/orders/1", resetStack: true }]);
  });

  test("back puts the keyboard away, walks the history, falls back to the index, then leaves the app", async () => {
    installShell();
    (await navigationOf({ keyboardVisible: true, historyIdx: 2 })).back();
    (await navigationOf({ historyIdx: 2 })).back();
    (await navigationOf({ path: "/:lang/admin/orders/1" })).back();
    (await navigationOf()).back();
    await settle();

    expect(events).toEqual({ dismissed: 1, backs: 1, exits: 1 });
    expect(routerState.fallbacks).toEqual(["/explore"]);
  });

  test("an index with a query is home by its path: back below it falls back to it whole, back on it leaves", async () => {
    installShell();
    Object.assign(window.__AKAN_MOBILE_TARGET__ ?? {}, { indexPath: "/explore?tab=new" });
    (await navigationOf({ path: "/:lang/admin/orders/1" })).back();
    (await navigationOf()).back();
    await settle();

    expect(routerState.fallbacks).toEqual(["/explore?tab=new"]);
    expect(events.exits).toBe(1);
  });

  const signinOf = async () => {
    const { NativeNavigation } = await import("./nativeNavigation");
    const state = { path: "/:lang/admin/signin" };
    const navigation = new NativeNavigation({
      historyIdx: () => 0,
      backState: () => ({ ...state, keyboardHeight: 0, keyboardVisible: false, router: { back: () => undefined } }),
      dismissKeyboard: () => undefined,
    });
    return { NativeNavigation, navigation, state };
  };

  test("back leaves the app when the index refuses the visitor back to the page before it shows", async () => {
    installShell();
    const { NativeNavigation, navigation } = await signinOf();
    navigation.back();
    expect(routerState.fallbacks).toEqual(["/explore"]);
    expect(events.exits).toBe(0);

    redirect();
    NativeNavigation.turnedBack();
    await settle();
    expect(events.exits).toBe(1);
  });

  test("back leaves the app when the index shows and redirects the visitor back to the page", async () => {
    installShell();
    const { navigation, state } = await signinOf();
    navigation.back();
    state.path = "/:lang/admin/explore";
    navigation.syncBack();
    await settle();
    expect(events.exits).toBe(0);

    redirect();
    state.path = "/:lang/admin/signin";
    navigation.syncBack();
    await settle();
    expect(events.exits).toBe(1);
  });

  test("a fallback the visitor moved on from, or no back at all, leaves nothing to exit on", async () => {
    installShell();
    const { NativeNavigation, navigation, state } = await signinOf();
    NativeNavigation.turnedBack();
    navigation.back();
    state.path = "/:lang/admin/explore";
    navigation.syncBack();
    routerState.navigations += 1;
    state.path = "/:lang/admin/signin";
    navigation.syncBack();
    redirect();
    NativeNavigation.turnedBack();
    await settle();

    expect(routerState.fallbacks).toEqual(["/explore"]);
    expect(events.exits).toBe(0);
  });

  test("back on a stack a deep link started leaves the app", async () => {
    installShell();
    const navigation = await navigationOf({ path: "/:lang/admin/orders/1" });
    navigation.openDeepLink("minimal://en/orders/1");
    navigation.back();
    await settle();

    expect(events.exits).toBe(1);
    expect(routerState.fallbacks).toEqual([]);
  });

  test("a push tap opens the route it names, the one that launched the app on a fresh stack", async () => {
    const shell = installShell("ios", { withPush: true });
    const stop = (await navigationOf()).listen();
    await settle();

    shell.emit("push", "action", { actionId: "tap", message: { data: { url: "/en/orders/3" } } });
    shell.emit("push", "action", { actionId: "tap", message: { data: { url: "https://elsewhere.test/en/x" } } });
    shell.emit("push", "action", { actionId: "tap", message: { data: {} } });
    await settle();

    expect(routerState.entered).toEqual([{ href: "/en/orders/3", resetStack: true }]);
    expect(presentations).toEqual([{ banner: true, list: true, sound: true, badge: true }]);
    stop();
  });

  test("a push for the page on screen is not shown in front, however its url spells the page", async () => {
    installShell("android", { withPush: true });
    const navigation = await navigationOf();
    navigation.showPushesExcept("/en/admin/chatRoom/7");
    await settle();
    expect(presentations).toEqual([
      {
        banner: true,
        list: true,
        sound: true,
        badge: true,
        except: { key: "url", values: ["/en/admin/chatRoom/7", "/admin/chatRoom/7", "/chatRoom/7"] },
      },
    ]);
  });

  test("a shell built without push is asked nothing about it", async () => {
    installShell("android");
    const stop = (await navigationOf()).listen();
    await settle();
    expect(presentations).toEqual([]);
    stop();
  });

  test("a page outside a native shell listens to nothing", async () => {
    const stop = (await navigationOf()).listen();
    stop();
    expect(routerState.entered).toEqual([]);
  });
});
