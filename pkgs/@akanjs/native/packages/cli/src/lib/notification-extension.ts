import { join } from "node:path";
import type { IosExtension } from "./ios-extension.ts";
import { CliError } from "./log.ts";
import type { PlistValue } from "./plist.ts";
import type { ResolvedConfig } from "./project.ts";
import { PACKAGE_ROOT } from "./root.ts";

const NOTIFICATIONS_SRC = join(PACKAGE_ROOT, "native", "ios", "Notifications");
export const NOTIFICATIONS_MODULE = "AkanNativeNotificationService";

type Pushed = Pick<ResolvedConfig, "push">;

export const drawsSender = ({ push }: Pushed) => push?.ios?.senderPhoto === true;

//? iOS draws a sender's photo only for an app that says it takes messages, in its entitlements and its Info.plist.
export const senderEntitlements = (config: Pushed): Record<string, PlistValue> =>
  drawsSender(config) ? { "com.apple.developer.usernotifications.communication": true } : {};

export const senderEntries = (config: Pushed): Record<string, PlistValue> =>
  drawsSender(config) ? { NSUserActivityTypes: ["INSendMessageIntent"] } : {};

export const notificationExtensionSources = () =>
  [...new Bun.Glob("*.swift").scanSync({ cwd: NOTIFICATIONS_SRC, absolute: true })].sort();

/** What iOS runs for a push before showing it, which puts the sender's photo on it. */
export function notificationExtension(pluginIds: ReadonlySet<string>): IosExtension {
  if (!pluginIds.has("push"))
    throw new CliError('push.ios.senderPhoto needs the push plugin: add "push" to plugins');
  return {
    id: "notification",
    name: "Notifications",
    module: NOTIFICATIONS_MODULE,
    suffix: "notifications",
    summary: "the sender's photo on a push",
    sources: notificationExtensionSources(),
    generated: {},
    infoPlist: {
      NSExtension: {
        NSExtensionPointIdentifier: "com.apple.usernotifications.service",
        NSExtensionPrincipalClass: `${NOTIFICATIONS_MODULE}.AkanNotificationService`,
      },
    },
    entitlements: {},
    privacyApis: {},
    resources: {},
    appIntents: false,
  };
}
