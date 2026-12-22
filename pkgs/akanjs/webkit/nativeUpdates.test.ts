import { afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import { AkanNativeError } from "@akanjs/native/core";
import { installMockHost, type MockHost } from "@akanjs/native/core/testing";

const calls = { notifyReady: 0, check: 0, download: 0 };
let found: { available: boolean; bundle: string | null } | "nothing published" = { available: true, bundle: "b1" };
let host: MockHost | null = null;

beforeAll(() => {
  mock.module("akanjs/client", () => ({ debugFrame: () => undefined }));
  Object.defineProperty(globalThis, "window", { value: { setTimeout, clearTimeout }, configurable: true });
});

afterEach(() => {
  host?.uninstall();
  host = null;
  clock?.mockRestore();
  clock = null;
  delete (globalThis as { __AKAN_NATIVE_DEV__?: unknown }).__AKAN_NATIVE_DEV__;
});

const installShell = (platform: "ios" | "android" | "web" | "macos" | "windows" = "android") => {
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
            if (found === "nothing published") throw new AkanNativeError("NOT_FOUND", "no manifest");
            return { ...found, version: "1.0.0", sequence: 1, downloadSize: 10 };
          },
          download: () => {
            calls.download += 1;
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
let clock: { mockRestore: () => void } | null = null;
const atPageAge = (ms: () => number) => {
  clock?.mockRestore();
  clock = spyOn(performance, "now").mockImplementation(ms);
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
    await Bun.sleep(150);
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
    atPageAge(() => 500);
    const leave = NativeUpdates.confirm({ ...shown, isShown: () => false });
    await Bun.sleep(150);
    leave();
    await Bun.sleep(150);
    expect(calls.notifyReady).toBe(before);
    NativeUpdates.confirm(shown);
    await Bun.sleep(150);
    expect(calls.notifyReady).toBe(before + 1);
  });

  test("confirms by the modules alone once the page has waited too long to be drawn, as in an outage", async () => {
    const NativeUpdates = await freshUpdates("outage");
    const before = calls.notifyReady;
    installShell("android");
    let age = NativeUpdates.shownTimeoutMs - 1;
    atPageAge(() => age);
    NativeUpdates.confirm({ ...shown, isShown: () => false });
    await Bun.sleep(150);
    expect(calls.notifyReady).toBe(before);
    age += 1;
    await Bun.sleep(150);
    expect(calls.notifyReady).toBe(before + 1);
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
