import type { BrowserVersions } from "@akanjs/devkit/frontendBuild/browserFloor";

export interface BuiltIn {
  /** `Owner.member`, the owner as TypeScript's library names it, or a global's name alone. */
  name: string;
  since: BrowserVersions;
  /** Reading it already gives a wrong answer where it is missing; any other member fails only when it is called. */
  isRead?: boolean;
  /** No page file's own object has a member of this name, so it is taken for the built-in on a value of unknown type. */
  isDistinct?: boolean;
}

const never = Number.POSITIVE_INFINITY;
const group = (
  [chrome, safari, firefox]: [chrome: number, safari: number, firefox: number],
  names: string,
  kind: Pick<BuiltIn, "isRead" | "isDistinct"> = {},
): BuiltIn[] => names.split(" ").map((name) => ({ name, since: { chrome, safari, firefox }, ...kind }));
const isDistinct = true;
const isRead = true;

export const iteratorHelpers = "drop every filter find flatMap forEach map reduce some take toArray".split(" ");

/**
 * Built-ins newer than some browser of the last years, by the release each browser has them in, as MDN's compatibility
 * data gives it. A row stays when the floor passes it. What a page can only meet behind a permission or a chosen
 * engine (WebGPU, WebXR, MIDI) is left out.
 */
export const newerBuiltIns: BuiltIn[] = [
  ...group([122, 18.4, 131], `Iterator Iterator.from ${iteratorHelpers.map((name) => `Iterator.${name}`).join(" ")}`),
  ...group([146, 26.4, 147], "Iterator.concat"),
  ...group([119, 17.4, 121], "Promise.withResolvers"),
  ...group([128, 18.2, 134], "Promise.try"),
  ...group([117, 17.4, 119], "Object.groupBy Map.groupBy"),
  ...group([121, 16.4, 115], "Array.fromAsync"),
  ...group([122, 17, 127], "Set.union Set.intersection Set.difference"),
  ...group([122, 17, 127], "Set.symmetricDifference Set.isSubsetOf Set.isSupersetOf Set.isDisjointFrom", {
    isDistinct,
  }),
  ...group([145, 26.2, 144], "WeakMap.getOrInsert WeakMap.getOrInsertComputed", { isDistinct }),
  ...group([145, 26.2, 144], "Map.getOrInsert Map.getOrInsertComputed", { isDistinct }),
  ...group([114, 17.4, 122], "ArrayBuffer.transfer"),
  ...group([114, 17.4, 122], "ArrayBuffer.transferToFixedLength", { isDistinct }),
  ...group([140, 18.2, 133], "Uint8Array.fromBase64 Uint8Array.fromHex Uint8Array.toBase64 Uint8Array.toHex"),
  ...group([140, 18.2, 133], "Uint8Array.setFromBase64 Uint8Array.setFromHex", { isDistinct }),
  ...group([135, 18.2, 129], "Float16Array Math.f16round"),
  ...group([135, 18.2, 129], "DataView.getFloat16 DataView.setFloat16", { isDistinct }),
  ...group([147, 26.2, 137], "Math.sumPrecise"),
  ...group([136, 18.2, 134], "RegExp.escape"),
  ...group([134, never, 138], "Error.isError"),
  ...group([3, 17.2, 138], "Error.captureStackTrace"),
  ...group([114, 18.4, 135], "JSON.rawJSON JSON.isRawJSON"),
  ...group([90, 16.4, 145], "Atomics.waitAsync"),
  ...group([129, 16.4, 136], "Intl.DurationFormat"),
  ...group([144, 27.3, 139], "Temporal"),
  ...group([144, 27.3, 139], "Date.toTemporalInstant", { isDistinct }),
  ...group([134, 27.3, 141], "DisposableStack AsyncDisposableStack SuppressedError"),

  ...group([116, 17.4, 124], "AbortSignal.any"),
  ...group([120, 17, 115], "URL.canParse"),
  ...group([126, 18, 126], "URL.parse"),
  ...group([113, 17, 112], "URLSearchParams.size", { isRead }),
  ...group([95, 26, 142], "URLPattern"),
  ...group([113, 17, 112], "Headers.getSetCookie", { isDistinct }),
  ...group([132, 18, 128], "Body.bytes"),
  ...group([144, 18, 128], "Blob.bytes"),
  ...group([never, 27, 117], "ReadableStream.from"),
  ...group([124, 27, 110], "ReadableStream.values"),
  ...group([105, 17.4, 106], "Element.checkVisibility", { isDistinct }),
  ...group([66, 16.4, 161], "Element.computedStyleMap", { isDistinct }),
  ...group([125, 18, 128], "Element.getHTML", { isDistinct }),
  ...group([124, 26, 123], "Element.setHTMLUnsafe", { isDistinct }),
  ...group([133, never, 144], "Element.moveBefore Document.moveBefore DocumentFragment.moveBefore", { isDistinct }),
  ...group([124, 26, 128], "Document.parseHTMLUnsafe"),
  ...group([111, 18, 144], "Document.startViewTransition", { isDistinct }),
  ...group([128, 26.2, 20], "Document.caretPositionFromPoint", { isDistinct }),
  ...group([4, 5, 150], "Document.caretRangeFromPoint", { isDistinct }),
  ...group([119, 11.1, 65], "Document.hasStorageAccess Document.requestStorageAccess", { isDistinct }),
  ...group([137, 17, 142], "Selection.getComposedRanges", { isDistinct }),
  ...group([114, 17, 125], "HTMLElement.showPopover HTMLElement.hidePopover HTMLElement.togglePopover", {
    isDistinct,
  }),
  ...group([134, 18.4, 139], "HTMLDialogElement.requestClose", { isDistinct }),
  ...group([121, never, 122], "HTMLSelectElement.showPicker"),
  ...group([83, 15.4, 132], "HTMLVideoElement.requestVideoFrameCallback", { isDistinct }),
  ...group([69, 13.1, 153], "HTMLVideoElement.requestPictureInPicture", { isDistinct }),
  ...group([86, 26, 111], "FileSystemFileHandle.createWritable", { isDistinct }),
  ...group([86, never, never], "showOpenFilePicker showSaveFilePicker showDirectoryPicker", { isDistinct }),
  ...group([121, 18.4, 127], "ClipboardItem.supports"),
  ...group([128, 12.1, never], "Navigator.share"),
  ...group([128, 14, never], "Navigator.canShare", { isDistinct }),
  ...group([32, never, never], "Navigator.vibrate"),
  ...group([38, never, never], "Navigator.getBattery", { isDistinct }),
  ...group([81, 17, never], "Navigator.setAppBadge Navigator.clearAppBadge", { isDistinct }),
  ...group([38, never, 144], "ScreenOrientation.lock"),
  ...group([47, never, 55], "requestIdleCallback cancelIdleCallback"),
  ...group([102, 26.2, 147], "navigation"),
  ...group([87, 18.4, 140], "cookieStore"),
  ...group([105, 17.2, 140], "Highlight"),
  ...group([126, 27.3, 149], "CloseWatcher"),
  ...group([94, 27.3, 133], "ImageDecoder"),
  ...group([94, 16.4, 130], "VideoDecoder VideoEncoder VideoFrame"),
  ...group([94, 26, 130], "AudioDecoder AudioEncoder"),
  ...group([97, 26.4, 114], "WebTransport"),
];

export const newerSyntax = {
  using: { chrome: 134, safari: 27.3, firefox: 141 },
  "import attributes": { chrome: 123, safari: 17.2, firefox: 138 },
  "RegExp v flag": { chrome: 112, safari: 17, firefox: 116 },
  "RegExp modifiers": { chrome: 125, safari: 26, firefox: 132 },
  "RegExp duplicate named groups": { chrome: 125, safari: 17, firefox: 129 },
  "for await over a ReadableStream": { chrome: 124, safari: 27, firefox: 110 },
} satisfies Record<string, BrowserVersions>;
