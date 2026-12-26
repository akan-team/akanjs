import type { AkanNativeConfig } from "../config.ts";
import type { PlistValue } from "./plist.ts";
import type { ResolvedConfig } from "./project.ts";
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

const hasExtension = ({ widgets, incoming }: Grouped) => !!widgets || !!incoming?.share;

export function appIosEntitlements(config: ResolvedConfig, appId: string): Record<string, PlistValue> | undefined {
  const own = config.native?.ios?.entitlements as Record<string, PlistValue> | undefined;
  if (!hasExtension(config)) return own;
  const listed = Array.isArray(own?.[GROUPS]) ? (own[GROUPS] as PlistValue[]) : [];
  return { ...own, [GROUPS]: [...new Set([...listed, appGroupOf(config, appId)])] };
}

/** What the app's own Info.plist says of its extensions. */
export const appExtensionEntries = (config: ResolvedConfig, appId: string): Record<string, PlistValue> =>
  hasExtension(config)
    ? { AkanNativeAppGroup: appGroupOf(config, appId), ...(config.widgets ? appWidgetInfoPlist(config.widgets) : {}) }
    : {};
