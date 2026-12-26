import "../test/registerDom";
import { afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { installMockHost, type MockHost } from "@akanjs/native/core/testing";

let host: MockHost | null = null;
let backs = 0;
const entered: string[] = [];
const windowCalls: string[] = [];
const presentations: unknown[] = [];

beforeAll(() => {
  mock.module("akanjs/client", () => ({
    debugFrame: () => undefined,
    normalizeDeepLinkHref: (url: string) => url.replace(/^\w+:\/\//, "/"),
    router: {
      isInitialized: true,
      enterDeepLink: (href: string) => {
        entered.push(href);
        return true;
      },
    },
  }));
});

afterEach(() => {
  host?.uninstall();
  host = null;
  backs = 0;
  entered.length = 0;
  windowCalls.length = 0;
  presentations.length = 0;
  document.body.innerHTML = "";
});

const windowPlugin = (minimized: boolean, auxiliary: boolean) => ({
  methods: {
    list: () => [
      { id: 1, auxiliary },
      { id: 2, auxiliary: !auxiliary },
    ],
    show: ({ window }: { window: number }) => {
      windowCalls.push(`show ${window}`);
      return { minimized };
    },
    restore: ({ window }: { window: number }) => {
      windowCalls.push(`restore ${window}`);
      return { minimized: false };
    },
    focus: ({ window }: { window: number }) => {
      windowCalls.push(`focus ${window}`);
      return { minimized: false };
    },
  },
});

const pushPlugin = {
  methods: {
    register: () => null,
    setForegroundPresentation: (args: unknown) => {
      presentations.push(args);
    },
  },
  events: ["action"],
};

const until = async (done: () => boolean) => {
  for (let waited = 0; !done() && waited < 1000; waited += 5) await Bun.sleep(5);
};
const listening = () => until(() => (host?.subscriptions("app", "urlOpen") ?? 0) > 0);

const listenOn = async (
  platform: "macos" | "windows",
  { minimized = false, auxiliary = false, withPush = false } = {},
) => {
  host = installMockHost({
    platform,
    plugins: {
      app: { methods: {}, events: ["urlOpen", "backButton"] },
      window: windowPlugin(minimized, auxiliary),
      ...(withPush ? { push: pushPlugin } : {}),
    },
  });
  const { NativeNavigation } = await import("./nativeNavigation");
  return new NativeNavigation({
    historyIdx: () => 1,
    backState: () => ({
      path: "/:lang/orders/1",
      keyboardHeight: 0,
      keyboardVisible: false,
      router: {
        back: () => {
          backs += 1;
        },
      },
    }),
    dismissKeyboard: () => undefined,
  }).listen();
};

const press = (target: EventTarget, init: KeyboardEventInit) =>
  target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));

describe("NativeNavigation on a desktop shell", () => {
  test("on macOS ⌘[, ⌘← and the mouse back button go back, while a field keeps its own keys", async () => {
    const stop = await listenOn("macos");
    press(document.body, { key: "[", metaKey: true });
    press(document.body, { key: "ArrowLeft", metaKey: true });
    document.body.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 3 }));
    expect(backs).toBe(3);

    const field = document.createElement("input");
    document.body.appendChild(field);
    press(field, { key: "ArrowLeft", metaKey: true });
    press(document.body, { key: "[", metaKey: true, shiftKey: true });
    expect(backs).toBe(3);
    stop();
    press(document.body, { key: "[", metaKey: true });
    expect(backs).toBe(3);
  });

  test("elsewhere the engine keeps its own back keys", async () => {
    const stop = await listenOn("windows");
    press(document.body, { key: "ArrowLeft", altKey: true });
    document.body.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 3 }));
    expect(backs).toBe(0);
    stop();
  });

  test("a link opens in the window it reaches, which comes forward from the tray or the taskbar", async () => {
    const stop = await listenOn("windows", { minimized: true });
    await listening();

    host?.emit("app", "urlOpen", { url: "minimal://en/orders/1" });
    await until(() => windowCalls.length === 3);

    expect(entered).toEqual(["/en/orders/1"]);
    expect(windowCalls).toEqual(["show 1", "restore 1", "focus 1"]);
    stop();
    await until(() => host?.subscriptions("app", "urlOpen") === 0);
    expect(host?.subscriptions("app", "urlOpen")).toBe(0);
  });

  test("on macOS a link opens too, beside the back keys", async () => {
    const stop = await listenOn("macos");
    await listening();

    host?.emit("app", "urlOpen", { url: "minimal://en/orders/2" });
    press(document.body, { key: "[", metaKey: true });
    await until(() => windowCalls.length === 2);

    expect(entered).toEqual(["/en/orders/2"]);
    expect(windowCalls).toEqual(["show 1", "focus 1"]);
    expect(backs).toBe(1);
    stop();
  });

  test("a tapped push opens the route it names in the window, brought forward; one without a route only that", async () => {
    const stop = await listenOn("macos", { withPush: true });
    await listening();

    host?.emit("push", "action", { actionId: "tap", message: { data: { url: "/en/orders/3" } } });
    host?.emit("push", "action", { actionId: "tap", message: { data: { url: "https://elsewhere.test/x" } } });
    await until(() => windowCalls.length === 4);

    expect(entered).toEqual(["/en/orders/3"]);
    expect(windowCalls.toSorted()).toEqual(["focus 1", "focus 1", "show 1", "show 1"]);
    expect(presentations).toEqual([{ banner: true, list: true, sound: true, badge: true }]);
    stop();
    await until(() => host?.subscriptions("push", "action") === 0);
    expect(host?.subscriptions("push", "action")).toBe(0);
  });

  test("a companion window shows pushes in front too, and leaves their taps to the app's own windows", async () => {
    const stop = await listenOn("windows", { auxiliary: true, withPush: true });
    await until(() => presentations.length === 1);
    expect(presentations).toHaveLength(1);

    await Bun.sleep(50);
    expect(host?.subscriptions("push", "action")).toBe(0);
    stop();
  });

  test("a companion window leaves links to the app's own windows", async () => {
    const stop = await listenOn("windows", { auxiliary: true });
    await Bun.sleep(50);

    expect(host?.subscriptions("app", "urlOpen")).toBe(0);
    stop();
  });
});
