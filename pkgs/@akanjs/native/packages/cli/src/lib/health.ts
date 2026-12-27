// health (docs/plugins.md health): the kinds of health data an app reads and writes, and the page that says why.

import type { Platform } from "../../../core/src/boot.ts";
import { isAppPath } from "../../../core/src/shortcuts.ts";
import type { HealthConfig, HealthReadType, HealthWriteType } from "../config.ts";
import { escapeXml } from "./xml.ts";

/** What the plugin reads the kinds from on iOS: HealthPlugin.swift. Android has them as the app's permissions. */
const TYPES_KEY = "AkanNativeHealth";
/** HealthPageActivity.kt. */
const PAGE_ACTIVITY = "com.akanjs.plugins.health.HealthPageActivity";

const READS: Record<HealthReadType, { words: string; android: string[] }> = {
  steps: { words: "steps", android: ["READ_STEPS"] },
  heartRate: { words: "heart rate", android: ["READ_HEART_RATE"] },
  weight: { words: "weight", android: ["READ_WEIGHT"] },
  sleep: { words: "sleep", android: ["READ_SLEEP"] },
  workouts: { words: "workouts", android: ["READ_EXERCISE", "READ_DISTANCE"] },
};
const WRITES: Record<HealthWriteType, { words: string; android: string[] }> = {
  weight: { words: "weight", android: ["WRITE_WEIGHT"] },
  workouts: { words: "workouts", android: ["WRITE_EXERCISE", "WRITE_DISTANCE"] },
};

function typeProblems(key: "read" | "write", types: unknown, known: string[]): string[] {
  if (types === undefined) return [];
  if (!Array.isArray(types)) return [`health.${key} must be a list of ${known.join(", ")}`];
  return types
    .filter((type) => !known.includes(type))
    .map((type) => `health.${key}: ${JSON.stringify(type)} is not one of ${known.join(", ")}`);
}

/** HealthKit ends the app that asks with fewer letters and digits in its text; spaces and signs do not count. */
const SHORTEST_TEXT = 12;

/** `texts`: what the app writes into its Info.plist in place of the sentences below. */
export const healthTextProblems = (texts: Record<string, unknown>): string[] =>
  ["NSHealthShareUsageDescription", "NSHealthUpdateUsageDescription"]
    .filter(
      (key) => texts[key] !== undefined && (String(texts[key]).match(/[\p{L}\p{N}]/gu) ?? []).length < SHORTEST_TEXT,
    )
    .map(
      (key) => `${key} must have ${SHORTEST_TEXT} letters or more: HealthKit ends an app that asks with a shorter text`,
    );

export function healthProblems(config: HealthConfig | undefined, plugins: readonly unknown[] = []): string[] {
  if (config === undefined)
    return plugins.includes("health")
      ? ['the health plugin needs health: { read: ["steps"], page: "/privacy" }, what the app reads and writes']
      : [];
  if (!config || typeof config !== "object" || Array.isArray(config))
    return ['health must be an object like { read: ["steps"], page: "/privacy" }'];
  const problems = [
    ...typeProblems("read", config.read, Object.keys(READS)),
    ...typeProblems("write", config.write, Object.keys(WRITES)),
  ];
  if (!problems.length && !config.read?.length && !config.write?.length)
    problems.push("health names nothing: set read, write or both");
  if (!isAppPath(config.page))
    problems.push(
      'health.page must be the page of the app that says why it uses health data, such as "/privacy": Android opens it from its permission screens and allows nothing without',
    );
  return problems;
}

const listed = (types: { words: string }[]) =>
  new Intl.ListFormat("en", { type: "conjunction" }).format(types.map(({ words }) => words));

export function healthPlist(
  config: HealthConfig | undefined,
  appName: string,
): Record<string, string | Record<string, string[]>> {
  if (!config) return {};
  const { read = [], write = [] } = config;
  return {
    ...(read.length
      ? { NSHealthShareUsageDescription: `${appName} uses your ${listed(read.map((type) => READS[type]))} in the app.` }
      : {}),
    ...(write.length
      ? {
          NSHealthUpdateUsageDescription: `${appName} adds the ${listed(write.map((type) => WRITES[type]))} you record to Health.`,
        }
      : {}),
    [TYPES_KEY]: { read, write },
  };
}

export const healthPermissions = ({ read = [], write = [] }: Partial<HealthConfig> = {}): string[] =>
  [...read.map((type) => READS[type]), ...write.map((type) => WRITES[type])].flatMap(({ android }) =>
    android.map((name) => `android.permission.health.${name}`),
  );

/** Android grants no health permission to an app without an activity for this action. Only the system can start it. */
export const healthActivity = (config: HealthConfig | undefined): string[] =>
  config
    ? [
        `<activity android:name="${PAGE_ACTIVITY}" android:exported="true" android:permission="android.permission.START_VIEW_PERMISSION_USAGE" android:taskAffinity="" android:excludeFromRecents="true" android:noHistory="true" android:theme="@android:style/Theme.NoDisplay">
            <intent-filter>
                <action android:name="android.intent.action.VIEW_PERMISSION_USAGE" />
                <category android:name="android.intent.category.HEALTH_PERMISSIONS" />
            </intent-filter>
            <meta-data android:name="page" android:value="${escapeXml(config.page)}" />
        </activity>`,
      ]
    : [];

/** An update of the page alone cannot bring a kind the installed app does not declare. */
export const healthNeeds = (platform: Platform, { read = [], write = [] }: Partial<HealthConfig> = {}): string[] =>
  platform === "ios" || platform === "android"
    ? [...read.map((type) => `health read ${type}`), ...write.map((type) => `health write ${type}`)]
    : [];

/** @internal What the stores ask of an app that names health data. */
export const HEALTH_DUTIES: Record<"ios" | "android", string> = {
  ios: "App Review (5.1.1, 5.1.3) wants a privacy policy in the app and in App Store Connect that says which health data the app takes and what for, and refuses an app that uses it for advertising.",
  android:
    "Play Console > App content > Health apps asks for a declaration: what the app does with each kind of health data. The store page needs the privacy policy the app shows on health.page, and Google allows no use of the data for advertising.",
};
