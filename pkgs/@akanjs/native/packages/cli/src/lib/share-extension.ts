import { join } from "node:path";
import type { IncomingShareConfig } from "../config.ts";
import { groupEntitlements } from "./app-group.ts";
import { shareRules } from "./incoming.ts";
import type { IosExtension } from "./ios-extension.ts";
import { PACKAGE_ROOT } from "./root.ts";
import { appleType } from "./uti.ts";

const SHARE_SRC = join(PACKAGE_ROOT, "native", "ios", "Share");
const INCOMING_SRC = join(PACKAGE_ROOT, "plugins", "incoming", "ios");
export const SHARE_MODULE = "AkanNativeShare";

/** The extension's sources with the two of the incoming plugin both processes compile. */
export const shareExtensionSources = () => [
  ...["IncomingInbox.swift", "SharedText.swift"].map((file) => join(INCOMING_SRC, file)),
  ...[...new Bun.Glob("*.swift").scanSync({ cwd: SHARE_SRC, absolute: true })].sort(),
];

/** The predicate by which iOS offers the app: at least one part of the share is something it takes. */
export function shareActivationRule(share: IncomingShareConfig): string {
  const conforms = (type: string) => `ANY $part.registeredTypeIdentifiers UTI-CONFORMS-TO "${type}"`;
  const wanted = [
    ...(share.text || share.links ? [conforms("public.plain-text")] : []),
    //? A file's own address is a public.url too.
    ...(share.links ? [`(${conforms("public.url")} AND NOT (${conforms("public.file-url")}))`] : []),
    ...new Set((share.files ?? []).map((mime) => conforms(appleType(mime)))),
  ];
  return `SUBQUERY(extensionItems, $item, SUBQUERY($item.attachments, $part, ${wanted.join(" OR ")}).@count >= 1).@count >= 1`;
}

/** The app's place in the share sheet, which keeps what is shared until the app is opened. */
export const shareExtension = (share: IncomingShareConfig, appGroup: string): IosExtension => ({
  id: "share",
  name: "Share",
  module: SHARE_MODULE,
  suffix: "share",
  summary: "the app's place in the share sheet",
  sources: shareExtensionSources(),
  generated: {},
  infoPlist: {
    NSExtension: {
      NSExtensionPointIdentifier: "com.apple.share-services",
      NSExtensionPrincipalClass: "AkanShareController",
      NSExtensionAttributes: { NSExtensionActivationRule: shareActivationRule(share) },
    },
    AkanNativeAppGroup: appGroup,
    AkanNativeShare: { ...shareRules(share) },
  },
  entitlements: groupEntitlements(appGroup),
  privacyApis: { DiskSpace: ["E174.1"], FileTimestamp: ["C617.1"] },
  resources: {},
  appIntents: false,
});
