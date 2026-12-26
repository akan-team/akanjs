import { existsSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { WidgetsConfig } from "../config.ts";
import { groupEntitlements } from "./app-group.ts";
import type { IosExtension } from "./ios-extension.ts";
import { CliError } from "./log.ts";
import { PACKAGE_ROOT } from "./root.ts";
import { swiftWidgetBundle } from "./widgets.ts";

const WIDGETS_SRC = join(PACKAGE_ROOT, "native", "ios", "Widgets");
const GENERATED = "AkanNativeGeneratedWidgets.swift";
export const WIDGET_MODULE = "AkanNativeWidgets";

const extensionSources = () => [...new Bun.Glob("*.swift").scanSync({ cwd: WIDGETS_SRC, absolute: true })].sort();

/** The extension's sources with a bundle of one of each thing it can hold, for a compile that builds no app. */
export function widgetCheckSources(dir: string): string[] {
  const generated = join(dir, GENERATED);
  const control = { name: "Control", symbol: "lightbulb" };
  writeFileSync(
    generated,
    swiftWidgetBundle({
      kinds: [{ id: "kind", name: "Kind", description: "Kind" }],
      liveActivities: { kinds: ["activity"] },
      controls: [
        { ...control, id: "button" },
        { ...control, id: "toggle", toggle: true },
        { ...control, id: "link", url: "app://link" },
      ],
    }),
  );
  return [...extensionSources(), generated];
}

function widgetImages(widgets: WidgetsConfig, appDir: string): Record<string, string> {
  return Object.fromEntries(
    Object.entries(widgets.images ?? {}).map(([name, path]) => {
      const source = resolve(appDir, path);
      if (!existsSync(source)) throw new CliError(`widgets.images.${name}: ${source} not found`);
      return [`${name}.png`, source];
    }),
  );
}

/** Widgets, controls and Live Activities, which one extension draws. */
export function widgetExtension(
  widgets: WidgetsConfig,
  app: { appGroup: string; appDir: string; pluginIds: ReadonlySet<string> },
): IosExtension {
  if ((widgets.kinds?.length || widgets.controls?.length) && !app.pluginIds.has("widget"))
    throw new CliError('widgets.kinds and widgets.controls need the widget plugin: add "widget" to plugins');
  if (widgets.liveActivities && !app.pluginIds.has("live-activity"))
    throw new CliError('widgets.liveActivities needs the live-activity plugin: add "live-activity" to plugins');
  return {
    id: "widget",
    name: "Widgets",
    module: WIDGET_MODULE,
    suffix: "widgets",
    summary: `${widgets.kinds?.length ?? 0} widget kind(s)${widgets.liveActivities ? " and Live Activities" : ""}`,
    sources: extensionSources(),
    generated: { [GENERATED]: swiftWidgetBundle(widgets) },
    infoPlist: {
      NSExtension: { NSExtensionPointIdentifier: "com.apple.widgetkit-extension" },
      AkanNativeAppGroup: app.appGroup,
    },
    entitlements: groupEntitlements(app.appGroup),
    privacyApis: { UserDefaults: ["1C8F.1"] },
    resources: widgetImages(widgets, app.appDir),
    appIntents: true,
    profileSetting: { key: "widgetsProvisioningProfile", env: "AKAN_NATIVE_IOS_WIDGETS_PROFILE" },
  };
}
