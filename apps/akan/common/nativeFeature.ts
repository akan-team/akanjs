import { nativeIdleCalls, nativeLimits, nativeOwnCalls, type NativeState } from "./nativeLimit";
import { type NativePlatform, nativeSupport } from "./nativeSupport";

export const nativePlatforms: { key: NativePlatform; en: string; ko: string }[] = [
  { key: "ios", en: "iPhone", ko: "iPhone" },
  { key: "android", en: "Android", ko: "Android" },
  { key: "macos", en: "macOS", ko: "macOS" },
  { key: "windows", en: "Windows", ko: "Windows" },
  { key: "linux", en: "Linux", ko: "Linux" },
  { key: "web", en: "Browser", ko: "브라우저" },
];

export interface NativePlatformState {
  platform: NativePlatform;
  state: NativeState;
  reason: { en: string; ko: string } | null;
}

export const nativePlatformsOf = (id: string, kind: "methods" | "events", name: string) => {
  const idle = nativeIdleCalls[id]?.[name] ?? [];
  return nativeSupport[id]?.[kind][name]?.filter((platform) => !idle.includes(platform));
};

/** Whether a page there can call the plugin at all, as against a hook that takes another way. */
export const isNativeCallable = (id: string, platform: NativePlatform) => {
  const { methods = {}, events = {} } = nativeSupport[id] ?? {};
  return [...Object.values(methods), ...Object.values(events)].some((on) => on.includes(platform));
};

const listOf = (names: string[]) => names.map((name) => `\`${name}\``).join(", ");

const reasonOf = (there: string[], missing: string[]) =>
  there.length < missing.length
    ? { en: `only ${listOf(there)}`, ko: `${listOf(there)}만 있습니다` }
    : { en: `without ${listOf(missing)}`, ko: `${listOf(missing)}가 없습니다` };

export const nativeStatesOf = (id: string): NativePlatformState[] => {
  const calls = (["methods", "events"] as const).flatMap((kind) =>
    Object.keys(nativeSupport[id]?.[kind] ?? {}).map((name): [string, NativePlatform[]] => [
      name,
      nativePlatformsOf(id, kind, name) ?? [],
    ]),
  );
  return nativePlatforms.map(({ key: platform }): NativePlatformState => {
    const limit = nativeLimits[id]?.find(({ platforms }) => platforms.includes(platform));
    if (limit) return { platform, state: limit.state, reason: { en: limit.en, ko: limit.ko } };
    const there = calls.filter(([, on]) => on.includes(platform)).map(([name]) => name);
    if (!there.length) return { platform, state: "none", reason: null };
    const missing = calls
      .filter(([name, on]) => !on.includes(platform) && !nativeOwnCalls[id]?.includes(name))
      .map(([name]) => name);
    if (!missing.length) return { platform, state: "full", reason: null };
    return { platform, state: "partly", reason: reasonOf(there, missing) };
  });
};

export const nativeImportOf = (id: string) =>
  `import { ${nativeSupport[id]?.name ?? id} } from "akanjs/client/native/${id}";`;

export const nativeSetupOf = (id: string) => {
  const setup = nativeSupport[id]?.setup;
  if (!setup || setup.by === "always" || setup.by === "file") return null;
  if (setup.by !== "setting") return `native: { ${setup.by}: ["${setup.name}"] }`;
  return `native: ${setup.name.split(".").reduceRight((inner, key) => `{ ${key}: ${inner} }`, "…")}`;
};

export const nativeSetupNoteOf = (id: string) => {
  const setup = nativeSupport[id]?.setup;
  return setup?.by === "file"
    ? {
        en: `Nothing to write: the file \`${setup.name}\` beside it brings the feature.`,
        ko: `적을 것이 없습니다. 옆에 \`${setup.name}\` 파일을 두면 들어갑니다.`,
      }
    : { en: "Nothing to write: every app has it.", ko: "적을 것이 없습니다. 모든 앱에 있습니다." };
};
