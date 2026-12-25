import { AkanNativeError, type CallOptions, definePlugin, type Plugin } from "../../../packages/core/src/index.ts";
import { normalizeUrl } from "../../http/src/common.ts";

export type TransferBase = "data" | "cache";
/** `unmetered`: Wi-Fi or a cable, as the system sees it. A desktop looks at neither. */
export type TransferNetwork = "any" | "unmetered";
export type TransferKind = "download" | "upload";
export type TransferMethod = "POST" | "PUT";
/** `waiting`: for a network, or for the next try. */
/** `failed` is only an upload with `forget`, which stays in `list()` until it is cancelled. */
export type TransferState = "waiting" | "running" | "paused" | "failed";
export type TransferResult = "done" | "failed" | "cancelled";

/** A file in the folders of the filesystem plugin (`data`, `cache`), its path relative to them. */
export interface TransferFile {
  base: TransferBase;
  path: string;
}

export interface DownloadOptions {
  url: string;
  headers?: Record<string, string>;
  /** Written once all of it is there: missing folders are made, a file of that name is replaced. */
  to: TransferFile;
  /** Default any. */
  network?: TransferNetwork;
  /**
   * What the user asked for, in their words. Android 14 and newer show it in a notification and let the transfer take
   * as long as it needs; it has to start while the app is on the screen. Without it, and on an older Android, the
   * system runs the transfer when it sees fit, ten minutes at a time.
   */
  title?: string;
}

/** Sends the file as a field of a `multipart/form-data` form instead of as the body itself. */
export interface TransferForm {
  field: string;
  /** Default: the file's own name. */
  fileName?: string;
  /** Default application/octet-stream. */
  type?: string;
  /** Fields sent before the file. */
  fields?: Record<string, string>;
}

/** Cuts the file: each part is a form of its own, and a lost line repeats one part and not the file. */
export interface TransferParts {
  /** Bytes of every part but the last; at most 1,000 parts. */
  size: number;
  /** The form field that says which part it is, from 0. */
  field: string;
}

export interface UploadOptions {
  url: string;
  /** Default POST. */
  method?: TransferMethod;
  headers?: Record<string, string>;
  /** Has to stay as it is until the transfer ends. */
  from: TransferFile;
  form?: TransferForm;
  /**
   * Needs `form`. The server has to take a part twice, and parts in any order: iOS sends several at once. A part
   * answered with 408, 425, 429 or 500 and above is sent again; any other refusal ends the upload.
   */
  parts?: TransferParts;
  /**
   * For a server that knows how it went: `from` is deleted once it ends, and no `end` is told. One the server refused
   * stays in `list()` as `failed` until it is cancelled, so that the app can tell the person.
   */
  forget?: boolean;
  /** Default any. */
  network?: TransferNetwork;
  /** See `DownloadOptions.title`. */
  title?: string;
}

export interface Transfer {
  id: string;
  kind: TransferKind;
  url: string;
  file: TransferFile;
  state: TransferState;
  bytes: number;
  /** null while the server has not said it. */
  total: number | null;
}

export interface TransferProgress {
  id: string;
  bytes: number;
  total: number | null;
}

export interface TransferEnd {
  id: string;
  kind: TransferKind;
  url: string;
  file: TransferFile;
  /** `done` is an answer from 200 to 299; any other answer is `failed` with its `status`, and writes no file. */
  result: TransferResult;
  status?: number;
  /** Why there was no answer, for a log. */
  error?: string;
  /** What the server answered to an upload, its first 64 KB as text. */
  body?: string;
}

/**
 * Files that travel while the app is not on the screen, and go on when it starts again (iOS URLSession in the
 * background, Android jobs, desktop Bun while the app runs). A browser has no way to do it: UNSUPPORTED.
 *
 * - A lost network is waited for, up to seven days. A download goes on where it stopped if the server knows ranges; an
 *   upload starts over, one in `parts` with the part it was at.
 * - iOS ends a transfer when the user swipes the app away; it goes on at the next start.
 * - The headers are kept on the device until the transfer ends: no key in them that outlives it by much.
 * - Redirects: a download follows them, and each has to be inside the app's scope. Android and desktop take a redirected
 *   upload for `failed`. iOS follows on its own and the plugin looks afterwards: a file from outside is thrown away, but
 *   an upload and its headers have then reached the other server.
 * - A download replaces a file of its name; a path that is a folder is refused as `INVALID_ARGS`.
 */
export interface TransfersApi {
  download(options: DownloadOptions): Promise<{ id: string }>;
  upload(options: UploadOptions): Promise<{ id: string }>;
  /** What has not ended yet, and what is `failed`, the oldest first. */
  list(): Promise<{ transfers: Transfer[] }>;
  pause(options: { id: string }): Promise<void>;
  resume(options: { id: string }): Promise<void>;
  /** Ends it with an `end` whose result is `cancelled`; one that is `failed` only leaves `list()`. */
  cancel(options: { id: string }): Promise<void>;
}

export interface TransfersEvents {
  progress: TransferProgress;
  /** Kept on the device until a page on the screen listens, also over a start of the app. Comes once. */
  end: TransferEnd;
}

const handle = definePlugin<TransfersApi, TransfersEvents>("transfers", {
  methods: ["download", "upload", "list", "pause", "resume", "cancel"],
  events: ["progress", "end"],
});

const withUrl = <Options extends { url: string }>(options: Options): Options => {
  if (!options || typeof options !== "object") throw new AkanNativeError("INVALID_ARGS", "options must be an object");
  return { ...options, url: normalizeUrl(options.url) };
};

export type Transfers = Plugin<TransfersApi, TransfersEvents>;

export const transfers: Transfers = Object.freeze({
  ...handle,
  download: async (options: DownloadOptions, call: CallOptions = {}) => await handle.download(withUrl(options), call),
  upload: async (options: UploadOptions, call: CallOptions = {}) => await handle.upload(withUrl(options), call),
});
