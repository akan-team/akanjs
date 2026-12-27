// A namespace import: under React Server Components (react-server) react has no hooks, and named
// imports of them would fail when this module is linked (docs/api.md, O2-3).
import * as React from "react";
import { bytesToBase64, isOneOf, protectLeadingBom } from "../../../packages/core/src/args.ts";
import { DESKTOP_OSES } from "../../../packages/core/src/boot.ts";
import {
  AkanNativeError,
  type CallOptions,
  definePlugin,
  type FileRef,
  platform,
  type Plugin,
} from "../../../packages/core/src/index.ts";
import { markedOptions, restoreMark } from "../../../packages/core/src/restored.ts";
import { useRestoreKey } from "../../../packages/react/src/index.ts";
import type { ReadDocument } from "../../documents/src/common.ts";
import { isFileRef } from "./common.ts";
import { web } from "./web.ts";

/** A file the user picked: a copy served by the host (web: a blob: URL of the browser's File). */
export interface PickedFile extends FileRef {
  /** The file's name as the user saw it, e.g. "Invoice.pdf". Never a path. */
  name: string;
  /** With forServer: what the app's server exchanges for the file's path (akanjs `NativeFile`). */
  grant?: string;
  /** With `keep`: what `documents` saves the file by, and finds it by again. Left out where no app can keep it. */
  document?: ReadDocument;
}

export interface DirectoryFile extends PickedFile {
  /** Relative to the picked folder, "/"-separated, e.g. "2026/March/receipt.pdf". */
  path: string;
}

export interface PickFilesOptions {
  /**
   * Allowed types: MIME types ("application/pdf", "image/*") or extensions ("pdf", ".csv").
   * Omitted, empty or "*\/*": any file. A type the platform cannot map turns the filter off rather
   * than hide files the user may be looking for.
   */
  types?: string[];
  /** Let the user pick more than one file. Default false. */
  multiple?: boolean;
  /**
   * Desktop only: hand the files to the app's server instead of copying them. The FileRefs serve the
   * originals and each result carries a `grant`; nothing is copied, whatever the file's size.
   */
  forServer?: boolean;
  /**
   * The files stay the person's own, to be saved in place and opened again with the `documents` plugin, which the app
   * has to have: each result carries a `document`. Default false: the page gets copies.
   */
  keep?: boolean;
  /** Names the call for takeRestored(), e.g. "contract". Default: the files are lost when Android ends the app. */
  restoreKey?: string;
}

export interface SaveFileOptions {
  /** Suggested file name; the user can change it (the result says what was chosen, where known). */
  name: string;
  /** Text, or base64 with encoding: "base64". */
  data?: string;
  /** Default "utf8". */
  encoding?: "utf8" | "base64";
  /** Instead of data: a FileRef of this session (camera, filesystem.readFile, pickFiles) or a blob:/data:/same-origin URL. */
  url?: string;
  /** MIME type of the content (Android files the document under it). Default: from the name's extension. */
  mime?: string;
  /**
   * Desktop only: ask where to save and write nothing. The result's `grant` lets the app's server write
   * the file there; data and url are refused.
   */
  forServer?: boolean;
}

export interface SaveFileResult {
  /** False when the user closed the dialog. On the web without showSaveFilePicker this is true once the download started. */
  saved: boolean;
  /** The name the file was saved under, when the platform tells (it may differ from the suggestion). */
  name?: string;
  /** With forServer: what the app's server exchanges for the path to write. */
  grant?: string;
}

export interface PickDirectoryOptions {
  /** Most files to return (1–10000, default 1000); `truncated` tells whether there were more. */
  limit?: number;
  /** Desktop only: grant the folder to the app's server and copy nothing (FileRefs serve the originals). */
  forServer?: boolean;
  /** Names the call for takeRestored(). Default: the files are lost when Android ends the app. */
  restoreKey?: string;
}

