import { afterEach, describe, expect, test } from "bun:test";
import { pluginDecls } from "../../../packages/cli/src/lib/native-plugins.ts";
import { isAkanNativeError } from "../../../packages/core/src/index.ts";
import { installMockHost, type MockHost } from "../../../packages/core/src/testing.ts";
import { fakeHost } from "../../menu/test/fake-host.ts";
import manifest from "../native-plugin.json";
import desktop from "../src/desktop.ts";
import { haptics } from "../src/index.ts";

let host: MockHost | null = null;
const nav = navigator as { vibrate?: unknown };

afterEach(() => {
  host?.uninstall();
  host = null;
  delete nav.vibrate;
});

function stubVibrate(result = true): (number | number[])[] {
  const calls: (number | number[])[] = [];
  Object.defineProperty(nav, "vibrate", {
    value: (p: number | number[]) => {
      calls.push(p);
      return result;
    },
    configurable: true,
  });
  return calls;
}

describe("web", () => {
  test("without navigator.vibrate every method rejects UNSUPPORTED", async () => {
    expect(haptics.implementation("impact")).toBe("web");
    for (const call of [
      () => haptics.impact(),
      () => haptics.notification(),
      () => haptics.selection(),
      () => haptics.vibrate(),
    ]) {
      expect(isAkanNativeError(await call().catch((e) => e), "UNSUPPORTED")).toBe(true);
    }
  });

  test("maps feedback to vibration lengths and patterns", async () => {
    const calls = stubVibrate();
    await haptics.impact();
    await haptics.impact({ style: "heavy" });
    await haptics.notification({ type: "error" });
    await haptics.selection();
    await haptics.vibrate({ duration: 250.4 });
    await haptics.vibrate();
    expect(calls).toEqual([20, 30, [60, 100, 40, 80, 50], 10, 250, 300]);
  });

  test("resolves when the browser drops the vibration (no user gesture)", async () => {
    stubVibrate(false);
    await expect(haptics.selection()).resolves.toBeUndefined();
  });

  test("rejects bad arguments", async () => {
    stubVibrate();
    const bad = [
      haptics.impact({ style: "huge" as never }),
      haptics.notification({ type: 1 as never }),
      haptics.vibrate({ duration: 0 }),
      haptics.vibrate({ duration: 20000 }),
      haptics.vibrate({ duration: "5" as never }),
    ];
    for (const p of bad) expect(isAkanNativeError(await p.catch((e) => e), "INVALID_ARGS")).toBe(true);
  });
});

describe("native hosts", () => {
  test("routes every method to the host with its arguments", async () => {
    const seen: unknown[] = [];
    const record = (args: unknown) => void seen.push(args ?? null);
    host = installMockHost({
      platform: "ios",
      plugins: { haptics: { methods: { impact: record, notification: record, selection: record, vibrate: record } } },
    });
    await haptics.impact({ style: "rigid" });
    await haptics.notification({ type: "warning" });
    await haptics.selection();
    await haptics.vibrate({ duration: 50 });
    expect(host.requests.map((r) => r.method)).toEqual(["impact", "notification", "selection", "vibrate"]);
    expect(seen).toEqual([{ style: "rigid" }, { type: "warning" }, null, { duration: 50 }]);
  });

  test("macOS plays the trackpad's three patterns", async () => {
    const trackpad = fakeHost(desktop);
    const played = async (method: string, args?: unknown) => {
      trackpad.shell.length = 0;
      expect(await trackpad.call(method, args)).toMatchObject({ ok: true });
      expect(trackpad.shell.map((s) => s.op)).toEqual(["haptics.perform"]);
      return trackpad.shell[0]?.args?.pattern;
    };
    const styles = ["light", "soft", "medium", "rigid", "heavy"];
    const impacts: unknown[] = [await played("impact")];
    for (const style of styles) impacts.push(await played("impact", { style }));
    expect(impacts).toEqual([0, 1, 1, 0, 0, 2]);
    const outcomes: unknown[] = [];
    for (const type of ["success", "warning", "error"]) outcomes.push(await played("notification", { type }));
    expect(outcomes).toEqual([0, 2, 2]);
    expect(await played("selection")).toBe(1);
    trackpad.shell.length = 0;
    expect(await trackpad.call("impact", { style: "huge" })).toMatchObject({ error: { code: "INVALID_ARGS" } });
    expect(await trackpad.call("notification", { type: 1 })).toMatchObject({ error: { code: "INVALID_ARGS" } });
    expect(trackpad.shell).toEqual([]);
  });

  test("a trackpad has no plain vibration, and Windows and Linux have no haptics", async () => {
    const plugin = { spec: "haptics", dir: `${import.meta.dir}/..`, manifest: manifest as never };
    const macos = pluginDecls([plugin], "macos");
    expect(macos).toEqual({ haptics: { methods: ["impact", "notification", "selection"], events: [] } });
    for (const platform of ["windows", "linux"] as const) expect(pluginDecls([plugin], platform)).toEqual({});

    host = installMockHost({
      platform: "macos",
      plugins: { haptics: { methods: { impact: () => null, notification: () => null, selection: () => null } } },
    });
    expect([haptics.isSupported("impact"), haptics.isSupported("vibrate")]).toEqual([true, false]);
    expect(isAkanNativeError(await haptics.vibrate().catch((e) => e), "UNSUPPORTED")).toBe(true);
    host.uninstall();
    host = installMockHost({ platform: "windows", plugins: {} });
    expect(haptics.isSupported("impact")).toBe(false);
    expect(isAkanNativeError(await haptics.impact().catch((e) => e), "UNSUPPORTED")).toBe(true);
  });
});
