import { claimChunkReload } from "../../client/goneChunk";
import { Href } from "../../client/href";
import { asksReload } from "../../client/pageNotices";
import { PendingNavigation } from "../../client/pendingNavigation";
import { normalizeHref } from "./rscClientCache";
import { isBuildBundle } from "./rscClientChunks";
import { isPageFailure } from "./rscMoveErrors";

/** The document load a page falls back to; while one is under way no other starts. */
export class RscDocumentLoad {
  static isUnderWay = false;
  static #shownPath = window.location.pathname;
  static #askedOnPath: string | null = null;

  /**
   * `true` where it would cost what somebody typed: the page stays then, and they are asked. `target` is `null` for the
   * page on screen. For a script that is gone, `goneKey` is what `claimChunkReload` counts it by; `isUnsure` leaves the
   * load to a person alone.
   */
  static start(target: string | null, replace = false, error?: unknown, goneKey?: string, isUnsure = false): boolean {
    if (RscDocumentLoad.isUnderWay) return false;
    const load = () => RscDocumentLoad.#load(target ?? window.location.href, replace, error);
    const wish = () => {
      if (goneKey) claimChunkReload(goneKey);
      load();
    };
    const words = isPageFailure(error) ? "base.pageLoadFailed" : "base.newVersion";
    if (isBuildBundle() && asksReload(wish, isUnsure, words)) {
      RscDocumentLoad.#askedOnPath = RscDocumentLoad.#shownPath;
      return true;
    }
    if (!isUnsure && (!goneKey || claimChunkReload(goneKey))) load();
    return false;
  }

  /** Another page than the one a question was put on takes it back: its answer would lead away from this one. */
  static pageDrawn(href: string): void {
    RscDocumentLoad.#shownPath = new URL(href).pathname;
    if ([null, RscDocumentLoad.#shownPath].includes(RscDocumentLoad.#askedOnPath)) return;
    RscDocumentLoad.#askedOnPath = null;
    asksReload(null);
  }

  static #load(target: string, replace: boolean, error: unknown): void {
    RscDocumentLoad.isUnderWay = true;
    console.warn(`[rscClient] RSC navigation failed, falling back to document navigation: ${String(error)}`);
    //? `replace` or `assign` to the address the tab already shows with a `#fragment` only scrolls; it loads nothing.
    if (normalizeHref(target) === normalizeHref(window.location.href))
      (globalThis.__AKAN_DEV_RELOAD__ ?? (() => window.location.reload()))();
    else if (replace) window.location.replace(target);
    else window.location.assign(target);
  }

  /** Leaves for a redirect's target on another origin, where this one has no page to ask for; `false` for any other. */
  static leavesFor(target: string, replace = false): boolean {
    if (!Href.leavesOrigin(target, window.location.href)) return false;
    //? A press ends a load before it, so this one is of the same page: its document redirects there by itself.
    if (RscDocumentLoad.isUnderWay) return true;
    RscDocumentLoad.isUnderWay = true;
    if (replace) window.location.replace(target);
    else window.location.assign(target);
    return true;
  }

  //? A page restored from the back-forward cache outlived the document load its fallback started.
  static watchRestore(): void {
    window.addEventListener("pageshow", (event) => {
      if (!event.persisted) return;
      RscDocumentLoad.isUnderWay = false;
      PendingNavigation.clear();
    });
  }
}
