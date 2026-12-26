import type { AkanNativeConfig } from "../config.ts";
import { extensionsOf } from "./extension-needs.ts";
import type { PlistValue } from "./plist.ts";
import type { ResolvedConfig, ResolvedPlugin } from "./project.ts";
import { APP_GROUP, appWidgetInfoPlist } from "./widgets.ts";

const GROUPS = "com.apple.security.application-groups";

type Grouped = Pick<AkanNativeConfig, "appGroup" | "widgets" | "incoming">;

export function appGroupProblems({ appGroup, widgets }: Grouped): string[] {
  if (appGroup === undefined) return [];
  if (typeof appGroup !== "string" || !APP_GROUP.test(appGroup))
    return [`appGroup must look like "group.com.example.app" (got ${JSON.stringify(appGroup)})`];
  return widgets?.appGroup && widgets.appGroup !== appGroup
    ? [`appGroup is ${appGroup} and widgets.appGroup ${widgets.appGroup}: an app has one, so keep appGroup`]
    : [];
}

/** The App Group an iOS app and its extensions share their files through. */
export const appGroupOf = ({ appGroup, widgets }: Grouped, appId: string) =>
  appGroup ?? widgets?.appGroup ?? `group.${appId}`;

export const groupEntitlements = (group: string): Record<string, PlistValue> => ({ [GROUPS]: [group] });

/** `own` with the group among those it lists already. */
export function withGroup(own: Record<string, PlistValue> | undefined, group: string): Record<string, PlistValue> {
  const listed = Array.isArray(own?.[GROUPS]) ? (own[GROUPS] as PlistValue[]) : [];
  return { ...own, [GROUPS]: [...new Set([...listed, group])] };
}

const sharesFiles = ({ widgets, incoming }: Grouped, plugins: ResolvedPlugin[]) =>
  !!widgets || !!incoming?.share || plugins.flatMap(extensionsOf).some(({ appGroup }) => appGroup);

export function appIosEntitlements(
  config: ResolvedConfig,
  appId: string,
  plugins: ResolvedPlugin[] = [],
): Record<string, PlistValue> | undefined {
  const own = config.native?.ios?.entitlements as Record<string, PlistValue> | undefined;
  return sharesFiles(config, plugins) ? withGroup(own, appGroupOf(config, appId)) : own;
}

/** What the app's own Info.plist says of its extensions. */
export const appExtensionEntries = (
  config: ResolvedConfig,
  appId: string,
  plugins: ResolvedPlugin[] = [],
): Record<string, PlistValue> =>
  sharesFiles(config, plugins)
    ? { AkanNativeAppGroup: appGroupOf(config, appId), ...(config.widgets ? appWidgetInfoPlist(config.widgets) : {}) }
    : {};
