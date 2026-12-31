import { type CsrStackEntry, isRedirectMove, type Location, type RouteOptions } from "akanjs/client";
import { isSamePath } from "../client/routePath";
import { keepRecent } from "../common/keepRecent";
import { RouteRun } from "./RouteRun";

/** A back or a forward that has landed on `to`, while the instance on screen still shows `from`. */
export interface CsrTurn {
  from: Location;
  to: Location;
  startedAt: number;
}

interface CsrWrite {
  options: RouteOptions | undefined;
  /** A `replace` nobody has pressed for. */
  isReplacedBySelf: boolean;
}

interface CsrLanding {
  /** Whether nothing slides between the two. */
  isInPlace: boolean;
  /** Whether the page has nothing left to draw, or the one before is not to stay for it, or not any longer. */
  isDrawn: boolean;
}

//? A `replace` begins a timer turn after it is asked for, which browsers hold for 4 ms where one timer sets another.
const askedMs = 10;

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
  /** The address the instance was handed on from, until nothing its parts have asked for is on its way. */
  static #left: Pick<CsrTurn, "from" | "to"> | null = null;
  /** The entry whose page is on screen, told before the effects of that page run. */
  static #shown: string | undefined;
  static readonly #askedAt = new WeakMap<RouteOptions, string | undefined>();

  static get turn(): CsrTurn | null {
    return CsrInstances.#turn;
  }

  /** Whether the parts of an address the visitor has left may still move the app. */
  static get isLeaving(): boolean {
    return !!CsrInstances.#turn || !!CsrInstances.#left;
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

  /** Told of the entry on screen, as it comes there. */
  static show({ entryId }: Location) {
    CsrInstances.#shown = entryId;
  }

  /** Told of a move as it is asked for, which begins only a timer turn later: by then another page may be on screen. */
  static asked(options: RouteOptions | undefined) {
    if (options) CsrInstances.#askedAt.set(options, CsrInstances.#shown);
  }

  /** Whether `target` is the address the page being left writes for itself, which is not that of the one gone back to. */
  static hasLeft({ pathname }: Location, { options, isReplacedBySelf }: CsrWrite): boolean {
    const { from, to } = CsrInstances.#turn ?? CsrInstances.#left ?? {};
    if (!from || !to || !isSamePath(pathname, from.pathname) || isSamePath(pathname, to.pathname)) return false;
    //? The page gone back to may send the visitor there itself.
    const isSentOn = isRedirectMove(options) || RouteRun.askerOf(options) === to.entryId;
    const isOfLeft = !!options && CsrInstances.#askedAt.get(options) === from.entryId;
    return !!options?.shallow || (isReplacedBySelf && isOfLeft && !isSentOn);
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
    const left = CsrInstances.#left;
    if (!left || CsrInstances.#drawn.has(left.from.entryId ?? "")) return;
    setTimeout(() => {
      if (CsrInstances.#left === left) CsrInstances.#left = null;
    }, askedMs);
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
    CsrInstances.#left = { from, to };
  }
}
