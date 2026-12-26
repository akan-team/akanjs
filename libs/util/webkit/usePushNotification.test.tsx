import { afterEach, beforeAll, describe, expect, mock, test } from "bun:test";

// Type-only (erased) so the module under test is still first evaluated by the in-test dynamic import,
// after `mock.module` has replaced react / akanjs.
import { pushNavigateMessage } from "../common/pushNavigateMessage";
import type { PushNotificationGlobals } from "./usePushNotification";

const pushGlobals = globalThis as unknown as PushNotificationGlobals;

const originalWindow = globalThis.window;
const effectCleanups: Array<() => void> = [];

const shell = {
  native: false,
  desktop: null as "macos" | null,
  display: "granted" as "granted" | "denied" | "prompt",
  requested: 0,
  registered: 0,
  tokenListeners: [] as Array<
    (token: { token: string; provider: "apns" | "fcm"; platform: "ios" | "android" }) => void
  >,
};
const stored = new Map<string, string>();
const deepLinks: string[] = [];
const swMessageListeners: Array<(event: { data: unknown }) => void> = [];
let firebaseImports = 0;
const tabs: ((payload: { messageId: string; notification: object; data?: object }) => void)[] = [];

beforeAll(() => {
  mock.module("react", () => ({
    useEffect: (fn: () => (() => undefined) | undefined) => {
      const cleanup = fn();
      if (cleanup) effectCleanups.push(cleanup);
    },
  }));
  mock.module("akanjs/client", () => ({
    isNativeApp: () => shell.native,
    desktopPlatform: () => shell.desktop,
    router: {
      enterDeepLink: (href: string) => {
        deepLinks.push(href);
        return true;
      },
    },
    storage: {
      getItem: async (key: string) => stored.get(key) ?? null,
      setItem: async (key: string, value: string) => {
        stored.set(key, value);
      },
    },
  }));
  mock.module("akanjs/client/native/push", () => ({
    push: {
      isSupported: () => shell.native,
      checkPermission: async () => ({ display: shell.display }),
      requestPermission: async () => {
        shell.requested += 1;
        return { display: shell.display };
      },
      register: async () => {
        shell.registered += 1;
        return { token: "apns-token", provider: "apns", platform: "ios" };
      },
      listen: (_event: "token", listener: (typeof shell.tokenListeners)[number]) => {
        shell.tokenListeners.push(listener);
        return () => {
          shell.tokenListeners = shell.tokenListeners.filter((each) => each !== listener);
        };
      },
    },
  }));
  mock.module("@firebase/app", () => {
    firebaseImports += 1;
    return { getApps: () => [], initializeApp: () => ({}) };
  });
  mock.module("@firebase/messaging", () => ({
    getMessaging: () => ({}),
    getToken: async () => "",
    onMessage: (_messaging: unknown, listener: (typeof tabs)[number]) => void tabs.push(listener),
  }));
});

const installWindow = () => {
  const window = {
    location: { origin: "https://example.test" },
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  } as unknown as Window & typeof globalThis;
  Object.defineProperty(globalThis, "window", { value: window, configurable: true });
  Object.defineProperty(globalThis, "navigator", {
    value: {
      serviceWorker: {
        addEventListener: (eventName: string, listener: (event: { data: unknown }) => void) => {
          if (eventName === "message") swMessageListeners.push(listener);
        },
        getRegistration: async () => undefined,
      },
    },
    configurable: true,
  });
};

//? A fresh module per test: the hook keeps one native token subscription per page in module state.
let instance = 0;
const hookOf = async () => {
  const { usePushNotification } = (await import(
    `./usePushNotification?instance=${instance}`
  )) as typeof import("./usePushNotification");
  return usePushNotification();
};

