import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { extensionInfoPlist } from "../lib/ios-extension-plist.ts";
import { CliError } from "../lib/log.ts";
import { type PlistValue, toPlist } from "../lib/plist.ts";
import { iosAppId } from "../lib/prepare.ts";
import { privacyManifest } from "../lib/privacy.ts";
import type { ResolvedConfig } from "../lib/project.ts";
import { PACKAGE_ROOT } from "../lib/root.ts";
import {
  compileExtension,
  type EmbeddedExtension,
  type ExtensionInput,
  extensionPlistInput,
  type IosExtension,
  signForSimulator,
} from "./ios-extension.ts";

const NOTIFICATIONS_SRC = join(PACKAGE_ROOT, "native", "ios", "Notifications");
const NOTIFICATIONS = { name: "Notifications", module: "AkanNativeNotificationService" } as const;

const drawsSender = (config: ResolvedConfig) => config.push?.ios?.senderPhoto === true;

//? iOS draws a sender's photo only for an app that says it takes messages, in its entitlements and its Info.plist.
export const appSenderEntitlements = (config: ResolvedConfig): Record<string, PlistValue> =>
  drawsSender(config) ? { "com.apple.developer.usernotifications.communication": true } : {};

export const appSenderEntries = (config: ResolvedConfig): Record<string, PlistValue> =>
  drawsSender(config) ? { NSUserActivityTypes: ["INSendMessageIntent"] } : {};

export async function embedNotificationExtension(input: ExtensionInput): Promise<EmbeddedExtension | null> {
  const { ctx } = input;
  if (!drawsSender(ctx.project.config)) return null;
  if (!input.plugins.some(({ plugin }) => plugin.manifest.id === "push"))
    throw new CliError('push.ios.senderPhoto needs the push plugin: add "push" to plugins');
  const profilePath = ctx.ios?.signing?.notificationsProvisioningProfile;
  const extension: IosExtension = {
    ...NOTIFICATIONS,
    bundleId: `${iosAppId(ctx)}.notifications`,
    label: "notification extension",
    entitlements: {},
    ...(profilePath ? { profilePath } : {}),
  };
  const gen = join(input.gen, "notification-extension");
  const obj = join(input.obj, "notification-extension");
  mkdirSync(gen, { recursive: true });
  mkdirSync(obj, { recursive: true });
  const appex = await compileExtension({
    input,
    extension,
    gen,
    obj,
    sources: [...new Bun.Glob("*.swift").scanSync({ cwd: NOTIFICATIONS_SRC, absolute: true })].sort(),
    step: "notification extension",
  });
  writeFileSync(
    join(appex, "Info.plist"),
    toPlist({
      ...extensionInfoPlist(extensionPlistInput(input), extension),
      NSExtension: {
        NSExtensionPointIdentifier: "com.apple.usernotifications.service",
        NSExtensionPrincipalClass: `${NOTIFICATIONS.module}.AkanNotificationService`,
      },
    }),
  );
  writeFileSync(join(appex, "PrivacyInfo.xcprivacy"), toPlist(privacyManifest([])));
  if (!input.device) await signForSimulator(appex);
  return { extension, appex };
}
