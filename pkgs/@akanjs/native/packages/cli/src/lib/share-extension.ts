import { join } from "node:path";
import type { IncomingShareConfig } from "../config.ts";
import { groupEntitlements } from "./app-group.ts";
import { shareRules } from "./incoming.ts";
import type { IosExtension } from "./ios-extension.ts";
import { PACKAGE_ROOT } from "./root.ts";

const SHARE_SRC = join(PACKAGE_ROOT, "native", "ios", "Share");
const INCOMING_SRC = join(PACKAGE_ROOT, "plugins", "incoming", "ios");
export const SHARE_MODULE = "AkanNativeShare";

/** The extension's sources with the two of the incoming plugin both processes compile. */
export const shareExtensionSources = () => [
  ...["IncomingInbox.swift", "SharedText.swift"].map((file) => join(INCOMING_SRC, file)),
  ...[...new Bun.Glob("*.swift").scanSync({ cwd: SHARE_SRC, absolute: true })].sort(),
];

const FAMILIES: Record<string, string> = {
  image: "public.image",
  video: "public.movie",
  audio: "public.audio",
  text: "public.text",
  font: "public.font",
};
//? The system finds the app by these names and knows no MIME type here. One that is missing falls back to its family,
//? and the extension, which does know them, leaves out what the app does not take.
const TYPES: Record<string, string> = {
  "application/epub+zip": "org.idpf.epub-container",
  "application/gzip": "org.gnu.gnu-zip-archive",
  "application/json": "public.json",
  "application/msword": "com.microsoft.word.doc",
  "application/pdf": "com.adobe.pdf",
  "application/rtf": "public.rtf",
  "application/vnd.ms-excel": "com.microsoft.excel.xls",
  "application/vnd.ms-powerpoint": "com.microsoft.powerpoint.ppt",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation":
    "org.openxmlformats.presentationml.presentation",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "org.openxmlformats.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    "org.openxmlformats.wordprocessingml.document",
  "application/xml": "public.xml",
  "application/zip": "public.zip-archive",
  "audio/mp4": "public.mpeg-4-audio",
  "audio/mpeg": "public.mp3",
  "audio/wav": "com.microsoft.waveform-audio",
  "image/gif": "com.compuserve.gif",
  "image/heic": "public.heic",
  "image/jpeg": "public.jpeg",
  "image/png": "public.png",
  "image/svg+xml": "public.svg-image",
  "image/tiff": "public.tiff",
  "image/webp": "org.webmproject.webp",
  "text/calendar": "com.apple.ical.ics",
  "text/csv": "public.comma-separated-values-text",
  "text/html": "public.html",
  "text/plain": "public.plain-text",
  "text/vcard": "public.vcard",
  "video/mp4": "public.mpeg-4",
  "video/quicktime": "com.apple.quicktime-movie",
};

const typeOf = (mime: string) => TYPES[mime] ?? FAMILIES[mime.split("/")[0] ?? ""] ?? "public.data";

/** The predicate by which iOS offers the app: at least one part of the share is something it takes. */
export function shareActivationRule(share: IncomingShareConfig): string {
  const conforms = (type: string) => `ANY $part.registeredTypeIdentifiers UTI-CONFORMS-TO "${type}"`;
  const wanted = [
    ...(share.text || share.links ? [conforms("public.plain-text")] : []),
    //? A file's own address is a public.url too.
    ...(share.links ? [`(${conforms("public.url")} AND NOT (${conforms("public.file-url")}))`] : []),
    ...new Set((share.files ?? []).map((mime) => conforms(typeOf(mime)))),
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
