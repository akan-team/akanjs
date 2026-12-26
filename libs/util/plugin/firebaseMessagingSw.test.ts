import { describe, expect, test } from "bun:test";
import { appBadgeCache } from "../common/appBadgeCache";
import { pushButtonsPlace } from "../common/pushButtonsPlace";
import { pushColdOpenParam } from "../common/pushColdOpenParam";
import { pushNavigateMessage } from "../common/pushNavigateMessage";
import {
  createFirebaseMessagingServiceWorker,
  generatedServiceWorkerBanner,
  normalizeFirebaseClientConfig,
} from "./firebaseMessagingSw";

interface PushEvent {
  data: { json: () => unknown } | null;
  waitUntil: (promise: Promise<unknown>) => void;
}

interface MessageEvent {
  data: unknown;
  ports: { postMessage: (answer: unknown) => void }[];
  waitUntil: (promise: Promise<unknown>) => void;
}

interface ClickEvent {
  action: string;
  notification: { data: unknown; close: () => void; title?: string; actions?: unknown };
  stopImmediatePropagation: () => void;
  waitUntil: (promise: Promise<unknown>) => void;
}

//? Runs the worker body against a fake `self` and a stand-in for firebase-messaging-compat whose `messaging()` registers
//? a click listener that swallows FCM notifications, like `onNotificationClick` in @firebase/messaging's sw build.
const runWorker = (
  body: string,
  openUrls: string[] = [],
  {
    visible = false,
    badgeState = null,
    maxActions = 2,
    serverSays = [200],
  }: { visible?: boolean; badgeState?: unknown; maxActions?: number; serverSays?: number[] } = {},
) => {
  const clickListeners: ((event: ClickEvent) => void)[] = [];
  const pushListeners: ((event: PushEvent) => void)[] = [];
  const messageListeners: ((event: MessageEvent) => void)[] = [];
  let drawInBackground: (payload: unknown) => Promise<void> = async () => undefined;
  const shown: [string, unknown][] = [];
  const badges: number[] = [];
  const stored = new Map<string, string>(badgeState ? [[appBadgeCache.path, JSON.stringify(badgeState)]] : []);
  const opened: string[] = [];
  const posted: unknown[] = [];
  const windows = openUrls.map((url) => ({
    url,
    visibilityState: visible ? "visible" : "hidden",
    focus: async () => undefined,
    postMessage: (message: unknown) => {
      posted.push(message);
    },
  }));
  const self = {
    location: { origin: "https://app.example" },
    Notification: maxActions ? { maxActions } : {},
    addEventListener: (type: string, listener: (event: ClickEvent & PushEvent & MessageEvent) => void) => {
      if (type === "message") messageListeners.push(listener as (event: MessageEvent) => void);
      if (type === "notificationclick") clickListeners.push(listener as (event: ClickEvent) => void);
      if (type === "push") pushListeners.push(listener as (event: PushEvent) => void);
    },
    clients: {
      matchAll: async () => windows,
      openWindow: async (href: string) => {
        opened.push(href);
      },
      claim: async () => undefined,
    },
    registration: {
      showNotification: async (title: string, options: unknown) => {
        shown.push([title, options]);
      },
    },
    skipWaiting: () => undefined,
  };
  const firebase = {
    initializeApp: () => undefined,
    messaging: () => {
      self.addEventListener("notificationclick", (event) => {
        if (!(event.notification.data as { FCM_MSG?: unknown } | null)?.FCM_MSG) return;
        event.stopImmediatePropagation();
        event.notification.close();
      });
      return {
        onBackgroundMessage: (listener: typeof drawInBackground) => {
          drawInBackground = listener;
        },
      };
    },
  };
  const navigator = {
    setAppBadge: async (count: number) => {
      badges.push(count);
    },
  };
  const caches = {
    open: async () => ({
      match: async (path: string) => {
        const text = stored.get(path);
        return text === undefined ? undefined : new Response(text);
      },
      put: async (path: string, response: Response) => {
        stored.set(path, await response.text());
      },
    }),
  };
  const told: { url: string; body: unknown; credentials: unknown }[] = [];
  const fetch = async (url: string, { body, credentials }: { body: string; credentials: unknown }) => {
    told.push({ url, body: JSON.parse(body), credentials });
    const status = serverSays[told.length - 1] ?? 0;
    if (!status) throw new TypeError("Failed to fetch");
    return new Response(null, { status });
  };
  new Function("self", "importScripts", "firebase", "navigator", "caches", "fetch", "setTimeout", body)(
    self,
    () => undefined,
    firebase,
    navigator,
    caches,
    fetch,
    (run: () => void) => run(),
  );
  const push = async (payload: unknown) => {
    const pending: Promise<unknown>[] = [];
    for (const listener of pushListeners)
      listener({ data: { json: () => payload }, waitUntil: (promise) => pending.push(promise) });
    await Promise.all(pending);
  };
  const click = async (data: unknown, action = "", { title, actions }: { title?: string; actions?: unknown } = {}) => {
    const pending: Promise<unknown>[] = [];
    let isStopped = false;
    const event: ClickEvent = {
      action,
      notification: { data, title, actions, close: () => undefined },
      stopImmediatePropagation: () => {
        isStopped = true;
      },
      waitUntil: (promise) => {
        pending.push(promise);
      },
    };
    for (const listener of clickListeners) {
      listener(event);
      if (isStopped) break;
    }
    await Promise.all(pending);
  };
  const ask = async (data: unknown) => {
    const pending: Promise<unknown>[] = [];
    const answers: unknown[] = [];
    const ports = [{ postMessage: (answer: unknown) => void answers.push(answer) }];
    for (const listener of messageListeners) listener({ data, ports, waitUntil: (promise) => pending.push(promise) });
    await Promise.all(pending);
    return answers;
  };
  const draw = async (payload: unknown) => {
    await drawInBackground(payload);
    return shown.splice(0);
  };
  const drawn = () => shown.splice(0);
  return { click, push, ask, draw, drawn, opened, posted, badges, told };
};

