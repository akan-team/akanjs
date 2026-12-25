import { Href } from "../../client/href";
import { PendingNavigation } from "../../client/pendingNavigation";
import { normalizeHref } from "./rscClientCache";

/** The document load a page falls back to; while one is under way no other starts. */
export class RscDocumentLoad {
  static isUnderWay = false;

  static start(target: string, replace = false, error?: unknown): void {
    if (RscDocumentLoad.isUnderWay) return;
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
