import { csrLocation, isRedirectMove, type RouteOptions, type RouteRender } from "akanjs/client";
import { CsrPendingNavigation } from "./csrPendingNavigation";
import { RouteRun } from "./RouteRun";

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** `again`: the visitor is still on the entry, but a move was given up or changed its address: what ran runs again. */
export type CsrDepartureEnd = "here" | "left" | "again";

interface CsrDepartureOption {
  entryId: string | undefined;
  /** The layout that runs: a move to a page under it leaves it where it is. */
  layout?: RouteRender["render"];
  isOnScreen: () => boolean;
}

interface Asked {
  entryId?: string;
  pathname?: string;
  search?: string;
}

const addressOf = (pathname: string, search: string) => {
  const url = new URL(`http://localhost${pathname}`);
  url.search = search;
  return url.pathname + url.search;
};

/**
 * Whether the visitor is on the way off the entry a route render was started for. On the client `router.redirect` and
 * `router.replace` return instead of throwing, so a render that sent the visitor elsewhere runs on, and what it then
 * draws or throws is not the page's.
 */
export class CsrDeparture {
  readonly #option: CsrDepartureOption;
  readonly #href = csrLocation.href;
  readonly #run: RouteRun;

  constructor(option: CsrDepartureOption) {
    this.#option = option;
    this.#run = CsrDeparture.runOf(option.entryId);
  }

  static runOf(entryId: string | undefined, isAside = false): RouteRun {
    return new RouteRun({ entryId, isAside, isInFront: () => CsrDeparture.#mayBeInFront(entryId) });
  }

  /** Of a guard asked behind the failure of a page, for as long as that failure `isShown`. */
  static runBehind(entryId: string | undefined, isShown: () => boolean): RouteRun {
    const isInFront = () => isShown() && CsrDeparture.#mayBeInFront(entryId);
    return new RouteRun({ entryId, isInFront, isBehind: true });
  }

  /** Whether the visitor is on `entryId`, or on the way to it, and not on the way back from it. */
  static isInFront(entryId: string): boolean {
    const targetId = CsrPendingNavigation.targetId();
    const shownId = CsrDeparture.#shownId();
    if (targetId && targetId !== shownId) return targetId === entryId;
    return shownId === entryId && !csrLocation.isLeaving();
  }

  /** Whether `options` carry the redirect of a page the visitor has left since. */
  static hasLeft(options: RouteOptions | undefined): boolean {
    const asker = isRedirectMove(options) ? RouteRun.askerOf(options) : undefined;
    return !!asker && !CsrDeparture.isInFront(asker);
  }

  static #mayBeInFront(entryId: string | undefined): boolean {
    return !entryId || !CsrDeparture.#hasFront() || CsrDeparture.isInFront(entryId);
  }

  static #hasFront(): boolean {
    return !!(CsrPendingNavigation.targetId() ?? CsrDeparture.#shownId());
  }

  static #shownId(): string | undefined {
    return (csrLocation.state as { akanEntryId?: string } | null)?.akanEntryId;
  }

  call<Result>(render: () => Result): Result {
    return this.#run.call(render);
  }

  get hasSentOn(): boolean {
    return this.#run.hasSentOn;
  }

  get mayHaveMoved(): boolean {
    return this.#run.mayHaveMoved;
  }

  /** Settles at once unless a move is under way, and then once that move has landed or was given up. */
  async end(): Promise<CsrDepartureEnd> {
    await RouteRun.decided();
    const { mayHaveMoved } = this.#run;
    if (mayHaveMoved) await wait(0);
    const isLeaving = this.#isLeaving();
    while (this.#isLeaving()) await wait(16);
    //? The page a move left learns it is off screen from an effect, which may run after the move is reported as landed.
    if (isLeaving) await wait(16);
    if (!this.#option.isOnScreen()) return "left";
    const isElsewhere = !this.#option.layout && mayHaveMoved && csrLocation.href !== this.#href;
    return isLeaving || isElsewhere ? "again" : "here";
  }

  /**
   * How the visitor stands to the location `asked` after `run`, a guard of its. A move under way from the entry is
   * waited out, since it may yet be given up; one from the page in front, before this entry has landed, leaves it at
   * once. An entry the guard itself rewrote with another query is another location, which is asked for itself. A visitor
   * still here after a move that may have been the guard's, or the page's own, is not let in on its word: it may have
   * refused. `isCutOff`: the app changed its server before the guard was answered.
   */
  static async endOf(asked: Asked, run: RouteRun, isCutOff = false): Promise<CsrDepartureEnd> {
    await RouteRun.decided();
    if (!run.mayHaveMoved && !isCutOff) return "here";
    const { entryId } = asked;
    if (!entryId) return run.hasSentOn ? "left" : "here";
    //? `router.replace` and `router.redirect` begin their move a task after they are made.
    await wait(0);
    for (;;) {
      const target = CsrPendingNavigation.target();
      const isShown = CsrDeparture.#shownId() === entryId;
      if (target ? target.entryId !== entryId && !isShown : !isShown) return "left";
      if (!target || target.entryId === entryId) {
        const { pathname, search } = target ?? csrLocation;
        if (
          run.hasSentOn &&
          asked.pathname !== undefined &&
          addressOf(pathname, search) !== addressOf(asked.pathname, asked.search ?? "")
        )
          return "left";
        return "again";
      }
      await wait(16);
    }
  }

  #isLeaving(): boolean {
    const target = CsrPendingNavigation.target();
    const { entryId, layout } = this.#option;
    if (!target || target.entryId === entryId) return false;
    return !layout || !target.pathRoute.renderLayouts.some(({ render }) => render === layout);
  }
}
