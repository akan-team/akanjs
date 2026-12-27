import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import type { PushRegisterOptions } from "akanjs/client/native/push";
import { mount } from "akanjs/test/ui";
import { pushNavigateMessage } from "../common/pushNavigateMessage";
import type { PushNotificationGlobals, usePushNotification } from "./usePushNotification";

const page = globalThis as unknown as PushNotificationGlobals & { __AKAN_NATIVE__?: { platform: "ios" | "macos" } };

const shell = {
  display: "granted" as "granted" | "denied" | "prompt",
  requested: 0,
  registered: 0,
  buttons: [] as unknown[],
  answers: [] as unknown[],
  draws: undefined as string[] | undefined,
  withDesktopPush: false,
  connected: [] as unknown[],
  tokenListeners: [] as Array<
    (token: { token: string; provider: "apns" | "fcm" | "akan"; platform: "ios" | "android" | "macos" }) => void
  >,
  revokedListeners: [] as Array<() => void>,
};
interface Registration {
  active: object | null;
  installing: { state: string; addEventListener: (name: string, listener: () => void) => void } | null;
}
const swMessageListeners: Array<(event: { data: unknown }) => void> = [];
let firebaseImports = 0;
const tabs: ((payload: { messageId: string; notification: object; data?: object }) => void)[] = [];

