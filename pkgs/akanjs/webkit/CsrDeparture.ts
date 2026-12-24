import { csrLocation, router, type RouteRender } from "akanjs/client";
import { RouteGuardRuns } from "../client/routeGuardRuns";
import { CsrPendingNavigation } from "./csrPendingNavigation";

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** `again`: the visitor is still on the entry, but a move was given up or changed its address: what ran runs again. */
export type CsrDepartureEnd = "here" | "left" | "again";

interface CsrDepartureOption {
  entryId: string | undefined;
  /** The layout that runs: a move to a page under it leaves it where it is. */
  layout?: RouteRender["render"];
  isOnScreen: () => boolean;
}

/**
 * Whether the visitor is on the way off the entry a route render was started for. On the client `router.redirect` and
 * `router.replace` return instead of throwing, so a render that sent the visitor elsewhere runs on, and what it then
 * draws or throws is not the page's.
 */
export class CsrDeparture {
  readonly #option: CsrDepartureOption;
  readonly #href = csrLocation.href;
  readonly #navigations = router.navigationCount();
  readonly #redirects = router.redirectCount();

  constructor(option: CsrDepartureOption) {
    this.#option = option;
  }

  get hasMoved(): boolean {
    return router.navigationCount() !== this.#navigations;
  }

  get hasRedirected(): boolean {
    return router.redirectCount() !== this.#redirects;
  }

  /** Settles at once unless a move is under way, and then once that move has landed or was given up. */
  async end(): Promise<CsrDepartureEnd> {
    if (this.hasMoved) await CsrDeparture.moveBegun();
    const isLeaving = this.#isLeaving();
    while (this.#isLeaving()) await wait(16);
    //? The page a move left learns it is off screen from an effect, which may run after the move is reported as landed.
    if (isLeaving) await wait(16);
    if (!this.#option.isOnScreen()) return "left";
    const isElsewhere = !this.#option.layout && this.hasMoved && csrLocation.href !== this.#href;
    return isLeaving || isElsewhere ? "again" : "here";
  }

  /** `router.replace` and `router.redirect` begin their move a task after they are called, a guard's once it has ended. */
  static async moveBegun(): Promise<void> {
    await RouteGuardRuns.redirected();
    await wait(0);
  }

  #isLeaving(): boolean {
    const target = CsrPendingNavigation.target();
    const { entryId, layout } = this.#option;
    if (!target || target.entryId === entryId) return false;
    return !layout || !target.pathRoute.renderLayouts.some(({ render }) => render === layout);
  }
}
