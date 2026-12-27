import { definePlugin, type FileRef } from "../../../packages/core/src/index.ts";
import type { ReadDocument } from "../../documents/src/common.ts";
import { web } from "./web.ts";

export { type SharedText, splitSharedText } from "./sharedText.ts";
export { INCOMING_STORAGE_KEY } from "./web.ts";

/** `share`: sent from another app's share sheet. `open`: a file the person opened with this app. */
export type IncomingKind = "share" | "open";

/**
 * Why a part was left out: `type`: not among the types the app takes; `size`: the inbox or the device has no room;
 * `count`: more files than the app takes at once; `unreadable`: the other app did not hand it over.
 */
export type SkipReason = "type" | "size" | "count" | "unreadable";

export interface IncomingFile extends FileRef {
  /** What the other app calls the file. It comes from outside: show it, never build a path with it. */
  name: string;
  /**
   * Of a file the person opened with the app: what `documents` saves it by. Left out when only a copy reached the app,
   * as from most chats and mails.
   */
  document?: ReadDocument;
}

export interface SkippedPart {
  name: string;
  reason: SkipReason;
}

/** Where in the app a share can go, such as a chat: the share sheet shows it beside the apps. */
export interface IncomingTarget {
  /** Your own name for it, which comes back as an item's `target`. */
  id: string;
  /** What the person reads, such as a chat's name. */
  title: string;
  /** Its picture: an https: address, a data: URL or a file of the device. The app's icon without one. */
  icon?: string;
}

/** One thing another app sent. Its content comes from outside the app, so a person confirms it before it is saved. */
export interface IncomingItem {
  /** Stays the same until `done`, also after a restart: a key that keeps a repeated save from saving twice. */
  id: string;
  kind: IncomingKind;
  /** When it arrived, in epoch milliseconds. */
  at: number;
  title?: string;
  text?: string;
  url?: string;
  /** The `id` of the `setTargets` entry it was sent to. Check that the person may still write there. */
  target?: string;
  files: IncomingFile[];
  skipped: SkippedPart[];
}

export interface IncomingList {
  /** Oldest first. */
  items: IncomingItem[];
  /** How many more are being copied right now; `changed` follows each. */
  receiving: number;
}

/**
 * What other apps sent to this one, kept on the device until `done` or seven days. An item belongs to who was signed
 * in when it arrived, as the `account` plugin has it, and one that came while nobody was goes to who signs in next.
 * Needs `native.incoming` in the app's config.
 */
export interface IncomingApi {
  /** The items of who is signed in. */
  list(): Promise<IncomingList>;
  /** Deletes an item with its files. An unknown id is not an error: it was done before. */
  done(args: { id: string }): Promise<void>;
  /** akanjs calls it: how many items arrived for who is signed in since it last asked, so each opens the page once. */
  takeArrived(): Promise<{ count: number }>;
  /**
   * Android's share sheet offers these and no others of the app, in this order, until the person signs out. An empty
   * list takes them away. The system shows as many as it has room for.
   */
  setTargets(args: { targets: IncomingTarget[] }): Promise<void>;
}

export interface IncomingEvents {
  /** The list is another one now: something arrives, arrived or was done, or the account changed. */
  changed: Record<string, never>;
}

export const incoming = definePlugin<IncomingApi, IncomingEvents>("incoming", {
  methods: ["list", "done", "takeArrived", "setTargets"],
  events: ["changed"],
  web,
});
