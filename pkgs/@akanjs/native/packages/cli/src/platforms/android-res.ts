import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ShortcutConfig } from "../config.ts";
import { type AndroidShortcutsInput, writeAndroidShortcuts } from "../lib/android-shortcuts.ts";
import { writeAndroidWidgets } from "../lib/android-widgets.ts";
import { healthActivity } from "../lib/health.ts";
import { androidIncoming, androidShareTypes } from "../lib/incoming.ts";
import { localServicesMeta } from "../lib/local-network.ts";
import { log } from "../lib/log.ts";
import { type NativePlugin, pluginFile } from "../lib/native-plugins.ts";
import type { AndroidManifest, ResolvedConfig } from "../lib/project.ts";
import { writeAndroidSounds } from "../lib/sounds.ts";

export interface PluginResourcesInput {
  res: string;
  kotlin: string;
  dev: boolean;
  config: ResolvedConfig;
  plugins: NativePlugin<AndroidManifest>[];
  shortcuts: Omit<AndroidShortcutsInput, "res" | "locales" | "shareTypes"> & { entries: readonly ShortcutConfig[] };
}

const ACTIVITY_KINDS_META = "com.akanjs.activity.kinds";

const DEV_NETWORK_SECURITY = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
    <domain-config cleartextTrafficPermitted="true">
        <domain includeSubdomains="false">localhost</domain>
        <domain includeSubdomains="false">127.0.0.1</domain>
        <domain includeSubdomains="false">10.0.2.2</domain>
    </domain-config>
</network-security-config>
`;

export function writePluginResources({ res, kotlin, dev, config, plugins, shortcuts }: PluginResourcesInput): {
  application: string[];
  activity: string[];
} {
  if (dev) {
    // Dev builds may use plain http to the Mac (akan-native update serve, local APIs): only these hosts.
    // Android blocks cleartext by default; release builds keep that.
    mkdirSync(join(res, "xml"), { recursive: true });
    writeFileSync(join(res, "xml", "akan_native_network_security.xml"), DEV_NETWORK_SECURITY);
  }
  for (const { plugin, native } of plugins)
    if (native.res) cpSync(pluginFile(plugin, native.res, "android.res"), res, { recursive: true });
  const has = (id: string) => plugins.some(({ plugin }) => plugin.manifest.id === id);
  const kinds = config.widgets?.kinds ?? [];
  const activities = config.widgets?.liveActivities?.kinds ?? [];
  const taken = has("incoming") ? config.incoming : undefined;
  const incoming = androidIncoming(taken);
  const shareTypes = taken?.share ? androidShareTypes(taken.share) : [];
  if (config.incoming && !has("incoming")) log.warn("incoming is set, but the incoming plugin is not in plugins");
  return {
    application: [
      ...(kinds.length && has("widget") ? writeAndroidWidgets(res, kotlin, kinds) : []),
      ...(activities.length && has("live-activity")
        ? [`<meta-data android:name="${ACTIVITY_KINDS_META}" android:value="${activities.join(",")}" />`]
        : []),
      ...localServicesMeta(config.localNetwork),
      ...writeAndroidSounds(config, shortcuts.appDir, res),
      ...healthActivity(config.health),
      ...incoming.application,
    ],
    activity: [
      ...incoming.activity,
      ...writeAndroidShortcuts(shortcuts.entries, { ...shortcuts, res, locales: config.app.locales, shareTypes }),
    ],
  };
}