const configOf = () =>
  normalizeFirebaseClientConfig({
    apiKey: "public-api-key",
    projectId: "public-project",
    messagingSenderId: "1234567890",
    appId: "public-app-id",
  });

describe("normalizeFirebaseClientConfig", () => {
  test("whitelists client fields and drops secrets / vapidKey", () => {
    const normalized = normalizeFirebaseClientConfig({
      apiKey: "public-api-key",
      authDomain: "example.firebaseapp.com",
      projectId: "public-project",
      storageBucket: "public-project.appspot.com",
      messagingSenderId: "1234567890",
      appId: "public-app-id",
      vapidKey: "public-vapid-key",
      private_key: "SERVER_PRIVATE_KEY_MUST_NOT_LEAK",
    });
    expect(normalized).toEqual({
      apiKey: "public-api-key",
      authDomain: "example.firebaseapp.com",
      projectId: "public-project",
      storageBucket: "public-project.appspot.com",
      messagingSenderId: "1234567890",
      appId: "public-app-id",
    });
    expect(normalized).not.toHaveProperty("vapidKey");
    expect(normalized).not.toHaveProperty("private_key");
  });

  test("returns null when required fields are missing or input is not an object", () => {
    expect(normalizeFirebaseClientConfig(undefined)).toBe(null);
    expect(normalizeFirebaseClientConfig(null)).toBe(null);
    expect(normalizeFirebaseClientConfig("nope")).toBe(null);
    expect(normalizeFirebaseClientConfig({ apiKey: "only-key" })).toBe(null);
  });
});

