import { readFileSync } from "node:fs";
import { groupEntitlements } from "./app-group.ts";
import { type ExtensionNeed, extensionsOf } from "./extension-needs.ts";
import type { IosExtension } from "./ios-extension.ts";
import { CliError } from "./log.ts";
import { expandSources, pluginFile } from "./native-plugins.ts";
import { fillValues } from "./native-values.ts";
import { mergePlist } from "./nativeconfig.ts";
import { NOTIFICATIONS_MODULE } from "./notification-extension.ts";
import type { PlistValue } from "./plist.ts";
import type { ResolvedPlugin } from "./project.ts";

/** What the Objective-C runtime, and so iOS, calls a class of these sources: null where none of them declares it. */
export function runtimeClassName(sources: string[], module: string, name: string): string | null {
  const declared = new RegExp(
    `^\\s*((?:(?:@\\w+(?:\\([^)]*\\))?|public|open|internal|final|nonisolated)\\s+)*)class\\s+${name}\\b`,
    "m",
  );
  for (const source of sources) {
    const code = readFileSync(source, "utf8").replace(/\/\/.*|\/\*[\s\S]*?\*\//g, "");
    const found = declared.exec(code);
    if (found) return /@objc\((\w+)\)/.exec(found[1] ?? "")?.[1] ?? `${module}.${name}`;
  }
  return null;
}

function pluginExtension(plugin: ResolvedPlugin, need: ExtensionNeed, appGroup: string): IosExtension {
  const { name, suffix, point, principalClass, privacyApis = {}, resources = {} } = need;
  const who = `plugin ${plugin.manifest.id}`;
  const module = `${name}Extension`;
  const sources = expandSources(plugin, need.sources);
  const runtimeName = runtimeClassName(sources, module, principalClass);
  if (!runtimeName)
    throw new CliError(`${who}: no source of the ${name} extension declares its principalClass ${principalClass}`);
  const joined = (values: Record<string, PlistValue>, own: Record<string, PlistValue> = {}) =>
    mergePlist([
      { who: "akan-native", values },
      { who: `the ${name} extension of ${who}`, values: own },
    ]);
  return {
    id: suffix,
    name,
    module,
    suffix,
    summary: `${name} of ${who}`,
    sources,
    generated: {},
    frameworks: need.frameworks,
    infoPlist: joined(
      {
        NSExtension: { NSExtensionPointIdentifier: point, NSExtensionPrincipalClass: runtimeName },
        ...(need.appGroup ? { AkanNativeAppGroup: appGroup } : {}),
      },
      need.infoPlist,
    ),
    entitlements: joined(need.appGroup ? groupEntitlements(appGroup) : {}, need.entitlements),
    privacyApis,
    resources: Object.fromEntries(
      Object.entries(resources).map(([place, file]) => [place, pluginFile(plugin, file, "resource")]),
    ),
    appIntents: false,
  };
}

/** The extensions the app's plugins bring. Without `values` (a plugin compiled alone) their placeholders stay. */
export const pluginExtensions = (
  plugins: ResolvedPlugin[],
  appGroup: string,
  values?: Record<string, string>,
): IosExtension[] =>
  plugins.flatMap((plugin) =>
    extensionsOf(plugin).map((need) => {
      const { infoPlist = {}, entitlements = {} } = need;
      const texts = { infoPlist, entitlements };
      const filled = values ? fillValues(texts, values, `plugin ${plugin.manifest.id}`) : texts;
      return pluginExtension(plugin, { ...need, ...filled }, appGroup);
    }),
  );

const pointOf = ({ infoPlist: { NSExtension: extension } }: IosExtension) =>
  (extension as Record<string, PlistValue> | undefined)?.NSExtensionPointIdentifier;

/**
 * The same list; two that would take each other's bundle or App ID, or of which iOS runs only one, stop the build. So
 * does one with the bundle id of the debug app.
 */
export function withoutClashes(extensions: IosExtension[], app: { id: string; debugSuffix?: string }): IosExtension[] {
  const debugApps = extensions.flatMap(({ suffix, summary }) =>
    `.${suffix}`.toLowerCase() === app.debugSuffix?.toLowerCase()
      ? `the suffix ${suffix} makes ${app.id}.${suffix}, the id of the debug app: change the extension's suffix, or ios.debugAppIdSuffix (${summary})`
      : [],
  );
  const pairs = extensions.flatMap((extension, index) =>
    extensions.slice(0, index).flatMap((other) => {
      const same = (["name", "suffix", "id"] as const).find(
        (key) => extension[key].toLowerCase() === other[key].toLowerCase(),
      );
      const both = `${other.summary}, and ${extension.summary}`;
      if (same) return `the ${same === "name" ? "name" : "suffix"} ${extension[same]} twice: ${both}`;
      const point = pointOf(extension);
      if (point !== "com.apple.usernotifications.service" || point !== pointOf(other)) return [];
      const isOurs = [extension, other].some(({ module }) => module === NOTIFICATIONS_MODULE);
      return `two notification services, of which iOS runs one: ${both}${isOurs ? "; for the plugin's own, set push.ios.pictures to false and leave push.ios.senderPhoto out" : ""}`;
    }),
  );
  const problems = [...debugApps, ...pairs];
  if (problems.length) throw new CliError(`the app's iOS extensions clash:\n  - ${problems.join("\n  - ")}`);
  return extensions;
}
