import { afterEach, describe, expect, jest, test } from "bun:test";
import { sandboxEntitlements } from "../../../packages/cli/src/lib/macossandbox.ts";
import { appEntitlements } from "../../../packages/cli/src/lib/macossigning.ts";
import { pluginDecls } from "../../../packages/cli/src/lib/native-plugins.ts";
import { usagePlistKeys } from "../../../packages/cli/src/lib/permissions.ts";
import { macosInfoPlistEntries } from "../../../packages/cli/src/platforms/macos.ts";
import { type AkanNativeError, isAkanNativeError } from "../../../packages/core/src/index.ts";
import { installMockHost, type MockHost } from "../../../packages/core/src/testing.ts";
import { fakeHost } from "../../menu/test/fake-host.ts";
import manifest from "../native-plugin.json";
import { positionOptions } from "../src/common.ts";
import { createDesktopGeolocation } from "../src/desktop.ts";
import { geolocation, type GeolocationError, type Position, watchPosition } from "../src/index.ts";
import { toError, toPosition, web } from "../src/web.ts";

let host: MockHost | null = null;
const stubs: string[] = [];

function stubNavigator(key: string, value: unknown) {
  Object.defineProperty(navigator, key, { value, configurable: true, writable: true });
  stubs.push(key);
}

afterEach(() => {
  host?.uninstall();
  host = null;
  for (const key of stubs.splice(0)) delete (navigator as unknown as Record<string, unknown>)[key];
});

const tick = () => new Promise((r) => setTimeout(r, 1));
const rejection = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: unknown) => e,
  );

const seoul: Position = {
  latitude: 37.5665,
  longitude: 126.978,
  accuracy: 12,
  altitude: null,
  altitudeAccuracy: null,
  heading: null,
  speed: 0,
  timestamp: 1_758_000_000_000,
};

function browserPosition(heading: number | null): GeolocationPosition {
  return {
    timestamp: seoul.timestamp,
    coords: {
      latitude: seoul.latitude,
      longitude: seoul.longitude,
      accuracy: 12,
      altitude: null,
      altitudeAccuracy: null,
      heading,
      speed: 0,
    },
  } as unknown as GeolocationPosition;
}

describe("web mapping", () => {
  test("positions: flattened, NaN and missing values become null", () => {
    expect(toPosition(browserPosition(Number.NaN))).toEqual(seoul);
    expect(toPosition(browserPosition(90)).heading).toBe(90);
  });

  test("errors: W3C codes to akan-native codes", () => {
    expect(toError({ code: 1, message: "User denied Geolocation" }).code).toBe("PERMISSION_DENIED");
    expect(toError({ code: 2, message: "" }).code).toBe("NOT_FOUND");
    expect(toError({ code: 3, message: "Timeout expired" })).toMatchObject({
      code: "NOT_FOUND",
      message: "Timeout expired",
    });
  });

  test("options: defaults and validation", () => {
    expect(positionOptions(undefined)).toEqual({ enableHighAccuracy: false, timeout: 30_000, maximumAge: 0 });
    expect(positionOptions({ enableHighAccuracy: true, timeout: 5, maximumAge: Infinity })).toEqual({
      enableHighAccuracy: true,
      timeout: 5,
      maximumAge: Infinity,
    });
    expect(() => positionOptions({ timeout: -1 })).toThrow("timeout");
    expect(() => positionOptions({ maximumAge: "1" as never })).toThrow("maximumAge");
  });
});