describe("createFirebaseMessagingServiceWorker", () => {
  test("inlines client config and imports firebase compat SDK, without leaking secrets", () => {
    const config = normalizeFirebaseClientConfig({
      apiKey: "public-api-key",
      projectId: "public-project",
      messagingSenderId: "1234567890",
      appId: "public-app-id",
      private_key: "SERVER_PRIVATE_KEY_MUST_NOT_LEAK",
    });
    const body = createFirebaseMessagingServiceWorker(config);
    expect(body).toContain("public-api-key");
    expect(body).toContain("public-project");
    expect(body).toContain("firebase-messaging-compat.js");
    expect(body).toContain("onBackgroundMessage");
    expect(body).toContain("notificationclick");
    expect(body).not.toContain("SERVER_PRIVATE_KEY_MUST_NOT_LEAK");
    expect(body).not.toContain("private_key");
  });

  test("produces a no-op worker (config null) that still registers notificationclick", () => {
    const body = createFirebaseMessagingServiceWorker(null);
    // config is null → the importScripts/onBackgroundMessage block is gated by `if (firebaseConfig)` at runtime,
    // but notificationclick is always registered.
    expect(body).toContain("const firebaseConfig = null");
    expect(body).toContain("notificationclick");
    expect(body).toContain("if (firebaseConfig)");
  });

  test("emits syntactically valid JavaScript", () => {
    // The worker is a template literal, so an unescaped `${}` inside it is a generator bug that only ever
    // surfaces as a service worker the browser silently refuses to install.
    expect(() => new Function(createFirebaseMessagingServiceWorker(configOf()))).not.toThrow();
  });

  test("opens with the banner the sync step matches on to decide whether to regenerate", () => {
    expect(createFirebaseMessagingServiceWorker(configOf()).startsWith(generatedServiceWorkerBanner)).toBe(true);
  });

  test("activates immediately instead of waiting for the visit after next", () => {
    const body = createFirebaseMessagingServiceWorker(configOf());
    expect(body).toContain("self.skipWaiting()");
    expect(body).toContain("self.clients.claim()");
  });

  test("leaves a payload carrying a notification block to the SDK, so one push is one notification", () => {
    const body = createFirebaseMessagingServiceWorker(configOf());
    expect(body).toContain("if (payload?.notification) return;");
    const handler = body.slice(body.indexOf("onBackgroundMessage"));
    expect(handler.indexOf("if (payload?.notification) return;")).toBeLessThan(handler.indexOf("showNotification"));
  });

  test("reuses an open tab on click and hands the route over, rather than opening a second one", () => {
    const body = createFirebaseMessagingServiceWorker(configOf());
    expect(body).toContain("self.clients.matchAll(");
    expect(body).toContain("existing.focus()");
    expect(body).toContain(`type: "${pushNavigateMessage}"`);
    expect(body).toContain("self.clients.openWindow(target.href)");
  });

  test("opens the deep link of a notification the SDK drew, although the SDK listener swallows FCM clicks", async () => {
    const worker = runWorker(createFirebaseMessagingServiceWorker(configOf()));
    await worker.click({ FCM_MSG: { notification: { title: "New reply" }, data: { url: "/en/chat/1" } } });
    expect(worker.opened).toEqual([`https://app.example/en/chat/1?${pushColdOpenParam}=1`]);
  });

  test("opens the deep link of a data-only notification the worker drew itself", async () => {
    const worker = runWorker(createFirebaseMessagingServiceWorker(configOf()));
    await worker.click({ url: "/en/chat/2?focus=1", FCM_MSG: { data: { url: "/en/chat/2?focus=1" } } });
    expect(worker.opened).toEqual([`https://app.example/en/chat/2?focus=1&${pushColdOpenParam}=1`]);
  });

  test("hands an open window the route as it is, with no cold-open mark", async () => {
    const worker = runWorker(createFirebaseMessagingServiceWorker(configOf()), ["https://app.example/en/home"]);
    await worker.click({ url: "/en/chat/3", FCM_MSG: { data: { url: "/en/chat/3" } } });
    expect(worker.opened).toEqual([]);
    expect(worker.posted).toEqual([{ type: pushNavigateMessage, url: "/en/chat/3" }]);
  });

  test("leaves a click without a deep link to the SDK", async () => {
    const worker = runWorker(createFirebaseMessagingServiceWorker(configOf()));
    await worker.click({ FCM_MSG: { notification: { title: "Console message" } } });
    expect(worker.opened).toEqual([]);
  });

  test("draws the buttons the page left, and tells the page which", async () => {
    const worker = runWorker(createFirebaseMessagingServiceWorker(configOf()));
    const buttons = [
      { id: "reply", title: "답장", input: true },
      { id: "mute", title: "알림 끄기" },
    ];
    const payload = { data: { title: "Mina", body: "Look", url: "/chat/1", buttons: "chat" } };
    expect(await worker.draw(payload)).toEqual([["Mina", expect.objectContaining({ body: "Look", actions: [] })]]);

    const sets = [{ name: "chat", buttons }];
    expect(await worker.ask({ type: pushButtonsPlace.message, sets })).toEqual([["buttons:chat"]]);
    const actions = [
      { action: "reply", title: "답장" },
      { action: "mute", title: "알림 끄기" },
    ];
    expect(await worker.draw(payload)).toEqual([["Mina", expect.objectContaining({ body: "Look", actions })]]);
    const plain = { data: { title: "Mina", body: "Look" } };
    expect((await worker.draw(plain))[0]?.[1]).not.toHaveProperty("actions");
  });

  describe("a button of a push that brought a ticket", () => {
    const buttons = [
      { id: "mute", title: "알림 끄기" },
      { id: "reply", title: "답장", input: true },
      { id: "see", title: "보기", opens: true },
    ];
    const answers = { url: "https://app.example/api/notification/answerPush", notSent: "보내지 못함" };
    const data = (more = {}) => {
      const pushed = { title: "Mina", url: "/chat/1", buttons: "chat", "akan.ticket": "signed", ...more };
      return { url: "/chat/1", FCM_MSG: { data: pushed } };
    };
    const look = { title: "Mina", actions: [{ action: "mute", title: "알림 끄기" }] };
    const answering = async (serverSays: number[], held: { answers?: typeof answers } = { answers }) => {
      const worker = runWorker(createFirebaseMessagingServiceWorker(configOf()), [], { serverSays });
      const drawn = await worker.ask({
        type: pushButtonsPlace.message,
        sets: [{ name: "chat", buttons }],
        ...held,
      });
      return { ...worker, drawn: worker.drawn, says: drawn };
    };
    const opened = [`https://app.example/chat/1?${pushColdOpenParam}=1`];
    const post = {
      url: answers.url,
      body: { ticket: "signed", button: "mute" },
      credentials: "omit",
    };

    test("is told to the server without a window, and the page hears that this browser does so", async () => {
      const worker = await answering([200]);
      expect(worker.says).toEqual([["answers", "buttons:chat"]]);
      await worker.click(data(), "mute", look);
      expect({ told: worker.told, opened: worker.opened, drawn: worker.drawn() }).toEqual({
        told: [post],
        opened: [],
        drawn: [],
      });
    });

    test("is tried again while the server may still take it", async () => {
      const worker = await answering([0, 425, 200]);
      await worker.click(data(), "mute", look);
      expect(worker.told).toEqual([post, post, post]);
      expect(worker.drawn()).toEqual([]);
    });

    test("comes back to the tray when the server refuses it or is never reached", async () => {
      for (const [serverSays, tries] of [
        [[403], 1],
        [[409], 1],
        [[], 3],
        [[503, 503, 503], 3],
      ] as const) {
        const worker = await answering([...serverSays]);
        await worker.click(data(), "mute", look);
        expect(worker.told).toHaveLength(tries);
        expect(worker.opened).toEqual([]);
        const back = { body: "보내지 못함: 알림 끄기", data: data(), actions: look.actions, icon: undefined };
        expect(worker.drawn()).toEqual([["Mina", back]]);
      }
    });

    test("opens the app when it says so, asks for a text, is not known, or brought no ticket", async () => {
      for (const [action, more] of [
        ["reply", {}],
        ["see", {}],
        ["gone", {}],
        ["", {}],
        ["mute", { "akan.ticket": undefined }],
      ] as const) {
        const worker = await answering([200]);
        await worker.click(data(more), action, look);
        expect({ action, told: worker.told, opened: worker.opened }).toEqual({ action, told: [], opened });
      }
      const without = await answering([200], {});
      expect(without.says).toEqual([["buttons:chat"]]);
      await without.click(data(), "mute", look);
      expect({ told: without.told, opened: without.opened }).toEqual({ told: [], opened });
    });
  });

  test("says it draws none in Safari, and answers no other message", async () => {
    const worker = runWorker(createFirebaseMessagingServiceWorker(configOf()), [], { maxActions: 0 });
    const sets = [{ name: "chat", buttons: [] }];
    expect(await worker.ask({ type: pushButtonsPlace.message, sets })).toEqual([[]]);
    expect(await worker.ask({ type: "another" })).toEqual([]);
  });

  test("sets the count a push names", async () => {
    const worker = runWorker(createFirebaseMessagingServiceWorker(configOf()));
    await worker.push({ data: { badgeCount: "7" } });
    expect(worker.badges).toEqual([7]);
  });

  test("counts unread pushes per url on the icon for an app that clears them", async () => {
    const worker = runWorker(createFirebaseMessagingServiceWorker(configOf()), ["https://app.example/ko/office/home"], {
      visible: true,
      badgeState: { enabled: true, unread: { "/org/o1/chat/c2": 2 } },
    });
    await worker.push({ data: { title: "#chit-chat", url: "/org/o1/chat/c1" } });
    await worker.push({ data: { title: "#chit-chat", url: "/org/o1/chat/c1" } });
    expect(worker.badges).toEqual([3, 4]);
  });

  test("does not count a push for the screen a visible window is reading", async () => {
    const reading = runWorker(
      createFirebaseMessagingServiceWorker(configOf()),
      ["https://app.example/ko/office/org/o1/chat/c1"],
      { visible: true, badgeState: { enabled: true, unread: {} } },
    );
    await reading.push({ data: { title: "#chit-chat", url: "/org/o1/chat/c1" } });
    await reading.push({ data: { title: "#chit-chat", url: "/signin?redirect=%2Forg%2Fo1%2Fchat%2Fc1" } });
    expect(reading.badges).toEqual([]);

    const away = runWorker(
      createFirebaseMessagingServiceWorker(configOf()),
      ["https://app.example/ko/office/org/o1/chat/c1"],
      { badgeState: { enabled: true, unread: {} } },
    );
    await away.push({ data: { title: "#chit-chat", url: "/org/o1/chat/c1" } });
    expect(away.badges).toEqual([1]);
  });

  test("leaves the icon alone for an app that never turned counting on", async () => {
    const worker = runWorker(createFirebaseMessagingServiceWorker(configOf()));
    await worker.push({ data: { title: "Mention" } });
    expect(worker.badges).toEqual([]);
  });
});
