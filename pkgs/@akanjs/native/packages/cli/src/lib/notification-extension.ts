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

/** Whether the build carries the extension: a setting names it, or the app takes pushes. */
export const hasNotificationExtension = ({ push }: Pushed, pluginIds: ReadonlySet<string>) =>
  push?.ios?.senderPhoto === true || (push?.ios?.pictures ?? pluginIds.has("push"));

//? iOS draws a sender's photo only for an app that says it takes messages, in its entitlements and its Info.plist.
export const senderEntitlements = (config: Pushed): Record<string, PlistValue> =>
  drawsSender(config) ? { "com.apple.developer.usernotifications.communication": true } : {};

export const senderEntries = (config: Pushed): Record<string, PlistValue> =>
  drawsSender(config) ? { NSUserActivityTypes: ["INSendMessageIntent"] } : {};

export const notificationExtensionSources = () =>
  [...new Bun.Glob("*.swift").scanSync({ cwd: NOTIFICATIONS_SRC, absolute: true })].sort();

/** What iOS runs for a push before showing it, which puts its picture and its sender's photo on it. */
export function notificationExtension({ push }: Pushed, pluginIds: ReadonlySet<string>): IosExtension {
  const { senderPhoto = false, pictures } = push?.ios ?? {};
  if (!pluginIds.has("push"))
    throw new CliError(
      `push.ios.${senderPhoto ? "senderPhoto" : "pictures"} needs the push plugin: add "push" to plugins`,
    );
  return {
    id: "notification",
    name: "Notifications",
    module: NOTIFICATIONS_MODULE,
    suffix: "notifications",
    summary: senderPhoto ? "a push's picture and its sender's photo" : "a push's picture",
    sources: notificationExtensionSources(),
    generated: {},
    infoPlist: {
      NSExtension: {
        NSExtensionPointIdentifier: "com.apple.usernotifications.service",
        NSExtensionPrincipalClass: `${NOTIFICATIONS_MODULE}.AkanNotificationService`,
      },
      //? The app needs an entitlement for it, and iOS keeps each sender it is told of.
      AkanNativeSenderPhoto: senderPhoto,
    },
    entitlements: {},
    privacyApis: {},
    resources: {},
    appIntents: false,
    ...(senderPhoto || pictures ? {} : { without: "pushes show no picture on an iPhone" }),
  };
}
