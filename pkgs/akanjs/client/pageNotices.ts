import type { ReactNode } from "react";

export interface PageNotices {
  /**
   * Whether a page asks before it loads itself anew for a newer version of the app: `whenTyped` (default) only where a
   * filled-in field or a changed form would be lost, `always`, or `never`. With `never` it still does not load over
   * them for a late part that is gone: the refresh is offered in the part's place alone.
   */
  newVersion?: "whenTyped" | "always" | "never";
  /** Whether a page says that a part of it is still waiting for the line; on by default. */
  lineLost?: boolean;
  /**
   * For a wall or a kiosk, which nobody reloads: once its socket has come back to a server of another build, the page
   * loads itself anew while nobody uses it. Off by default.
   */
  unattended?: boolean;
}

/** @internal */
export interface AwaitedPart {
  /** Whether the page still stands without it, and an answer may yet bring it. */
  readonly isAwaited: boolean;
  /** Why it stays away, once the server has answered that its file is gone. */
  readonly goneWith?: GonePartError;
  /** What stands in its place meanwhile. */
  missing: () => ReactNode;
  /** Has its place drawn anew. */
  redraw: () => void;
}

/** @internal */
export interface PartNotices {
  /** Takes a late part that is drawn and waits for its file. */
  add: (part: AwaitedPart) => unknown;
  /** Told as the server has answered that the file of `part` is gone, before the page hears of it. */
  gone?: (part: AwaitedPart, error: GonePartError) => void;
}

/** @internal */
export interface GonePartError extends Error {
  /** `false` keeps the page from loading itself anew for it. */
  isGone?: boolean;
}

/** @internal What the person is told of; the text and the toast's key. */
export type ReloadWords = "base.newVersion" | "base.pageLoadFailed";

//? On globalThis, for the RSC client and the late parts, which other bundles hold than the one the notices are in.
declare global {
  var __AKAN_ASK_RELOAD__:
    | ((reload: (() => void) | null, isUnsure: boolean, words: ReloadWords) => boolean)
    | undefined;
  var __AKAN_PART_NOTICES__: PartNotices | undefined;
  /** Told what a write is about to carry; what it returns is called at its end, with whether the server has taken it. */
  var __AKAN_WRITE_SENT__: ((sent: Map<string, unknown>) => (isTaken: boolean) => void) | undefined;
}

/**
 * Puts `reload` to the person where it would cost what they typed: `true` then, and the page stays as it is. `isUnsure`
 * is for a reload the page would not do by itself, as it may not help. `null` takes the question back: what was gone is
 * there again, as while servers are replaced one after another.
 */
export const asksReload = (
  reload: (() => void) | null,
  isUnsure = false,
  words: ReloadWords = "base.newVersion",
): boolean => !!globalThis.__AKAN_ASK_RELOAD__?.(reload, isUnsure, words);

/** Tells the notices of a late part that is drawn; until they are in, it is kept for them. */
export const awaitPart = (part: AwaitedPart) => void (globalThis.__AKAN_PART_NOTICES__ ??= new Set()).add(part);