describe("web implementation", () => {
  function fakeGeolocation() {
    const watches = new Map<
      number,
      { success: PositionCallback; error?: PositionErrorCallback | null; options?: globalThis.PositionOptions }
    >();
    let next = 1;
    const calls: globalThis.PositionOptions[] = [];
    let answer: (success: PositionCallback, error: PositionErrorCallback) => void = (success) =>
      success(browserPosition(null));
    const geo = {
      getCurrentPosition(success: PositionCallback, error: PositionErrorCallback, options: globalThis.PositionOptions) {
        calls.push(options);
        answer(success, error);
      },
      watchPosition(
        success: PositionCallback,
        error?: PositionErrorCallback | null,
        options?: globalThis.PositionOptions,
      ) {
        watches.set(next, { success, error, options });
        return next++;
      },
      clearWatch: (id: number) => void watches.delete(id),
    };
    stubNavigator("geolocation", geo);
    return {
      watches,
      calls,
      answerWith: (fn: typeof answer) => {
        answer = fn;
      },
    };
  }

  test("without navigator.geolocation every method rejects UNSUPPORTED", async () => {
    host = installMockHost({ platform: "web" });
    expect(isAkanNativeError(await rejection(geolocation.getCurrentPosition()), "UNSUPPORTED")).toBe(true);
    expect(isAkanNativeError(await rejection(geolocation.checkPermission()), "UNSUPPORTED")).toBe(true);
  });

  test("getCurrentPosition passes the options and maps the answer", async () => {
    host = installMockHost({ platform: "web" });
    const fake = fakeGeolocation();
    expect(await geolocation.getCurrentPosition({ enableHighAccuracy: true, maximumAge: 1000 })).toEqual(seoul);
    expect(fake.calls).toEqual([{ enableHighAccuracy: true, timeout: 30_000, maximumAge: 1000 }]);
    fake.answerWith((_s, error) =>
      error({ code: 1, message: "denied", PERMISSION_DENIED: 1 } as GeolocationPositionError),
    );
    expect(isAkanNativeError(await rejection(geolocation.getCurrentPosition()), "PERMISSION_DENIED")).toBe(true);
    expect(isAkanNativeError(await rejection(geolocation.getCurrentPosition({ timeout: -5 })), "INVALID_ARGS")).toBe(
      true,
    );
  });

  test("permissions come from navigator.permissions; requestPermission prompts through a position request", async () => {
    host = installMockHost({ platform: "web" });
    const fake = fakeGeolocation();
    let state: PermissionState = "prompt";
    stubNavigator("permissions", { query: async () => ({ state }) });
    expect(await geolocation.checkPermission()).toEqual({ location: "prompt", precise: null });
    expect(await geolocation.requestPermission()).toEqual({ location: "granted", precise: null });
    expect(fake.calls[0]!.maximumAge).toBe(Infinity); // any cached fix will do
    state = "denied";
    expect(await geolocation.requestPermission()).toEqual({ location: "denied", precise: null });
    expect(fake.calls.length).toBe(1);
  });

  test("a question of WebView2 that nobody answers ends the call after 30 seconds; an answered one is left to the web", async () => {
    host = installMockHost({ platform: "windows" });
    const fake = fakeGeolocation();
    fake.answerWith(() => {});
    let state: PermissionState = "prompt";
    stubNavigator("permissions", { query: async () => ({ state }) });
    const ask = () => rejection(Promise.resolve(web.methods.getCurrentPosition?.(undefined)));
    jest.useFakeTimers();
    try {
      const alone = ask();
      for (let i = 0; i < 5; i++) await Promise.resolve();
      expect(fake.calls).toHaveLength(1);
      jest.advanceTimersByTime(30_000);
      expect(isAkanNativeError(await alone, "NOT_FOUND")).toBe(true);

      let ended = false;
      void ask().then(() => (ended = true));
      for (let i = 0; i < 5; i++) await Promise.resolve();
      state = "granted";
      jest.advanceTimersByTime(30_000);
      for (let i = 0; i < 10; i++) await Promise.resolve();
      expect([fake.calls.length, ended]).toEqual([2, false]);
    } finally {
      jest.useRealTimers();
    }
  });

  test("events: one browser watch per accuracy, errors go to the error event, stopped with the last listener", async () => {
    host = installMockHost({ platform: "web" });
    const fake = fakeGeolocation();
    const seen: Position[] = [];
    const errors: AkanNativeError[] = [];
    const stop = watchPosition((p) => seen.push(p), { onError: (e) => errors.push(e) });
    const stopHigh = watchPosition((p) => seen.push(p), { enableHighAccuracy: true });
    expect([...fake.watches.values()].map((w) => w.options?.enableHighAccuracy)).toEqual([false, true]);
    const [balanced] = [...fake.watches.values()];
    balanced!.success(browserPosition(null));
    balanced!.error?.({ code: 3, message: "Timeout expired" } as GeolocationPositionError);
    expect(seen).toEqual([seoul]);
    expect(errors.map((e) => e.code)).toEqual(["NOT_FOUND"]);
    stop();
    stopHigh();
    await tick();
    expect(fake.watches.size).toBe(0);
  });
});

