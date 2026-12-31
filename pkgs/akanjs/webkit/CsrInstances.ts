import type { CsrStackEntry, Location, RouteOptions } from "akanjs/client";
import { isSamePath } from "../client/routePath";
import { keepRecent } from "../common/keepRecent";

/** A back or a forward that has landed on `to`, while the instance on screen still shows `from`. */
export interface CsrTurn {
  from: Location;
  to: Location;
  startedAt: number;
}

interface CsrLanding {
  /** Whether nothing slides between the two. */
  isInPlace: boolean;
  /** Whether the page has nothing left to draw, or the one before is not to stay for it, or not any longer. */
  isDrawn: boolean;
}

/**
 * Which address the instance of a page that stays mounted (`remount: false`) shows. An instance belongs to that one
 * address. As the page on screen turns in place it is handed to the next one, and the address left has none: met again
 * in another way than by such a turn, it is mounted anew.
 */
export class CsrInstances {
  //? As many as a browser goes back over, and those ahead of them.
  static readonly #kept = 200;
  static readonly #keys = new Map<string, string>();
  static #drawn = new Set<string>();
  static #seq = 0;
  static #turn: CsrTurn | null = null;

  static get turn(): CsrTurn | null {
    return CsrInstances.#turn;
  }

  static isTurningTo({ entryId }: Location): boolean {
    const turn = CsrInstances.#turn;
    return !!turn && turn.to.entryId === entryId;
  }

  static stays({ entryId, pathRoute }: Location): boolean {
    return !!entryId && pathRoute.pageState?.remount === false && !pathRoute.pageState.cache;
  }

  static keyOf({ entryId }: Location): string | undefined {
    return entryId && (CsrInstances.#keys.get(entryId) ?? entryId);
  }

  /** The address on screen while the visitor is on `location`: the one before it until the page has turned. */
  static shownAt(location: Location): Location {
    return CsrInstances.isTurningTo(location) ? (CsrInstances.#turn?.from ?? location) : location;
  }

  /** Whether `target` is the address the page being left writes for itself, which is not that of the one gone back to. */
  static hasLeft({ pathname }: Location, options: RouteOptions | undefined): boolean {
    const { from, to } = CsrInstances.#turn ?? {};
    if (!from || !to || !options?.shallow) return false;
    return isSamePath(pathname, from.pathname) && !isSamePath(pathname, to.pathname);
  }

  /** Whether no instance shows the address: its own went on to another, or none was drawn for it yet. */
  static isVacant(location: Location): boolean {
    return CsrInstances.stays(location) && !CsrInstances.#drawn.has(location.entryId ?? "");
  }

  /** Whether `to` is another address of the page `from` is, without an instance that shows it. */
  static takesOver(from: Location, to: Location): boolean {
    const isSamePage = from.pathRoute.path === to.pathRoute.path && from.entryId !== to.entryId;
    return isSamePage && CsrInstances.isVacant(to);
  }

  /** Told of the pages the frame has drawn. */
  static drew(entries: Pick<CsrStackEntry, "location" | "isAhead">[]) {
    CsrInstances.#drawn = new Set(
      entries.flatMap(({ location, isAhead }) => (isAhead ? [] : (location.entryId ?? []))),
    );
  }

  /** Told of every move from one entry to another, as the stack makes it. */
  static land(from: Location, to: Location, { isInPlace, isDrawn }: CsrLanding) {
    if (from.entryId === to.entryId) return;
    const shown = CsrInstances.shownAt(from);
    CsrInstances.#turn = null;
    if (shown.entryId === to.entryId || !isInPlace || !CsrInstances.takesOver(from, to)) return;
    if (isDrawn) CsrInstances.#hand(shown, to);
    else CsrInstances.#turn = { from: shown, to, startedAt: Date.now() };
  }

  /** Has the instance on screen show the address the visitor is on, drawn or not. */
  static finishTurn() {
    const turn = CsrInstances.#turn;
    CsrInstances.#turn = null;
    if (turn) CsrInstances.#hand(turn.from, turn.to);
  }

  static #hand(from: Location, to: Location) {
    const key = CsrInstances.keyOf(from);
    if (!key || !from.entryId || !to.entryId || from.entryId === to.entryId) return;
    keepRecent(CsrInstances.#keys, to.entryId, key, CsrInstances.#kept);
    keepRecent(CsrInstances.#keys, from.entryId, `${from.entryId}+${++CsrInstances.#seq}`, CsrInstances.#kept);
    CsrInstances.#drawn.delete(from.entryId);
    CsrInstances.#drawn.add(to.entryId);
  }
}
