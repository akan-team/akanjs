"use client";
import type { Location } from "akanjs/client";
import { PendingNavigation, type PendingNavigationEntry } from "../client/pendingNavigation";

const urlOf = (href: string) => new URL(href, document.baseURI).href;

export class CsrPendingNavigation {
  static #entry: PendingNavigationEntry | null = null;
  static #to: Location | undefined;

  //? The target changes before the store tells of it: whoever listens there asks here where the visitor is going.
  static begin(href: string, from: Location, to: Location, waits: boolean) {
    CsrPendingNavigation.#to = to;
    const entry = PendingNavigation.begin(urlOf(href), { from: urlOf(from.href) });
    CsrPendingNavigation.#entry = entry;
    if (waits) PendingNavigation.wait(entry);
  }

  /** The location the router is moving to, until its page is drawn or the move is dropped. */
  static target(): Location | undefined {
    return CsrPendingNavigation.#to;
  }

  static targetId(): string | undefined {
    return CsrPendingNavigation.target()?.entryId;
  }

  static drawn(location: Location) {
    if (CsrPendingNavigation.#to === location) CsrPendingNavigation.end();
  }

  static end() {
    const entry = CsrPendingNavigation.#entry;
    CsrPendingNavigation.#entry = null;
    CsrPendingNavigation.#to = undefined;
    if (entry) PendingNavigation.end(entry);
  }
}
