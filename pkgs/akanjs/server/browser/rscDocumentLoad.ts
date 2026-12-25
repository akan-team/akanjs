import { claimChunkReload, isChunkReloadClaimed } from "../../client/goneChunk";
import { asksReload } from "../../client/pageNotices";
import { PendingNavigation } from "../../client/pendingNavigation";
import { normalizeHref } from "./rscClientCache";
import { isBuildBundle } from "./rscClientChunks";

/** The document load a page falls back to; while one is under way no other starts. */
export class RscDocumentLoad {
  static isUnderWay = false;

  /**
   * `true` where it would cost what somebody typed: the page stays then, and they are asked. For a script that is gone,
   * `goneKey` is what `claimChunkReload` counts it by; `isUnsure` leaves the load to a person alone.
   */
  static start(target: string, replace = false, error?: unknown, goneKey?: string, isUnsure = false): boolean {
    if (RscDocumentLoad.isUnderWay || (goneKey && isChunkReloadClaimed(goneKey))) return false;
    const load = (isWished: boolean) => {
      if (!goneKey || claimChunkReload(goneKey) || isWished) RscDocumentLoad.#load(target, replace, error);
    };
    if (isBuildBundle() && asksReload(() => load(true), isUnsure)) return true;
    if (!isUnsure) load(false);
    return false;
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

  //? A page restored from the back-forward cache outlived the document load its fallback started.
  static watchRestore(): void {
    window.addEventListener("pageshow", (event) => {
      if (!event.persisted) return;
      RscDocumentLoad.isUnderWay = false;
      PendingNavigation.clear();
    });
  }
}