describe("native hosts", () => {
  test("methods and events go through the host", async () => {
    const args: unknown[] = [];
    host = installMockHost({
      platform: "android",
      plugins: {
        geolocation: {
          methods: {
            getCurrentPosition: (a) => {
              args.push(a);
              return seoul;
            },
            checkPermission: () => ({ location: "prompt-with-rationale", precise: null }),
            requestPermission: () => ({ location: "granted", precise: false }),
          },
          events: ["position", "highAccuracyPosition", "error"],
        },
      },
    });
    expect(await geolocation.getCurrentPosition({ timeout: 5000 })).toEqual(seoul);
    expect(args).toEqual([{ timeout: 5000 }]);
    expect(await geolocation.checkPermission()).toEqual({ location: "prompt-with-rationale", precise: null });
    expect(await geolocation.requestPermission()).toEqual({ location: "granted", precise: false });

    const seen: Position[] = [];
    const errors: AkanNativeError[] = [];
    const stop = watchPosition((p) => seen.push(p), { enableHighAccuracy: true, onError: (e) => errors.push(e) });
    await tick();
    // The error listener is subscribed before the watch starts.
    expect(host.requests.filter((r) => r.method === "$listen").map((r) => (r.args as { event: string }).event)).toEqual(
      ["error", "highAccuracyPosition"],
    );
    expect(host.subscriptions("geolocation", "position")).toBe(0);
    host.emit("geolocation", "highAccuracyPosition", seoul);
    host.emit("geolocation", "error", {
      code: "PERMISSION_DENIED",
      message: "location access was denied",
    } satisfies GeolocationError);
    expect(seen).toEqual([seoul]);
    expect(errors[0]).toMatchObject({ code: "PERMISSION_DENIED", message: "location access was denied" });
    expect(isAkanNativeError(errors[0])).toBe(true);
    stop();
    await tick();
    expect(host.subscriptions("geolocation", "highAccuracyPosition")).toBe(0);
    expect(host.subscriptions("geolocation", "error")).toBe(0);
  });

  test("a shell from before the plugin's Mac part: UNSUPPORTED", async () => {
    host = installMockHost({ platform: "macos", plugins: {} });
    expect(geolocation.implementation("getCurrentPosition")).toBe("none");
    expect(isAkanNativeError(await rejection(geolocation.getCurrentPosition()), "UNSUPPORTED")).toBe(true);
  });

  test("Windows and Linux: the page's own navigator.geolocation answers", async () => {
    for (const platform of ["windows", "linux"] as const) {
      host = installMockHost({ platform, plugins: { geolocation: "web" } });
      stubNavigator("geolocation", {
        getCurrentPosition: (done: PositionCallback) => done(browserPosition(null)),
      });
      expect(geolocation.isSupported("getCurrentPosition")).toBe(true);
      expect(await geolocation.getCurrentPosition()).toEqual(seoul);
      host.uninstall();
    }
  });

  test("manifest: native on iOS, Android and macOS, web on Windows and Linux, permissions and usage text", () => {
    const plugin = { spec: "geolocation", dir: `${import.meta.dir}/..`, manifest: manifest as never };
    for (const platform of ["windows", "linux"] as const)
      expect(pluginDecls([plugin], platform)).toEqual({ geolocation: "web" });
    for (const platform of ["ios", "android", "macos"] as const) {
      expect(pluginDecls([plugin], platform)).toEqual({
        // Positions are snapshots: only the latest of a burst reaches the page (coalesce).
        geolocation: {
          methods: ["getCurrentPosition", "checkPermission", "requestPermission"],
          events: ["position", "highAccuracyPosition", "error"],
          coalesce: ["position", "highAccuracyPosition"],
        },
      });
    }
    expect(manifest.ios.infoPlist.NSLocationWhenInUseUsageDescription).toBeTruthy();
    expect(manifest.android.permissions).toEqual([
      "android.permission.ACCESS_COARSE_LOCATION",
      "android.permission.ACCESS_FINE_LOCATION",
    ]);
  });

  test("a Mac app has the usage text and the entitlement only with the plugin", () => {
    const right = "com.apple.security.personal-information.location";
    const build = (plugins: { spec: string; dir: string; manifest: never }[], usageDescriptions = {}) => {
      const config = { app: { name: "Notes" }, permissions: {}, usageDescriptions } as never;
      const plist = macosInfoPlistEntries({ config, plugins });
      const rights = [appEntitlements(plist), sandboxEntitlements(plist)].map((granted) => granted[right] ?? false);
      return [plist.NSLocationUsageDescription, ...rights];
    };
    const plugin = { spec: "geolocation", dir: `${import.meta.dir}/..`, manifest: manifest as never };
    const own = usagePlistKeys({ locationWhenInUseUsageDescription: "Find stores near you." });
    expect(build([])).toEqual([undefined, false, false]);
    expect(build([], own)).toEqual([undefined, false, false]);
    expect(build([plugin])).toEqual(["Show where you are.", true, true]);
    expect(build([plugin], own)).toEqual(["Find stores near you.", true, true]);
  });
});