export interface PickDirectoryResult {
  /** The folder's name; null when the user closed the dialog. */
  name: string | null;
  /** Every file inside, recursively, as copies; hidden files and folders (".*") are left out. */
  files: DirectoryFile[];
  truncated: boolean;
  /** With forServer: what the app's server exchanges for the folder's path. */
  grant?: string;
}

export interface TakeRestoredArgs {
  /** The `restoreKey` of the call. */
  restoreKey: string;
}

export interface RestoredFile extends PickedFile {
  /** Of pickDirectory: relative to the folder, as in DirectoryFile. */
  path?: string;
}

export interface RestoredFiles {
  /** The call the files answer. Absent when there is nothing to take. */
  method?: "pickFiles" | "pickDirectory";
  files: RestoredFile[];
  /** Of pickDirectory: the folder's name, and whether it held more files than the limit. */
  name?: string;
  truncated?: boolean;
}

/**
 * System file dialogs.
 * - pickFiles: UIDocumentPickerViewController (iOS, as copies), ACTION_OPEN_DOCUMENT (Android, copied
 *   into the app cache), an NSOpenPanel sheet on the calling window (macOS), <input type=file> (web).
 * - saveFile: the export picker (iOS), ACTION_CREATE_DOCUMENT (Android), an NSSavePanel sheet
 *   (macOS), showSaveFilePicker or a download (web).
 * - pickDirectory: a read-only snapshot of a folder the user picks: its files, copied like pickFiles.
 * Results are copies registered as FileRefs; no absolute path reaches the page. forServer (desktop)
 * copies nothing and grants the originals to the app's server instead. Closing a dialog
 * resolves (`files: []`, `saved: false`, `name: null`); a second dialog while one is open rejects
 * CANCELLED. On the web call these from a click handler, before any await (user activation).
 */
export interface FilePickerApi {
  pickFiles(options?: PickFilesOptions): Promise<{ files: PickedFile[] }>;
  saveFile(options: SaveFileOptions): Promise<SaveFileResult>;
  pickDirectory(options?: PickDirectoryOptions): Promise<PickDirectoryResult>;
  /**
   * Android ends an app behind a file dialog on a phone short of memory; the files then arrive with nobody waiting.
   * Ask on the page that would show them: this answers once, with the files of the pickFiles or pickDirectory call that
   * had this `restoreKey`, for an hour, and to the person who was signed in then (`__AKAN_NATIVE__.person`). A closed
   * dialog leaves nothing, and saveFile, whose content ended with the app, is not kept.
   * Only Android keeps an app's dialog when it ends the app: elsewhere UNSUPPORTED, and isSupported() is false.
   */
  takeRestored(args: TakeRestoredArgs): Promise<RestoredFiles>;
}

const handle = definePlugin<FilePickerApi>("file-picker", {
  methods: ["pickFiles", "saveFile", "pickDirectory", "takeRestored"],
  web,
});

/**
 * iOS and Android read FileRefs of the session natively. Other URLs given to a native host (blob:
 * URLs of web implementations, data: URLs, every URL on macOS, whose Bun host cannot look FileRefs
 * up) are fetched by the page and sent as base64.
 */
async function inline(options: SaveFileOptions): Promise<SaveFileOptions> {
  const url = options.url!;
  let response: Response;
  try {
    response = await fetch(url);
  } catch (error) {
    throw new AkanNativeError("NOT_FOUND", `could not read ${url}`, { cause: error });
  }
  if (!response.ok) throw new AkanNativeError("NOT_FOUND", `could not read ${url} (${response.status})`);
  const blob = await response.blob();
  const { url: _, ...rest } = options;
  return {
    ...rest,
    mime: options.mime ?? (blob.type.split(";")[0] || undefined),
    data: bytesToBase64(new Uint8Array(await blob.arrayBuffer())),
    encoding: "base64",
  };
}

export type FilePicker = Plugin<FilePickerApi>;

/** A grant is for the server a desktop app carries; no other platform has one. */
function refuseForServer(options: { forServer?: boolean } | undefined): Promise<never> | null {
  if (options?.forServer !== true || isOneOf(DESKTOP_OSES, platform)) return null;
  return Promise.reject(new AkanNativeError("UNSUPPORTED", "forServer needs a desktop app"));
}

