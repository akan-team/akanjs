import { join } from "node:path";
import type { IncomingShareConfig } from "../config.ts";
import { groupEntitlements } from "./app-group.ts";
import { shareRules } from "./incoming.ts";
import type { IosExtension } from "./ios-extension.ts";
import { PACKAGE_ROOT } from "./root.ts";
import { appleType } from "./uti.ts";

type ShareOs = "ios" | "macos";

const sourcesOf = (os: ShareOs) => join(PACKAGE_ROOT, "native", os, "Share");
const INCOMING_SRC = join(PACKAGE_ROOT, "plugins", "incoming", "ios");
const SCREEN = "AkanShareController.swift";
export const SHARE_MODULE = "AkanNativeShare";

/** The extension's sources with the two of the incoming plugin both processes compile; the screen is each system's own. */
export const shareExtensionSources = (os: ShareOs = "ios") => [
  ...["IncomingInbox.swift", "SharedText.swift"].map((file) => join(INCOMING_SRC, file)),
  ...[...new Bun.Glob("*.swift").scanSync({ cwd: sourcesOf("ios") })]
    .sort()
    .map((file) => join(sourcesOf(file === SCREEN ? os : "ios"), file)),
];

/** The predicate by which the system offers the app: at least one part of the share is something it takes. */
export function shareActivationRule(share: IncomingShareConfig, os: ShareOs = "ios"): string {
  const conforms = (type: string) => `ANY $part.registeredTypeIdentifiers UTI-CONFORMS-TO "${type}"`;
  //? A file's own address is a public.url too, and the Finder shares a text file as a text with its address.
  const noFile = `NOT (${conforms("public.file-url")})`;
  const words =
    os === "macos"
      ? `((${conforms("public.plain-text")} OR ${conforms("public.rtf")}) AND ${noFile})`
      : conforms("public.plain-text");
  const wanted = [
    ...(share.text || share.links ? [words] : []),
    ...(share.links ? [`(${conforms("public.url")} AND ${noFile})`] : []),
    ...new Set((share.files ?? []).map((mime) => conforms(appleType(mime)))),
  ];
  return `SUBQUERY(extensionItems, $item, SUBQUERY($item.attachments, $part, ${wanted.join(" OR ")}).@count >= 1).@count >= 1`;
}

/** Apple's template gives an extension of a Mac these two, whether or not the app itself is in the sandbox. */
const MAC_RIGHTS = {
  "com.apple.security.app-sandbox": true,
  "com.apple.security.files.user-selected.read-only": true,
};

/** The app's place in the share sheet, which keeps what is shared until the app is opened. */
export const shareExtension = (share: IncomingShareConfig, appGroup: string, os: ShareOs = "ios"): IosExtension => ({
  id: "share",
  name: "Share",
  module: SHARE_MODULE,
  suffix: "share",
  summary: "the app's place in the share sheet",
  sources: shareExtensionSources(os),
  generated: {},
  infoPlist: {
    NSExtension: {
      NSExtensionPointIdentifier: "com.apple.share-services",
      NSExtensionPrincipalClass: "AkanShareController",
      NSExtensionAttributes: { NSExtensionActivationRule: shareActivationRule(share, os) },
    },
    AkanNativeAppGroup: appGroup,
    AkanNativeShare: { ...shareRules(share) },
  },
  entitlements: { ...(os === "macos" ? MAC_RIGHTS : {}), ...groupEntitlements(appGroup) },
  privacyApis: { DiskSpace: ["E174.1"], FileTimestamp: ["C617.1"] },
  resources: {},
  appIntents: false,
});
