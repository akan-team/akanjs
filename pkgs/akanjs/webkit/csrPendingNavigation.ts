"use client";
import type { Location } from "akanjs/client";
import { PendingNavigation, type PendingNavigationEntry } from "../client/pendingNavigation";
import { VisitorMove } from "../client/visitorMove";

const urlOf = (href: string) => new URL(href, document.baseURI).href;

export class CsrPendingNavigation {
  static #entry: PendingNavigationEntry | null = null;
  static #to: Location | undefined;
  static #shown: Location | undefined;

  //? The target changes before the store tells of it: whoever listens there asks here where the visitor is going.
  static begin(href: string, from: Location, to: Location, waits: boolean) {
    CsrPendingNavigation.#to = to;
    const entry = PendingNavigation.begin(urlOf(href), { from: urlOf(from.href), press: VisitorMove.press });
    CsrPendingNavigation.#entry = entry;
    if (waits) PendingNavigation.wait(entry);
  }

  /** Pressed again, the page on its way is the wish of the later press. */
  static askedAgain() {
    const { press } = VisitorMove;
    if (press && CsrPendingNavigation.#entry) CsrPendingNavigation.#entry.press = press;
  }

  /** The location the router is moving to, until its page is drawn or the move is dropped. */
  static target(): Location | undefined {
    return CsrPendingNavigation.#to;
  }

  /** The location the visitor is on, or on the way to; `undefined` before a stack has drawn one. */
  static current(): Location | undefined {
    return CsrPendingNavigation.#to ?? CsrPendingNavigation.#shown;
  }

  static targetId(): string | undefined {
    return CsrPendingNavigation.target()?.entryId;
  }

  static drawn(location: Location) {
    CsrPendingNavigation.#shown = location;
    if (CsrPendingNavigation.#to === location) CsrPendingNavigation.end();
  }

  static end() {
    const entry = CsrPendingNavigation.#entry;
    CsrPendingNavigation.#entry = null;
    CsrPendingNavigation.#to = undefined;
    if (entry) PendingNavigation.end(entry);
  }
}
