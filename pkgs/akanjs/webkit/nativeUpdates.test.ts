import { afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import { AkanNativeError } from "@akanjs/native/core";
import { installMockHost, type MockHost } from "@akanjs/native/core/testing";

const calls = { notifyReady: 0, check: 0, download: 0 };
let found: { available: boolean; bundle: string | null } | "nothing published" | "line gone" = {
  available: true,
  bundle: "b1",
};
let isBroken = false;
let isLineLost = false;
let host: MockHost | null = null;

beforeAll(() => {
  mock.module("akanjs/client", () => ({ debugFrame: () => undefined }));
  const page = Object.assign(new EventTarget(), { setTimeout, clearTimeout });
  Object.defineProperty(globalThis, "window", { value: page, configurable: true });
  Object.defineProperty(globalThis, "document", { value: new EventTarget(), configurable: true });
});

afterEach(() => {
  host?.uninstall();
  host = null;
  delete (globalThis as { __AKAN_NATIVE_DEV__?: unknown }).__AKAN_NATIVE_DEV__;
});

const installShell = (platform: "ios" | "android" | "web" | "macos" | "windows" | "linux" = "android") => {
  host = installMockHost({
    platform,
    plugins: {
      updates: {
        methods: {
          notifyReady: () => {
            calls.notifyReady += 1;
          },
          check: () => {
            calls.check += 1;
            if (found === "line gone") throw new AkanNativeError("INTERNAL", "update failed: the network is gone");
            if (found === "nothing published") throw new AkanNativeError("NOT_FOUND", "no manifest");
            return { ...found, version: "1.0.0", sequence: 1, downloadSize: 10 };
          },
          download: () => {
            calls.download += 1;
            if (isLineLost)
              throw new AkanNativeError("INTERNAL", "index.js: the connection was reset", { retryable: true });
            if (isBroken) throw new AkanNativeError("INTERNAL", "index.js does not match its hash");
            return { bundle: "b1" };
          },
        },
        events: ["progress"],
      },
      "app-state": { methods: { getState: () => ({ state: "active" }) }, events: ["change"] },
    },
  });
  return host;
};

const shown = { load: () => Promise.resolve(), isShown: () => true };
const until = async (check: () => boolean) => {
  for (const started = Date.now(); !check(); await Bun.sleep(5))
    if (Date.now() - started > 10_000) throw new Error("it never came");
};
//? What confirms a release is one per page load, so each test that confirms reads the module afresh.
const freshUpdates = async (load: string) =>
  ((await import(`./nativeUpdates?${load}`)) as typeof import("./nativeUpdates")).NativeUpdates;

describe("NativeUpdates", () => {
  test("confirms the running release once in any native shell, and never on the web or on a dev gateway's page", async () => {
    const NativeUpdates = await freshUpdates("once");
    const before = calls.notifyReady;
    installShell("web");
    NativeUpdates.confirm(shown);
    await Bun.sleep(150);
    host?.uninstall();
    installShell("windows");
    (globalThis as { __AKAN_NATIVE_DEV__?: unknown }).__AKAN_NATIVE_DEV__ = { gateway: "http://localhost:5000" };
    NativeUpdates.confirm(shown);
    await Bun.sleep(150);
    expect(calls.notifyReady).toBe(before);
    delete (globalThis as { __AKAN_NATIVE_DEV__?: unknown }).__AKAN_NATIVE_DEV__;
    NativeUpdates.confirm(shown);
    NativeUpdates.confirm(shown);
    await until(() => calls.notifyReady > before);
    await Bun.sleep(150);
    expect(calls.notifyReady).toBe(before + 1);
  });

  test("waits for the first page's modules before it confirms", async () => {
    const NativeUpdates = await freshUpdates("slow");
    const before = calls.notifyReady;
    installShell("macos");
    const { promise, resolve } = Promise.withResolvers<void>();
    NativeUpdates.confirm({ ...shown, load: () => promise });
    await Bun.sleep(150);
    expect(calls.notifyReady).toBe(before);
    resolve();
    await until(() => calls.notifyReady > before);
    expect(calls.notifyReady).toBe(before + 1);
  });

  test("never confirms a release one of whose pages could not load, even once another page did", async () => {
    const NativeUpdates = await freshUpdates("broken");
    const before = calls.notifyReady;
    installShell("android");
    NativeUpdates.confirm({ ...shown, load: () => Promise.reject(new Error("threw on import")) })();
    await Bun.sleep(150);
    NativeUpdates.confirm(shown);
    await Bun.sleep(150);
    expect(calls.notifyReady).toBe(before);
  });

  test("waits for a page that is still drawing or on its way to another, and leaves the verdict to the page after it", async () => {
    const NativeUpdates = await freshUpdates("redirect");
    const before = calls.notifyReady;
    installShell("ios");
    const leave = NativeUpdates.confirm({ ...shown, isShown: () => false });
    await Bun.sleep(150);
    leave();
    await Bun.sleep(150);
    expect(calls.notifyReady).toBe(before);
    NativeUpdates.confirm(shown);
    await until(() => calls.notifyReady > before);
    expect(calls.notifyReady).toBe(before + 1);
  });

  test("confirms by the modules alone after ten looks at pages still waiting, as in an outage", async () => {
    const NativeUpdates = await freshUpdates("outage");
    const before = calls.notifyReady;
    installShell("android");
    const confirmedAt: number[] = [];
    let looks = 0;
    const clock = spyOn(performance, "now").mockReturnValue(0);
    const isShown = () => {
      looks += 1;
      confirmedAt.push(calls.notifyReady - before);
      return false;
    };
    const leave = NativeUpdates.confirm({ ...shown, isShown });
    await until(() => looks === 4);
    leave();
    NativeUpdates.confirm({ ...shown, isShown });
    await until(() => calls.notifyReady > before);
    clock.mockRestore();
    expect({ looks, confirmedBefore: Math.max(...confirmedAt) }).toEqual({
      looks: NativeUpdates.maxLooks,
      confirmedBefore: 0,
    });
  });

  test("a page its visitor has left spends none of the looks of the page after it", async () => {
    const NativeUpdates = await freshUpdates("left");
    const before = calls.notifyReady;
    installShell("macos");
    const looks = { first: 0, second: 0 };
    const clock = spyOn(performance, "now").mockReturnValue(0);
    const waitingOn = (page: keyof typeof looks) => ({
      ...shown,
      isShown: () => {
        looks[page] += 1;
        return false;
      },
    });
    const leave = NativeUpdates.confirm(waitingOn("first"));
    await until(() => looks.first === 7);
    leave();
    NativeUpdates.confirm(waitingOn("second"));
    await until(() => calls.notifyReady > before);
    clock.mockRestore();
    expect(looks.second).toBe(NativeUpdates.maxLooks - 7);
  });

  test("confirms within two seconds where a hidden window's timers come once a second", async () => {
    const NativeUpdates = await freshUpdates("hidden");
    const before = calls.notifyReady;
    installShell("windows");
    let looks = 0;
    const clock = spyOn(performance, "now").mockImplementation(() => looks * 1000);
    NativeUpdates.confirm({
      ...shown,
      isShown: () => {
        looks += 1;
        return false;
      },
    });
    await until(() => calls.notifyReady > before);
    clock.mockRestore();
    expect(looks).toBe(2);
  });

  test("looks again after a page that held the thread for two seconds, since its redirect had no turn either", async () => {
    const NativeUpdates = await freshUpdates("held");
    const before = calls.notifyReady;
    installShell("android");
    let now = 0;
    let looks = 0;
    const clock = spyOn(performance, "now").mockImplementation(() => now);
    const leave = NativeUpdates.confirm({
      ...shown,
      isShown: () => {
        looks += 1;
        return false;
      },
    });
    await Bun.sleep(5);
    now = 2300;
    await until(() => looks === 1);
    leave();
    await Bun.sleep(100);
    clock.mockRestore();
    expect(calls.notifyReady).toBe(before);
  });

  test("confirms within two seconds a release whose pages send the visitor on for ever", async () => {
    const NativeUpdates = await freshUpdates("endless");
    const before = calls.notifyReady;
    installShell("linux");
    let now = 0;
    let pages = 0;
    const clock = spyOn(performance, "now").mockImplementation(() => now);
    while (calls.notifyReady === before && pages < 20) {
      const leave = NativeUpdates.confirm({ ...shown, isShown: () => false });
      await Bun.sleep(NativeUpdates.lookEveryMs / 4);
      leave();
      now += 200;
      pages += 1;
    }
    clock.mockRestore();
    expect(pages).toBe(11);
  });

  test("a return to the front checks and downloads what it finds, then waits ten minutes before looking again", async () => {
    const { NativeUpdates } = await import("./nativeUpdates");
    const shell = installShell("android");
    const stop = new NativeUpdates().listen();
    await Bun.sleep(5);
    shell.emit("app-state", "change", { state: "active" });
    await Bun.sleep(5);
    expect({ check: calls.check, download: calls.download }).toEqual({ check: 1, download: 1 });
    shell.emit("app-state", "change", { state: "active" });
    await Bun.sleep(5);
    expect(calls.check).toBe(1);
    stop();
  });

  test("a check the line failed is made again as the line returns, not ten minutes later", async () => {
    const { NativeUpdates } = await import("./nativeUpdates");
    const shell = installShell("android");
    const stop = new NativeUpdates().listen();
    const lineReturns = async () => {
      window.dispatchEvent(new Event("online"));
      await Bun.sleep(5);
    };
    const published = found;
    const before = calls.check;
    await Bun.sleep(5);
    found = "line gone";
    shell.emit("app-state", "change", { state: "active" });
    await Bun.sleep(5);
    expect(calls.check - before).toBe(1);
    found = published;
    await lineReturns();
    expect(calls.check - before).toBe(2);
    await lineReturns();
    expect(calls.check - before).toBe(2);
    stop();
  });

  test("a bundle that cannot be installed is downloaded again after ten minutes, not at every return to the front", async () => {
    const { NativeUpdates } = await import("./nativeUpdates");
    const shell = installShell("android");
    const stop = new NativeUpdates().listen();
    let now = Date.now();
    const clock = spyOn(Date, "now").mockImplementation(() => now);
    const comesBack = async (minutes: number) => {
      now += minutes * 60_000;
      Object.assign(document, { visibilityState: "visible" });
      document.dispatchEvent(new Event("visibilitychange"));
      shell.emit("app-state", "change", { state: "active" });
      await Bun.sleep(5);
    };
    const downloads: number[] = [];
    const published = found;
    const before = calls.download;
    try {
      await Bun.sleep(5);
      found = "line gone";
      await comesBack(10);
      found = published;
      isBroken = true;
      for (const minutes of [1, 1, 3, 4, 2, 1]) {
        await comesBack(minutes);
        downloads.push(calls.download - before);
      }
    } finally {
      isBroken = false;
      clock.mockRestore();
      stop();
    }
    expect(downloads).toEqual([1, 1, 1, 1, 2, 2]);
  });

  test("a download whose line was lost goes on as the line returns, where the shell says so", async () => {
    const { NativeUpdates } = await import("./nativeUpdates");
    installShell("ios");
    const updates = new NativeUpdates();
    const before = { ...calls };
    const lineReturns = async () => {
      window.dispatchEvent(new Event("online"));
      await Bun.sleep(5);
    };
    isLineLost = true;
    await updates.check();
    await lineReturns();
    expect(calls.download - before.download).toBe(2);
    isLineLost = false;
    await lineReturns();
    await lineReturns();
    expect(calls.download - before.download).toBe(3);
  });

  test("a channel nothing was published to is checked quietly, and nothing is downloaded", async () => {
    const { NativeUpdates } = await import("./nativeUpdates");
    installShell("ios");
    found = "nothing published";
    const before = { ...calls };
    await new NativeUpdates().check();
    expect(calls.check - before.check).toBe(1);
    expect(calls.download - before.download).toBe(0);
  });

  test("a desktop page looks for nothing: the desktop shell does, and installs a release as the app quits", async () => {
    const { NativeUpdates } = await import("./nativeUpdates");
    const shell = installShell("macos");
    const before = { ...calls };
    const stop = new NativeUpdates().listen();
    shell.emit("app-state", "change", { state: "active" });
    await Bun.sleep(5);
    expect(calls.check - before.check).toBe(0);
    stop();
  });
});
