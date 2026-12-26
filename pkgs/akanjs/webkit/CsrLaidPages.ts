"use client";
import type { History, Location } from "akanjs/client";

/**
 * The entries a deep link laid under the page it opened. As the parents in a phone's own back stack, none is made
 * before the visitor starts back to it: no page of it is drawn, asks for data or moves the router until then.
 */
export class CsrLaidPages {
  static readonly #entries = new Set<string>();
  static readonly #listeners = new Set<() => void>();
  static #revealed = 0;

  static lay({ entryId }: Location) {
    if (entryId) CsrLaidPages.#entries.add(entryId);
  }

  static has({ entryId }: Location): boolean {
    return !!entryId && CsrLaidPages.#entries.has(entryId);
  }

  static reveal(history: History, location: Location | null) {
    if (!location?.entryId || !CsrLaidPages.#entries.delete(location.entryId)) return;
    const { path, pageState } = location.pathRoute;
    if (pageState.cache) history.cachedLocationMap.set(path, location);
    CsrLaidPages.#revealed += 1;
    for (const listener of CsrLaidPages.#listeners) listener();
  }

  static readonly subscribe = (listener: () => void) => {
    CsrLaidPages.#listeners.add(listener);
    return () => void CsrLaidPages.#listeners.delete(listener);
  };

  static readonly revealed = () => CsrLaidPages.#revealed;
}
