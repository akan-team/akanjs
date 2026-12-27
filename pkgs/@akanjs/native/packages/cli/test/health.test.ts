import { describe, expect, test } from "bun:test";
import { join, resolve } from "node:path";
import { validateConfig } from "../src/api.ts";
import type { AkanNativeConfig, HealthConfig } from "../src/config.ts";
import { appPlugins, BASE_PLUGINS } from "../src/lib/app-plugins.ts";
import { nativeApi, nativeApiHash } from "../src/lib/compat.ts";
import { unknownConfigKeys } from "../src/lib/configkeys.ts";
import { healthActivity, healthNeeds, healthPermissions, healthPlist, healthProblems } from "../src/lib/health.ts";
import { neededAppId } from "../src/lib/ios-extension.ts";
import {
  androidPermissions,
  androidPlugins,
  iosEntitlements,
  iosInfoPlist,
  iosPlugins,
} from "../src/lib/native-plugins.ts";
import { resolvePlugins } from "../src/lib/project.ts";

const PLUGINS = resolve(import.meta.dir, "../../../plugins");
const page = "/privacy";
const features = {
  deepLinkSchemes: false,
  desktopServer: false,
  updates: false,
  widgets: false,
  liveActivities: false,
  localNetwork: false,
};

/** What the build of either phone writes for an app with this setting, as ios.ts and android-build.ts put it together. */
const written = (health?: HealthConfig, usageDescriptions: Record<string, string> = {}) => {
  const shipped = appPlugins({ ...features, health: !!health }, [], []).flatMap((id) =>
    resolvePlugins(join(PLUGINS, id), ["."]),
  );
  return {
    plist: iosInfoPlist(iosPlugins(shipped), usageDescriptions, healthPlist(health, "Walks")),
    entitlements: iosEntitlements("com.akanjs.walks", iosPlugins(shipped), []),
    asked: androidPermissions(androidPlugins(shipped), healthPermissions(health)).filter((name) => /health/.test(name)),
    activity: healthActivity(health),
  };
};