describe("geolocation on macOS", () => {
  /** `state`: what the person has decided; `answer`: what they pick when they are asked. */
  function mac(state: { status: number; answer?: number; enabled?: boolean; last?: Position | null }) {
    const log: string[] = [];
    let heard = () => {};
    const host = fakeHost(createDesktopGeolocation(), (op, args) => {
      const name = op.replace("location.", "");
      log.push([name, args?.watch === true && "watch", args?.high === true && "high"].filter(Boolean).join(" "));
      heard();
      if (name === "last") return state.last ?? null;
      if (name === "request") state.status = state.answer ?? state.status;
      if (name === "status" || name === "request")
        return { status: state.status, precise: true, enabled: state.enabled ?? true };
      return null;
    });
    /** What the shell was told, up to `op`, which may still be on its way. */
    const upTo = async (op: string) => {
      while (!log.includes(op)) await new Promise<void>((resolve) => (heard = resolve));
      return log.splice(0);
    };
    const tell = (event: Record<string, unknown>) => host.fire("location", event);
    const listen = (event: string, on = true) => host.call(on ? "$listen" : "$unlisten", { event });
    return { ...host, ops: () => log.splice(0), upTo, tell, listen, state };
  }
  const granted = { location: "granted", precise: true };

  test("the person is asked once, by the first call that needs an answer", async () => {
    const undecided = mac({ status: 0, answer: 3 });
    expect(await undecided.call("checkPermission")).toMatchObject({ result: { location: "prompt", precise: null } });
    expect(undecided.ops()).toEqual(["status"]);
    expect(await undecided.call("requestPermission")).toMatchObject({ result: granted });
    expect(await undecided.call("requestPermission")).toMatchObject({ result: granted });
    expect(undecided.ops()).toEqual(["status", "request", "status"]);
    for (const no of [{ status: 1 }, { status: 2 }, { status: 0, enabled: false }, { status: 3, enabled: false }]) {
      const decided = mac(no);
      expect(await decided.call("requestPermission")).toMatchObject({ result: { location: "denied", precise: null } });
      expect(decided.ops()).toEqual(["status"]);
    }
  });

  test("a refusal starts nothing, and a wrong option asks for nothing", async () => {
    for (const no of [mac({ status: 2 }), mac({ status: 0, answer: 2 })]) {
      expect(await no.call("getCurrentPosition")).toMatchObject({ error: { code: "PERMISSION_DENIED" } });
      expect(no.ops().join()).not.toContain("start");
    }
    const wrong = mac({ status: 0 });
    expect(await wrong.call("getCurrentPosition", { timeout: -1 })).toMatchObject({ error: { code: "INVALID_ARGS" } });
    expect(wrong.ops()).toEqual([]);
  });

  test("calls share one request, and the best accuracy wins", async () => {
    const host = mac({ status: 3 });
    const calls = [undefined, {}, {}, { enableHighAccuracy: true }].map((o) => host.call("getCurrentPosition", o));
    expect((await host.upTo("start high")).filter((op) => op !== "status")).toEqual(["start", "start high"]);
    host.tell({ event: "position", watch: false, position: seoul });
    for (const answer of await Promise.all(calls)) expect(answer).toMatchObject({ result: seoul });

    const again = host.call("getCurrentPosition");
    expect(await host.upTo("start")).toEqual(["status", "start"]);
    host.tell({ event: "error", watch: false, code: 0, message: "no Wi-Fi" });
    expect(await again).toMatchObject({ error: { code: "NOT_FOUND", message: "no position: no Wi-Fi" } });
  });

  test("a call without a position ends at its timeout and stops Core Location with the last one", async () => {
    const host = mac({ status: 3 });
    const patient = host.call("getCurrentPosition");
    expect(await host.call("getCurrentPosition", { timeout: 5 })).toMatchObject({ error: { code: "NOT_FOUND" } });
    expect(host.ops()).toEqual(["status", "status", "start"]);
    host.tell({ event: "position", watch: false, position: seoul });
    expect(await patient).toMatchObject({ result: seoul });
    expect(await host.call("getCurrentPosition", { timeout: 5 })).toMatchObject({ error: { code: "NOT_FOUND" } });
    expect(await host.upTo("stop")).toEqual(["status", "start", "stop"]);
  });

  test("a position young enough for maximumAge is taken as it is", async () => {
    const last = { ...seoul, timestamp: Date.now() - 60_000 };
    const host = mac({ status: 3, last });
    expect(await host.call("getCurrentPosition", { maximumAge: 120_000 })).toMatchObject({ result: last });
    expect(host.ops()).toEqual(["status", "last"]);
    const fresh = host.call("getCurrentPosition", { maximumAge: 1000 });
    expect(await host.upTo("start")).toEqual(["status", "last", "start"]);
    host.tell({ event: "position", watch: false, position: seoul });
    expect(await fresh).toMatchObject({ result: seoul });
  });

  test("one watch serves both events, at the best accuracy listened for", async () => {
    const host = mac({ status: 0, answer: 3 });
    await host.listen("position");
    expect(await host.upTo("start watch")).toEqual(["status", "request", "start watch"]);
    await host.listen("highAccuracyPosition");
    expect(await host.upTo("start watch high")).toEqual(["status", "start watch high"]);
    host.tell({ event: "position", watch: true, position: seoul });
    expect(host.emitted.splice(0).map((e) => e.event)).toEqual(["position", "highAccuracyPosition"]);
    await host.listen("highAccuracyPosition", false);
    expect(await host.upTo("start watch")).toEqual(["status", "start watch"]);
    await host.listen("position", false);
    expect(await host.upTo("stop watch")).toEqual(["stop watch"]);
    host.tell({ event: "position", watch: true, position: seoul });
    expect(host.emitted).toEqual([]);
  });

  test("a watch tells of a refusal once, and goes on when the person changes their mind", async () => {
    const host = mac({ status: 3 });
    await host.listen("error");
    await host.listen("position");
    await host.upTo("start watch");
    host.tell({ event: "error", watch: true, code: 0, message: "not yet" });
    host.state.status = 2;
    host.tell({ event: "error", watch: true, code: 1, message: "denied" });
    host.tell({ event: "permission" });
    expect(await host.upTo("status")).toEqual(["status"]);
    host.state.status = 3;
    host.tell({ event: "permission" });
    expect(await host.upTo("start watch")).toEqual(["status", "start watch"]);
    host.tell({ event: "error", watch: true, code: 2, message: "offline" });
    expect(host.emitted.map((e) => (e.data as GeolocationError).code)).toEqual(["PERMISSION_DENIED", "NOT_FOUND"]);
  });
});
