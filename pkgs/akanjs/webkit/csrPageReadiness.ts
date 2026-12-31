import type { Location, RouteRender } from "akanjs/client";
import { CsrGuards } from "./CsrGuards";
import { CsrPendingNavigation } from "./csrPendingNavigation";

/**
 * Whether a page's layers are drawn, by the entry id of the location they draw: each layer reports while it shows its
 * loading fallback. A page switched in place waits on this, out of sight, so it never swaps in a shell of fallbacks.
 */
export class CsrPageReadiness {
  //? Keyed by entry id, not `CsrStack.keyOf`: a layer reads its location with the frame's page state, where a tab bar
  //? sets `cache`, so its key would be the route's path while the navigation waiting on it holds the entry's id.
  static readonly #pages = new Map<string, Map<string, { isLoading: boolean; isNotice: boolean }>>();

  /** `isNotice` where the layer shows that it failed. */
  static report(entryId: string, layerId: string, isLoading: boolean, isNotice = false) {
    const layers = CsrPageReadiness.#pages.get(entryId) ?? new Map<string, { isLoading: boolean; isNotice: boolean }>();
    layers.set(layerId, { isLoading, isNotice });
    CsrPageReadiness.#pages.set(entryId, layers);
    const waiting = CsrPageReadiness.#waiting.get(entryId);
    if (!waiting || !CsrPageReadiness.isDrawn(entryId)) return;
    CsrPageReadiness.#waiting.delete(entryId);
    for (const run of waiting) run();
  }

  static readonly #waiting = new Map<string, Set<() => void>>();
  /** Calls `run` in the commit that draws the entry, or now where it is drawn, unless the call it returns came before. */
  static onceDrawn(entryId: string, run: () => void): () => void {
    if (CsrPageReadiness.isDrawn(entryId)) {
      run();
      return () => undefined;
    }
    const waiting = CsrPageReadiness.#waiting.get(entryId) ?? new Set<() => void>();
    CsrPageReadiness.#waiting.set(entryId, waiting.add(run));
    return () => {
      waiting.delete(run);
      if (!waiting.size && CsrPageReadiness.#waiting.get(entryId) === waiting)
        CsrPageReadiness.#waiting.delete(entryId);
    };
  }

  static drop(entryId: string, layerId: string) {
    const layers = CsrPageReadiness.#pages.get(entryId);
    if (!layers) return;
    layers.delete(layerId);
    if (!layers.size) CsrPageReadiness.#pages.delete(entryId);
  }

  static readonly #undrawnLayouts = new Set<string>();
  static readonly #shutOutChecks = new Set<() => void>();

  /** Told by a layout that keeps, under the entry it stands for, until it draws or is gone. */
  static holdUndrawn(entryId: string): () => void {
    CsrPageReadiness.#undrawnLayouts.add(entryId);
    for (const check of CsrPageReadiness.#shutOutChecks) check();
    return () => {
      CsrPageReadiness.#undrawnLayouts.delete(entryId);
    };
  }

  /** Calls `run` where nothing draws the page ahead, now or once a layout around it stops drawing. */
  static onceShutOut(location: Location, run: () => void): () => void {
    const check = () => {
      if (CsrPageReadiness.isShutOut(location)) run();
    };
    CsrPageReadiness.#shutOutChecks.add(check);
    check();
    return () => {
      CsrPageReadiness.#shutOutChecks.delete(check);
    };
  }

  /** Whether nothing draws a page ahead: the layout it is to sit in stands for another page and has not drawn itself. */
  static isShutOut({ entryId, pathRoute }: Location) {
    if (!CsrPageReadiness.#undrawnLayouts.size || CsrPageReadiness.#pages.has(entryId ?? "")) return false;
    return pathRoute.renderLayouts.some(({ keep }) => keep);
  }

  static isAsync(render?: RouteRender) {
    return Boolean(render?.isAsync || render?.render?.constructor.name === "AsyncFunction");
  }

  /**
   * Whether a page shows a fallback before it is drawn: only an async render or a guard makes a layer wait. A root
   * layout is drawn once for every page, so only its guard, asked for each page, counts.
   */
  static drawsLater(location: Location) {
    const { renderLayouts, renderPage } = location.pathRoute;
    return CsrGuards.declared(location) || [...renderLayouts, renderPage].some(CsrPageReadiness.isAsync);
  }

  /** `false` until a layer of the page has reported, and while any of them shows its fallback. */
  static isDrawn(entryId: string | undefined) {
    const layers = entryId ? CsrPageReadiness.#pages.get(entryId) : undefined;
    return !!layers?.size && ![...layers.values()].some(({ isLoading }) => isLoading);
  }

  /** Whether the page itself is what is on screen, and not its loading view or a notice in its place. */
  static isOnScreen(location: Location) {
    if (!CsrPageReadiness.drawsLater(location)) return true;
    const layers = CsrPageReadiness.#pages.get(location.entryId ?? "");
    return (
      CsrPageReadiness.isDrawn(location.entryId) && ![...(layers?.values() ?? [])].some(({ isNotice }) => isNotice)
    );
  }

  /** Whether a page is drawn and stays: one that redirects, or whose guard refuses, is on its way to another. */
  static isSettled(location: Location) {
    if (CsrPendingNavigation.targetId()) return false;
    return !CsrPageReadiness.drawsLater(location) || CsrPageReadiness.isDrawn(location.entryId);
  }
}