describe("health", () => {
  test("an app that does not name it declares nothing of it on either phone", () => {
    expect(appPlugins(features, [], [])).toEqual([...BASE_PLUGINS]);
    expect(healthPlist(undefined, "Walks")).toEqual({});
    expect(healthPermissions(undefined)).toEqual([]);
    expect(healthActivity(undefined)).toEqual([]);
    expect(healthProblems(undefined, ["widget"])).toEqual([]);
    expect(JSON.stringify(written())).not.toMatch(/health/i);
  });

  test("reading brings the kinds that are named, and nothing for writing", () => {
    const { plist, entitlements, asked } = written({ read: ["steps", "sleep"], page });
    expect(plist.NSHealthShareUsageDescription).toBe("Walks uses your steps and sleep in the app.");
    expect(plist).not.toHaveProperty("NSHealthUpdateUsageDescription");
    expect(plist.AkanNativeHealth).toEqual({ read: ["steps", "sleep"], write: [] });
    expect(entitlements["com.apple.developer.healthkit"]).toBe(true);
    expect(neededAppId("com.akanjs.walks", entitlements)).toBe("needs the App ID com.akanjs.walks with HealthKit");
    expect(asked).toEqual(["android.permission.health.READ_SLEEP", "android.permission.health.READ_STEPS"]);
  });

  test("writing brings its own text and permissions, and nothing for reading", () => {
    const { plist, asked } = written({ write: ["weight", "workouts"], page });
    expect(plist.NSHealthUpdateUsageDescription).toBe("Walks adds the weight and workouts you record to Health.");
    expect(plist).not.toHaveProperty("NSHealthShareUsageDescription");
    expect(asked).toEqual([
      "android.permission.health.WRITE_DISTANCE",
      "android.permission.health.WRITE_EXERCISE",
      "android.permission.health.WRITE_WEIGHT",
    ]);
  });

  test("the app's own words take the place of the sentence written for it", () => {
    const own = "Walks draws your week from your steps.";
    const { plist } = written({ read: ["steps"], page }, { NSHealthShareUsageDescription: own });
    expect(plist.NSHealthShareUsageDescription).toBe(own);
  });

  test("a text HealthKit would end the app for is refused before the build, wherever the app wrote it", () => {
    const problemsOf = (config: Partial<AkanNativeConfig>) =>
      validateConfig({ health: { read: ["steps"], page }, ...config } as never, { appDir: "/nowhere" }).filter(
        (problem) => problem.includes("letters or more"),
      );
    const textOf = (NSHealthShareUsageDescription: string) => ({
      usageDescriptions: { NSHealthShareUsageDescription },
    });
    for (const short of ["", "Read health", "Read healths.", "걸음 수를 읽어 화면에 보여"])
      expect(problemsOf(textOf(short))).toEqual([expect.stringContaining("NSHealthShareUsageDescription")]);
    for (const fine of ["Read healthss.", "abcdefghijk1", "걸음 수를 읽어 화면에 보여 줌"])
      expect(problemsOf(textOf(fine))).toEqual([]);
    const infoPlist = { NSHealthUpdateUsageDescription: "체중을 적습니다." };
    expect(problemsOf({ native: { ios: { infoPlist } } })).toEqual([
      expect.stringContaining("NSHealthUpdateUsageDescription"),
    ]);
    expect(problemsOf({})).toEqual([]);
  });

  test("Android's permission screens find the page of the app, which no other app can open that way", () => {
    const [activity, ...more] = written({ read: ["steps"], page: "/help?a=1&b=2" }).activity;
    expect(more).toEqual([]);
    expect(activity).toContain('android:permission="android.permission.START_VIEW_PERMISSION_USAGE"');
    expect(activity).toContain('<action android:name="android.intent.action.VIEW_PERMISSION_USAGE" />');
    expect(activity).toContain('<category android:name="android.intent.category.HEALTH_PERMISSIONS" />');
    expect(activity).toContain('<meta-data android:name="page" android:value="/help?a=1&amp;b=2" />');
  });

  test("a build without the page, or with a wrong kind, is refused", () => {
    expect(healthProblems({ read: ["steps"], write: ["weight"], page })).toEqual([]);
    for (const wrong of [undefined, "", "privacy", "//other.example", "https://walks.example/privacy", 1])
      expect(healthProblems({ read: ["steps"], page: wrong as never })).toEqual([
        expect.stringContaining("health.page must be the page of the app"),
      ]);
    expect(healthProblems({ page })).toEqual(["health names nothing: set read, write or both"]);
    expect(healthProblems({ read: ["step" as never], write: ["steps" as never], page })).toEqual([
      'health.read: "step" is not one of steps, heartRate, weight, sleep, workouts',
      'health.write: "steps" is not one of weight, workouts',
    ]);
    expect(healthProblems({ read: "steps" as never, page })).toHaveLength(1);
    expect(healthProblems(true as never)).toHaveLength(1);
    expect(healthProblems(undefined, ["health"])).toEqual([expect.stringContaining("the health plugin needs health:")]);
    expect(unknownConfigKeys({ health: { reads: ["steps"] } })).toHaveLength(1);
    expect(validateConfig({ health: { read: ["steps"] } } as never, { appDir: "/nowhere" })).toEqual(
      expect.arrayContaining([expect.stringContaining("health.page")]),
    );
  });

  test("a new kind needs a new binary on the phones; every other binary keeps its hash", () => {
    const api = (platform: "ios" | "android" | "macos", health?: AkanNativeConfig["health"]) =>
      nativeApi(
        { plugins: [], config: { permissions: {}, deepLinks: { schemes: [] }, health } } as never,
        platform,
        {},
        undefined,
        "0.23.0",
      );
    expect(healthNeeds("ios", undefined)).toEqual([]);
    expect(api("android", { read: ["steps"], write: ["weight"], page }).permissions).toEqual([
      "health read steps",
      "health write weight",
    ]);
    expect(nativeApiHash(api("macos", { read: ["steps"], page }))).toBe(nativeApiHash(api("macos")));
  });
});