mock.module("akanjs/client/native/push", () => ({
  pushDrawnSets: (buttons: object) => Object.keys(buttons).map((name) => ({ name, buttons: [] })),
  push: {
    isSupported: (method: string) =>
      page.__AKAN_NATIVE__?.platform === "ios" ? method !== "connect" : shell.withDesktopPush,
    checkPermission: async () => ({ display: shell.display }),
    requestPermission: async () => {
      shell.requested += 1;
      return { display: shell.display };
    },
    register: async (args?: { buttons?: unknown; answers?: unknown }) => {
      shell.registered += 1;
      shell.answers.push(args?.answers);
      shell.buttons.push(args?.buttons);
      return page.__AKAN_NATIVE__?.platform === "macos"
        ? { token: "hash", provider: "akan", platform: "macos" }
        : { token: "apns-token", provider: "apns", platform: "ios", draws: shell.draws };
    },
    unregister: async () => {
      shell.registered = 0;
    },
    connect: async (args: unknown) => void shell.connected.push(args),
    listen: (event: "token" | "revoked", listener: (typeof shell.tokenListeners)[number]) => {
      if (event === "revoked") {
        shell.revokedListeners.push(listener as () => void);
        return () => {
          shell.revokedListeners.length = 0;
        };
      }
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
  //? As a browser does: it subscribes nothing while no worker is at work.
  getToken: async (_messaging: unknown, { serviceWorkerRegistration }: { serviceWorkerRegistration: Registration }) => {
    if (!serviceWorkerRegistration.active) throw new Error("Subscription failed - no active Service Worker");
    return "web-token";
  },
  onMessage: (_messaging: unknown, listener: (typeof tabs)[number]) => void tabs.push(listener),
}));

const define = (target: object, values: object) => {
  for (const [key, value] of Object.entries(values)) Object.defineProperty(target, key, { value, configurable: true });
};

define(navigator, {
  serviceWorker: {
    addEventListener: (eventName: string, listener: (event: { data: unknown }) => void) => {
      if (eventName === "message") swMessageListeners.push(listener);
    },
    getRegistration: async () => undefined,
  },
});

//? A fresh module per test: the hook keeps one native token subscription per page in module state.
let instance = 0;
const hookOf = async (options?: PushRegisterOptions) => {
  const module = (await import(`./usePushNotification?instance=${instance}`)) as typeof import("./usePushNotification");
  const drawn: { push?: ReturnType<typeof usePushNotification> } = {};
  const Probe = () => {
    drawn.push = module.usePushNotification(options);
    return null;
  };
  await mount(<Probe />);
  if (!drawn.push) throw new Error("the hook was not drawn");
  return drawn.push;
};

afterEach(() => {
  instance += 1;
  Object.assign(shell, {
    display: "granted",
    requested: 0,
    registered: 0,
    buttons: [],
    answers: [],
    draws: undefined,
    withDesktopPush: false,
    connected: [],
    tokenListeners: [],
    revokedListeners: [],
  });
  swMessageListeners.length = 0;
  firebaseImports = 0;
  tabs.length = 0;
  page.__AKAN_NATIVE__ = undefined;
  page.__AKAN_PUSH_WEB_CLICK__ = undefined;
  page.__AKAN_PUSH_FOREGROUND__ = undefined;
  page.__AKAN_CLIENT_ENV__ = undefined;
  for (const key of ["Notification", "PushManager"]) Reflect.deleteProperty(window, key);
  for (const key of ["userAgent", "platform", "maxTouchPoints"]) Reflect.deleteProperty(navigator, key);
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const rotate = (token: string) => shell.tokenListeners[0]?.({ token, provider: "fcm", platform: "android" });

describe("usePushNotification", () => {
  test("registers a native shell with its provider and one installation id, and never loads firebase", async () => {
    page.__AKAN_NATIVE__ = { platform: "ios" };
    const push = await hookOf();

    const first = await push.register();
    const again = await push.getToken();

    expect(first).toMatchObject({ token: "apns-token", provider: "apns", platform: "ios" });
    expect(first?.deviceId).toHaveLength(32);
    expect(again?.deviceId).toBe(first?.deviceId);
    expect(first?.deviceId).toBe(localStorage.getItem("akan:pushDeviceId") ?? "");
    expect([shell.requested, shell.registered]).toEqual([1, 2]);
    expect(firebaseImports).toBe(0);
  });

  test("registers with the buttons its page named, and hands on what the shell says it draws", async () => {
    page.__AKAN_NATIVE__ = { platform: "ios" };
    const buttons = { chat: [{ id: "reply", title: "Reply", input: true }] } as const;
    shell.draws = ["buttons:chat"];
    const answers = { url: "https://app.example/api/notification/answerPush", notSent: "Not sent" };
    expect((await (await hookOf({ buttons, answers })).getToken())?.draws).toEqual(["buttons:chat"]);
    expect((await (await hookOf()).register())?.draws).toEqual(["buttons:chat"]);
    expect(shell.buttons).toEqual([buttons, buttons]);
    expect(shell.answers).toEqual([answers, answers]);
  });

  test("an app from before the buttons takes them and names none, so its token says nothing of them", async () => {
    page.__AKAN_NATIVE__ = { platform: "ios" };
    const push = await hookOf({ buttons: { chat: [{ id: "reply", title: "Reply" }] } });
    expect(await push.getToken()).toMatchObject({ token: "apns-token", draws: undefined });
  });

  test("hands back nothing when the person refuses, and asks for nothing just to read the token", async () => {
    page.__AKAN_NATIVE__ = { platform: "ios" };
    shell.display = "denied";
    const push = await hookOf();

    expect(await push.register()).toBeUndefined();
    expect(shell.registered).toBe(0);
    expect(await push.getPermission()).toBe("denied");
    expect(shell.requested).toBe(1);
  });

  test("hands each rotated native token to the listeners subscribed now, over one native subscription", async () => {
    page.__AKAN_NATIVE__ = { platform: "ios" };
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
    page.__AKAN_NATIVE__ = { platform: "ios" };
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
    page.__AKAN_NATIVE__ = { platform: "ios" };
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
    page.__AKAN_NATIVE__ = { platform: "ios" };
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
    page.__AKAN_NATIVE__ = { platform: "ios" };
    const push = await hookOf();

    expect(await push.initClickBridge()).toBe(true);
    expect(swMessageListeners).toHaveLength(0);
  });

  test("routes a worker's notification-click handover through the client router", async () => {
    const push = await hookOf();

    expect(await push.initClickBridge()).toBe(true);
    expect(swMessageListeners).toHaveLength(1);

    const depth = window.history.length;
    swMessageListeners[0]?.({ data: { type: pushNavigateMessage, url: "/notified" } });
    swMessageListeners[0]?.({ data: { type: "unrelated", url: "/ignored" } });
    swMessageListeners[0]?.({ data: { type: pushNavigateMessage } });
    swMessageListeners[0]?.({ data: { type: pushNavigateMessage, url: "https://elsewhere.test/x" } });
    expect(window.location.pathname).toBe("/en/notified");
    expect(window.history.length - depth).toBe(1);
  });

  test("offers no web push without the firebase config", async () => {
    const push = await hookOf();

    expect(await push.isSupported()).toBe(false);
    expect(await push.getToken()).toBeUndefined();
    expect(push.onTokenChange(() => undefined)()).toBeUndefined();
  });

  test("offers no web push in the desktop shell and asks the system nothing", async () => {
    page.__AKAN_NATIVE__ = { platform: "macos" };
    let asked = 0;
    const requestPermission = async () => {
      asked += 1;
      return "granted";
    };
    define(window, { Notification: { permission: "granted", requestPermission } });
    page.__AKAN_CLIENT_ENV__ = { firebase: { apiKey: "key" } };
    const push = await hookOf();

    expect(await push.isSupported()).toBe(false);
    expect(await push.getPermission()).toBe("denied");
    expect(await push.requestPermission()).toBe("denied");
    expect(await push.register()).toBeUndefined();
    expect(asked).toBe(0);
  });

  test("a desktop app with the push plugin registers, connects and hears of a token that is gone", async () => {
    page.__AKAN_NATIVE__ = { platform: "macos" };
    shell.withDesktopPush = true;
    const push = await hookOf();
    const { DesktopPush } = await import("./desktopPush");
    let revoked = 0;
    const leave = DesktopPush.onRevoked(() => {
      revoked += 1;
    });

    expect(await push.getBlock()).toBeNull();
    const { pushToken } = await push.enable();
    expect(pushToken).toMatchObject({ token: "hash", provider: "akan", platform: "macos" });
    await DesktopPush.connect("user-1");
    expect(shell.connected).toEqual([{ url: expect.stringMatching(/^wss?:.+\/api\/ws$/), userId: "user-1" }]);
    for (const listener of shell.revokedListeners) listener();
    expect(revoked).toBe(1);
    leave();
    expect(shell.revokedListeners).toEqual([]);
    await DesktopPush.forget();
    expect(shell.registered).toBe(0);
  });

  test("a phone, a browser and a desktop shell without push are asked nothing of it", async () => {
    const { DesktopPush } = await import("./desktopPush");
    for (const platform of ["ios", "macos"] as const) {
      page.__AKAN_NATIVE__ = { platform };
      shell.registered = 1;
      await DesktopPush.connect("user-1");
      await DesktopPush.forget();
      expect(shell).toMatchObject({ connected: [], registered: 1 });
    }
  });

  describe("enable", () => {
    const fullConfig = { apiKey: "key", projectId: "p", messagingSenderId: "s", appId: "a" };
    const browser = (permission: string, answer: string, userAgent = "Mozilla/5.0 (X11; Linux x86_64)") => {
      const prompts: string[] = [];
      define(window, {
        PushManager: {},
        Notification: {
          permission,
          requestPermission: async () => {
            prompts.push(answer);
            return answer;
          },
        },
      });
      define(navigator, { userAgent, platform: "Linux", maxTouchPoints: 0 });
      page.__AKAN_CLIENT_ENV__ = { firebase: fullConfig };
      return prompts;
    };

    test("names an iPhone tab without Notification as needing the Home Screen, and prompts nothing", async () => {
      define(navigator, {
        userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)",
        platform: "iPhone",
      });
      page.__AKAN_CLIENT_ENV__ = { firebase: fullConfig };
      const push = await hookOf();

      expect(await push.enable()).toEqual({ failure: "needsHomeScreen" });
      expect(await push.isSupported()).toBe(false);
    });

    test("tells a build without the firebase config apart from an unsupported browser", async () => {
      const prompts = browser("default", "granted");
      page.__AKAN_CLIENT_ENV__ = undefined;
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

    test("a browser's first visit waits for the worker it brings, and one whose worker never starts fails", async () => {
      const registrationThat = (ends: "activated" | "redundant") => {
        const registration: Registration = { active: null, installing: null };
        const addEventListener = (_name: string, listener: () => void) =>
          setTimeout(() => {
            worker.state = ends;
            if (ends === "activated") registration.active = {};
            registration.installing = null;
            listener();
          }, 5);
        const worker = { state: "installing", addEventListener };
        registration.installing = worker;
        return registration;
      };
      const workers = navigator.serviceWorker as unknown as { register?: () => Promise<Registration> };
      browser("default", "granted");
      workers.register = async () => registrationThat("activated");
      expect(await (await hookOf()).enable()).toMatchObject({ pushToken: { token: "web-token", platform: "web" } });
      workers.register = async () => registrationThat("redundant");
      expect(await (await hookOf()).enable()).toEqual({ failure: "failed" });
      delete workers.register;
    });
  });

  test("draws one push once however many tabs are open, with a tag or without", async () => {
    const tray = new Map<string, string>();
    const showNotification = async (title: string, { tag }: { tag?: string }) =>
      void tray.set(tag ?? `untagged ${tray.size}`, title);
    define(window, { Notification: { permission: "granted" } });
    page.__AKAN_CLIENT_ENV__ = { firebase: { apiKey: "key" } };
    const workers = navigator.serviceWorker as unknown as { getRegistration: () => Promise<object | undefined> };
    const registered = spyOn(workers, "getRegistration").mockResolvedValue({ showNotification });
    for (let tab = 0; tab < 3; tab += 1) {
      instance += 1;
      page.__AKAN_PUSH_FOREGROUND__ = undefined;
      await hookOf();
      await tick();
    }
    registered.mockRestore();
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
