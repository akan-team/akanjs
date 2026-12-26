import { afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { AkanNativeError } from "@akanjs/native/core";
import { installMockHost, type MockHost } from "@akanjs/native/core/testing";

import { configureTestEnv } from "../test/testBaseEnv";
import { type StoreReviewOptions, useStoreReview } from "./useStoreReview";

configureTestEnv();

const store = { asked: 0, isFront: true, version: "1.0.0", opened: [] as string[] };
const preferences = new Map<string, string>();
let host: MockHost | null = null;
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");

interface Shell {
  id?: string;
  /** What the sheet of a desktop app answers; without it the app has no plugin there. */
  sheet?: () => { asked: boolean };
}
const installShell = (
  platform: "ios" | "android" | "macos" | "windows" | "linux",
  { id = "com.example.app", sheet }: Shell = {},
) => {
  host = installMockHost({
    platform,
    plugins: {
      app: { methods: { getInfo: () => ({ id, name: "Example", version: store.version, build: 1 }) } },
      opener: {
        methods: {
          openUrl: ({ url }: { url: string }) => {
            store.opened.push(url);
          },
        },
      },
      preferences: {
        methods: {
          get: ({ key }: { key: string }) => ({ value: preferences.get(key) ?? null }),
          set: ({ key, value }: { key: string; value: string }) => {
            preferences.set(key, value);
          },
        },
      },
      ...(platform === "ios"
        ? {
            "store-review": {
              methods: {
                request: () => {
                  if (store.isFront) store.asked += 1;
                  return { asked: store.isFront };
                },
              },
            },
          }
        : {}),
      ...(sheet
        ? {
            "store-review": {
              methods: {
                request: sheet,
                ...(platform === "windows"
                  ? { openPage: ({ productId }: { productId: string }) => void store.opened.push(productId) }
                  : {}),
              },
            },
          }
        : {}),
    },
  });
};

const review = (options?: StoreReviewOptions) => useStoreReview(options);

beforeEach(() => {
  Object.assign(store, { asked: 0, isFront: true, version: "1.0.0", opened: [] });
  preferences.clear();
  const localStorage = {
    getItem: (key: string) => preferences.get(key) ?? null,
    setItem: (key: string, value: string) => void preferences.set(key, value),
  };
  Object.defineProperty(globalThis, "localStorage", { value: localStorage, configurable: true });
  Object.defineProperty(globalThis, "window", { value: { location: { hostname: "localhost" } }, configurable: true });
});

afterEach(() => {
  host?.uninstall();
  host = null;
  setSystemTime();
  Reflect.deleteProperty(globalThis, "localStorage");
  if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
  else Reflect.deleteProperty(globalThis, "window");
});

describe("askForReview", () => {
  test("asks once for a version, and not again within 122 days for the next one", async () => {
    installShell("ios");
    setSystemTime(new Date("2026-01-01T00:00:00Z"));
    expect(await review().askForReview()).toEqual({ asked: true });
    expect(await review().askForReview()).toEqual({ asked: false });

    store.version = "1.1.0";
    setSystemTime(new Date("2026-05-02T00:00:00Z"));
    expect(await review().askForReview()).toEqual({ asked: false });
    setSystemTime(new Date("2026-05-03T00:00:00Z"));
    expect(await review().askForReview()).toEqual({ asked: true });

    setSystemTime(new Date("2027-05-03T00:00:00Z"));
    expect(await review().askForReview()).toEqual({ asked: false });
    expect(store.asked).toBe(2);
  });

  test("takes other days, and with 0 asks every time", async () => {
    installShell("ios");
    setSystemTime(new Date("2026-01-01T00:00:00Z"));
    await review().askForReview();
    store.version = "1.1.0";
    setSystemTime(new Date("2026-02-01T00:00:00Z"));
    expect(await review().askForReview({ minDays: 30 })).toEqual({ asked: true });
    expect(await review().askForReview({ minDays: 0 })).toEqual({ asked: true });
    expect(store.asked).toBe(3);
  });

  test("two calls at once are one question", async () => {
    installShell("ios");
    await Promise.all([review().askForReview(), review().askForReview()]);
    expect(store.asked).toBe(1);
  });

  test("a question while the app is not in front does not count", async () => {
    installShell("ios");
    store.isFront = false;
    expect(await review().askForReview()).toEqual({ asked: false });
    store.isFront = true;
    expect(await review().askForReview()).toEqual({ asked: true });
  });

  test("a remembered question that cannot be read does not stop the next", async () => {
    installShell("ios");
    preferences.set("akan:store-review", "{");
    expect(await review().askForReview()).toEqual({ asked: true });
  });

  test("an iOS app without the plugin is told so", async () => {
    host = installMockHost({
      platform: "ios",
      plugins: {
        app: { methods: { getInfo: () => ({ version: "1.0.0" }) } },
        preferences: { methods: { get: () => ({ value: null }) } },
      },
    });
    await expect(review().askForReview()).rejects.toMatchObject({ code: "UNSUPPORTED" });
  });

  test("Android asks through the app's own plugin, and nobody without one", async () => {
    installShell("android");
    expect(await review().askForReview()).toEqual({ asked: false });
    let asked = 0;
    const ask = async () => {
      asked += 1;
    };
    expect(await review({ ask }).askForReview()).toEqual({ asked: true });
    expect(await review({ ask }).askForReview()).toEqual({ asked: false });
    expect(asked).toBe(1);
  });

  test("a sheet that fails is not remembered as a question", async () => {
    installShell("android");
    const ask = () => Promise.reject(new TypeError("no Play Store"));
    await expect(review({ ask }).askForReview()).rejects.toThrow("no Play Store");
    expect(preferences.size).toBe(0);
  });

  test("a desktop app from the store asks once for a version, as a phone does", async () => {
    for (const platform of ["macos", "windows"] as const) {
      let asked = 0;
      preferences.clear();
      installShell(platform, { sheet: () => ({ asked: ++asked > 0 }) });
      expect(await review().askForReview()).toEqual({ asked: true });
      expect(await review().askForReview()).toEqual({ asked: false });
      expect(asked).toBe(1);
      host?.uninstall();
    }
  });

  test("a desktop app from anywhere else asks nobody and does not fail", async () => {
    for (const platform of ["macos", "windows"] as const) {
      installShell(platform, {
        sheet: () => {
          throw new AkanNativeError("UNSUPPORTED", "the app is not from the store");
        },
      });
      expect(await review().askForReview()).toEqual({ asked: false });
      expect(preferences.size).toBe(0);
      host?.uninstall();
      installShell(platform, {
        sheet: () => {
          throw new AkanNativeError("INTERNAL", "the store broke");
        },
      });
      await expect(review().askForReview()).rejects.toMatchObject({ code: "INTERNAL" });
      host?.uninstall();
    }
  });

  test("the web and a desktop app without the plugin ask nobody and do not fail", async () => {
    const ask = () => Promise.reject(new TypeError("called"));
    expect(await review({ ask }).askForReview()).toEqual({ asked: false });
    for (const platform of ["macos", "windows", "linux"] as const) {
      installShell(platform);
      expect(await review({ ask }).askForReview()).toEqual({ asked: false });
      host?.uninstall();
    }
  });
});

describe("openStorePage", () => {
  test("opens the App Store's page for writing a review on iOS and macOS", async () => {
    for (const platform of ["ios", "macos"] as const) {
      installShell(platform);
      const { canOpenStorePage, openStorePage } = review({ appStoreId: "1234567890" });
      expect(canOpenStorePage).toBe(true);
      expect(await openStorePage()).toEqual({ opened: true });
      host?.uninstall();
    }
    expect(store.opened).toEqual(Array(2).fill("https://apps.apple.com/app/id1234567890?action=write-review"));
  });

  test("opens the Google Play page of the app, for a debug build the released app's", async () => {
    installShell("android");
    expect(await review().openStorePage()).toEqual({ opened: true });
    host?.uninstall();
    installShell("android", { id: "com.example.app.debug" });
    expect(await review().openStorePage()).toEqual({ opened: true });
    expect(store.opened).toEqual(Array(2).fill("https://play.google.com/store/apps/details?id=com.example.app"));
  });

  test("opens the Store app on Windows, and the browser where the app has no plugin", async () => {
    installShell("windows", { sheet: () => ({ asked: false }) });
    const { canOpenStorePage, openStorePage } = review({ microsoftStoreId: "9WZDNCRFHVJL" });
    expect(canOpenStorePage).toBe(true);
    expect(await openStorePage()).toEqual({ opened: true });
    host?.uninstall();
    installShell("windows");
    expect(await review({ microsoftStoreId: "9WZDNCRFHVJL" }).openStorePage()).toEqual({ opened: true });
    expect(store.opened).toEqual(["9WZDNCRFHVJL", "https://apps.microsoft.com/detail/9WZDNCRFHVJL"]);
  });

  test("says that there is no page: another store's id or none, Linux, the web", async () => {
    expect(review({ appStoreId: "1", microsoftStoreId: "1" }).canOpenStorePage).toBe(false);
    for (const platform of ["ios", "macos", "windows", "linux"] as const) {
      installShell(platform);
      const { canOpenStorePage, openStorePage } = review(
        { ios: { microsoftStoreId: "1" }, macos: {}, windows: { appStoreId: "1" }, linux: { microsoftStoreId: "1" } }[
          platform
        ],
      );
      expect(canOpenStorePage).toBe(false);
      expect(await openStorePage()).toEqual({ opened: false });
      host?.uninstall();
    }
    expect(store.opened).toEqual([]);
  });
});