const keepsResults = () => handle.isSupported("takeRestored");

export const filePicker: FilePicker = Object.freeze({
  ...handle,
  pickFiles(options?: PickFilesOptions): Promise<{ files: PickedFile[] }> {
    return refuseForServer(options) ?? handle.pickFiles(markedOptions(options, keepsResults()));
  },
  pickDirectory(options?: PickDirectoryOptions): Promise<PickDirectoryResult> {
    return refuseForServer(options) ?? handle.pickDirectory(markedOptions(options, keepsResults()));
  },
  takeRestored({ restoreKey }: TakeRestoredArgs, call?: CallOptions): Promise<RestoredFiles> {
    return handle.takeRestored({ restoreKey: restoreMark(restoreKey) }, call ?? {});
  },
  saveFile(options: SaveFileOptions): Promise<SaveFileResult> {
    const refused = refuseForServer(options);
    if (refused) return refused;
    const url = options?.url;
    const native = handle.implementation("saveFile") === "native";
    // The web implementation is called synchronously: showSaveFilePicker needs the click's activation.
    if (!native) return handle.saveFile(options);
    if (typeof url !== "string" || url.length === 0) return handle.saveFile(protectLeadingBom(options, platform));
    if ((platform === "ios" || platform === "android") && isFileRef(url)) return handle.saveFile(options);
    return inline(options).then((inlined) => handle.saveFile(inlined));
  },
});

export interface UseFilePicker {
  supported: { pickFiles: boolean; saveFile: boolean; pickDirectory: boolean };
  pending: boolean;
  /** Last failure. Closing a dialog is not a failure. */
  error: AkanNativeError | null;
  /**
   * Android: what a call picked before the system ended the app; else null. It goes to the hook with the same
   * `restoreKey`; without one it is dropped (useRestoreKey).
   */
  restored: RestoredFiles | null;
  /** These resolve null on failure (see `error`). */
  pickFiles(options?: PickFilesOptions): Promise<PickedFile[] | null>;
  saveFile(options: SaveFileOptions): Promise<SaveFileResult | null>;
  pickDirectory(options?: PickDirectoryOptions): Promise<PickDirectoryResult | null>;
}

export function useFilePicker({ restoreKey }: { restoreKey?: string } = {}): UseFilePicker {
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<AkanNativeError | null>(null);
  const [restored, setRestored] = React.useState<RestoredFiles | null>(null);
  const callKey = useRestoreKey("file-picker", restoreKey, (key) => {
    if (!keepsResults()) return;
    filePicker.takeRestored({ restoreKey: key }).then(
      (result) => result.method && setRestored(result),
      (e: unknown) => setError(AkanNativeError.from(e)),
    );
  });
  const named = <T extends { restoreKey?: string }>(options: T | undefined) => {
    const key = callKey();
    return key === undefined ? options : ({ restoreKey: key, ...options } as T);
  };

  const wrap = React.useCallback(<T>(start: () => Promise<T>): Promise<T | null> => {
    setPending(true);
    setError(null);
    // start() runs before any await, so web dialogs keep the click's user activation.
    return start().then(
      (value) => {
        setPending(false);
        return value;
      },
      (e: unknown) => {
        setPending(false);
        setError(AkanNativeError.from(e));
        return null;
      },
    );
  }, []);

  return {
    supported: {
      pickFiles: filePicker.isSupported("pickFiles"),
      saveFile: filePicker.isSupported("saveFile"),
      pickDirectory: filePicker.isSupported("pickDirectory"),
    },
    pending,
    error,
    restored,
    pickFiles: React.useCallback(
      (options) => wrap(() => filePicker.pickFiles(named(options)).then((r) => r.files)),
      [wrap],
    ),
    saveFile: React.useCallback((options) => wrap(() => filePicker.saveFile(options)), [wrap]),
    pickDirectory: React.useCallback((options) => wrap(() => filePicker.pickDirectory(named(options))), [wrap]),
  };
}