afterEach(() => {
  instance += 1;
  Object.defineProperty(globalThis, "window", { value: originalWindow, configurable: true });
  Object.assign(shell, {
    native: false,
    desktop: null,
    display: "granted",
    requested: 0,
    registered: 0,
    tokenListeners: [],
  });
  stored.clear();
  deepLinks.length = 0;
  swMessageListeners.length = 0;
  firebaseImports = 0;
  tabs.length = 0;
  Reflect.deleteProperty(globalThis, "Notification");
  pushGlobals.__AKAN_PUSH_WEB_CLICK__ = undefined;
  pushGlobals.__AKAN_PUSH_FOREGROUND__ = undefined;
  pushGlobals.__AKAN_CLIENT_ENV__ = undefined;
  effectCleanups.splice(0).forEach((cleanup) => {
    cleanup();
  });
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const rotate = (token: string) => shell.tokenListeners[0]?.({ token, provider: "fcm", platform: "android" });

describe("usePushNotification", () => {
  test("registers a native shell with its provider and one installation id, and never loads firebase", async () => {
    installWindow();
    shell.native = true;
    const push = await hookOf();

    const first = await push.register();
    const again = await push.getToken();

    expect(first).toMatchObject({ token: "apns-token", provider: "apns", platform: "ios" });
    expect(first?.deviceId).toHaveLength(32);
    expect(again?.deviceId).toBe(first?.deviceId);
    expect(stored.get("akan:pushDeviceId")).toBe(first?.deviceId);
    expect([shell.requested, shell.registered]).toEqual([1, 2]);
    expect(firebaseImports).toBe(0);
  });

  test("hands back nothing when the person refuses, and asks for nothing just to read the token", async () => {
    installWindow();
    shell.native = true;
    shell.display = "denied";
    const push = await hookOf();

    expect(await push.register()).toBeUndefined();
    expect(shell.registered).toBe(0);
    expect(await push.getPermission()).toBe("denied");
    expect(shell.requested).toBe(1);
  });

  test("hands each rotated native token to the listeners subscribed now, over one native subscription", async () => {
    installWindow();
    shell.native = true;
    const push = await hookOf();
    const { deviceId } = (await push.getToken()) ?? {};
    const early: unknown[] = [];
    const received: unknown[] = [];
    const later: unknown[] = [];

    push.onTokenChange((pushToken) => early.push(pushToken))();
    const stop = push.onTokenChange((pushToken) => received.push(pushToken));
    await tick();
    rotate("fcm-1");
    await tick();
    stop();
    const stopLater = push.onTokenChange((pushToken) => later.push(pushToken));
    await tick();
    rotate("fcm-2");
    await tick();
    stopLater();

    expect(early).toEqual([]);
    expect(received).toEqual([{ token: "fcm-1", provider: "fcm", platform: "android", deviceId }]);
    expect(later).toEqual([{ token: "fcm-2", provider: "fcm", platform: "android", deviceId }]);
    expect(shell.tokenListeners).toHaveLength(1);
  });

  test("keeps the latest token rotated while no listener is mounted for the next listener", async () => {
    installWindow();
    shell.native = true;
    const push = await hookOf();
    const { deviceId } = (await push.getToken()) ?? {};
    const later: unknown[] = [];

    push.onTokenChange(() => undefined)();
    await tick();
    rotate("fcm-1");
    rotate("fcm-2");
    await tick();
    const stopLater = push.onTokenChange((pushToken) => later.push(pushToken));
    await tick();
    rotate("fcm-3");
    await tick();
    stopLater();

    expect(later).toEqual([
      { token: "fcm-2", provider: "fcm", platform: "android", deviceId },
      { token: "fcm-3", provider: "fcm", platform: "android", deviceId },
    ]);
    expect(shell.tokenListeners).toHaveLength(1);
  });

  test("hands a token to the listener that replaced its own before the device id resolved", async () => {
    installWindow();
    shell.native = true;
    const push = await hookOf();
    const { deviceId } = (await push.getToken()) ?? {};
    const remounted: unknown[] = [];
    const rerun: unknown[] = [];

    push.onTokenChange(() => undefined)();
    await tick();
    rotate("fcm-held");
    push.onTokenChange(() => undefined)();
    const stopRemounted = push.onTokenChange((pushToken) => remounted.push(pushToken));
    await tick();
    stopRemounted();
    const stopFirstRun = push.onTokenChange(() => undefined);
    await tick();
    rotate("fcm-live");
    stopFirstRun();
    const stopRerun = push.onTokenChange((pushToken) => rerun.push(pushToken));
    await tick();
    stopRerun();

    expect(remounted).toEqual([{ token: "fcm-held", provider: "fcm", platform: "android", deviceId }]);
    expect(rerun).toEqual([{ token: "fcm-live", provider: "fcm", platform: "android", deviceId }]);
  });

  test("holds the newest token whose listeners all left before the device id resolved", async () => {
    installWindow();
    shell.native = true;
    const push = await hookOf();
    const { deviceId } = (await push.getToken()) ?? {};
    const later: unknown[] = [];

    const stop = push.onTokenChange(() => undefined);
    await tick();
    rotate("fcm-1");
    rotate("fcm-2");
    stop();
    await tick();
    rotate("fcm-3");
    const stopAgain = push.onTokenChange(() => undefined);
    rotate("fcm-4");
    stopAgain();
    await tick();
    const stopLater = push.onTokenChange((pushToken) => later.push(pushToken));
    await tick();
    stopLater();

    expect(later).toEqual([{ token: "fcm-4", provider: "fcm", platform: "android", deviceId }]);
  });

  test("leaves a native shell's taps to the framework and watches no service worker", async () => {
    installWindow();
    shell.native = true;
    const push = await hookOf();

    expect(await push.initClickBridge()).toBe(true);
    expect(swMessageListeners).toHaveLength(0);
  });

  test("routes a worker's notification-click handover through the client router", async () => {
    installWindow();
    const push = await hookOf();

    expect(await push.initClickBridge()).toBe(true);
    expect(swMessageListeners).toHaveLength(1);

    swMessageListeners[0]?.({ data: { type: pushNavigateMessage, url: "/notified" } });
    swMessageListeners[0]?.({ data: { type: "unrelated", url: "/ignored" } });
    swMessageListeners[0]?.({ data: { type: pushNavigateMessage } });
    swMessageListeners[0]?.({ data: { type: pushNavigateMessage, url: "https://elsewhere.test/x" } });
    expect(deepLinks).toEqual(["/notified"]);
  });

  test("offers no web push without the firebase config", async () => {
    installWindow();
    const push = await hookOf();

    expect(await push.isSupported()).toBe(false);
    expect(await push.getToken()).toBeUndefined();
    expect(push.onTokenChange(() => undefined)()).toBeUndefined();
  });

  test("offers no web push in the desktop shell and asks the system nothing", async () => {
    installWindow();
    shell.desktop = "macos";
    let asked = 0;
    const requestPermission = async () => {
      asked += 1;
      return "granted";
    };
    Object.assign(globalThis.window, { Notification: { permission: "granted", requestPermission } });
    pushGlobals.__AKAN_CLIENT_ENV__ = { firebase: { apiKey: "key" } };
    const push = await hookOf();

    expect(await push.isSupported()).toBe(false);
    expect(await push.getPermission()).toBe("denied");
    expect(await push.requestPermission()).toBe("denied");
    expect(await push.register()).toBeUndefined();
    expect(asked).toBe(0);
  });

  describe("enable", () => {
    const fullConfig = { apiKey: "key", projectId: "p", messagingSenderId: "s", appId: "a" };
    const browser = (permission: string, answer: string, userAgent = "Mozilla/5.0 (X11; Linux x86_64)") => {
      installWindow();
      const prompts: string[] = [];
      Object.assign(globalThis.window, {
        PushManager: {},
        Notification: {
          permission,
          requestPermission: async () => {
            prompts.push(answer);
            return answer;
          },
        },
      });
      Object.assign(globalThis.navigator, { userAgent, platform: "Linux", maxTouchPoints: 0 });
      pushGlobals.__AKAN_CLIENT_ENV__ = { firebase: fullConfig };
      return prompts;
    };

    test("names an iPhone tab without Notification as needing the Home Screen, and prompts nothing", async () => {
      installWindow();
      Object.assign(globalThis.navigator, {
        userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)",
        platform: "iPhone",
      });
      pushGlobals.__AKAN_CLIENT_ENV__ = { firebase: fullConfig };
      const push = await hookOf();

      expect(await push.enable()).toEqual({ failure: "needsHomeScreen" });
      expect(await push.isSupported()).toBe(false);
    });

    test("tells a build without the firebase config apart from an unsupported browser", async () => {
      const prompts = browser("default", "granted");
      pushGlobals.__AKAN_CLIENT_ENV__ = undefined;
      const push = await hookOf();

      expect(await push.enable()).toEqual({ failure: "notConfigured" });
      expect(prompts).toHaveLength(0);
    });

    test("reports a permission already denied without prompting", async () => {
      const prompts = browser("denied", "granted");
      const push = await hookOf();

      expect(await push.enable()).toEqual({ failure: "denied" });
      expect(prompts).toHaveLength(0);
    });

    test("reports a closed prompt as dismissed and a refused one as denied", async () => {
      browser("default", "default");
      expect(await (await hookOf()).enable()).toEqual({ failure: "dismissed" });
      browser("default", "denied");
      expect(await (await hookOf()).enable()).toEqual({ failure: "denied" });
    });

    test("reports a granted prompt whose token cannot be fetched as failed instead of doing nothing", async () => {
      const prompts = browser("default", "granted");
      const push = await hookOf();

      expect(await push.enable()).toEqual({ failure: "failed" });
      expect(prompts).toEqual(["granted"]);
    });
  });

  test("draws one push once however many tabs are open, with a tag or without", async () => {
    const tray = new Map<string, string>();
    const showNotification = async (title: string, { tag }: { tag?: string }) =>
      void tray.set(tag ?? `untagged ${tray.size}`, title);
    for (let tab = 0; tab < 3; tab += 1) {
      installWindow();
      pushGlobals.__AKAN_PUSH_FOREGROUND__ = undefined;
      pushGlobals.__AKAN_CLIENT_ENV__ = { firebase: { apiKey: "key" } };
      Object.assign(globalThis.window, { Notification: { permission: "granted" } });
      Object.defineProperty(globalThis, "Notification", { value: { permission: "granted" }, configurable: true });
      Object.assign(globalThis.navigator.serviceWorker, { getRegistration: async () => ({ showNotification }) });
      const { initPushNotificationClickBridge } = await import("./usePushNotification");
      expect(await initPushNotificationClickBridge()).toBe(true);
    }
    expect(tabs).toHaveLength(3);
    for (const tab of tabs) tab({ messageId: "m1", notification: { title: "sign in, please" } });
    expect([...tray.values()]).toEqual(["sign in, please"]);
    for (const tab of tabs) tab({ messageId: "m2", notification: { title: "a line" }, data: { tag: "channel:a" } });
    expect([...tray]).toEqual([
      ["m1", "sign in, please"],
      ["channel:a", "a line"],
    ]);
  });
});
