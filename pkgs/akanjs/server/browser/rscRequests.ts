import { pageKeyOf } from "./rscClientCache";
import { RscDocumentLoad } from "./rscDocumentLoad";
import { RscOwedRefresh } from "./rscOwedRefresh";

/** The page requests of a tab, of which only the last one counts. */
export class RscRequests {
  #navId = 0;
  #refreshNavId: number | undefined;
  #lastAskedNavId = 0;
  #pending: { navId: number; controller: AbortController; target: string } | null = null;
  readonly #owedRefresh = new RscOwedRefresh(() => globalThis.__AKAN_RSC_REFRESH__?.());

  get navId() {
    return this.#navId;
  }

  get isPending() {
    return !!this.#pending;
  }

  get pendingTarget() {
    return this.#pending?.target;
  }

  isPendingOf(navId: number) {
    return this.#pending?.navId === navId;
  }

  isRefresh(navId: number) {
    return navId === this.#refreshNavId;
  }

  isLastAsked(navId: number) {
    return navId === this.#lastAskedNavId;
  }

  /** Whether the request on its way leads off the page rendered for `renderedHref`. */
  isLeaving(renderedHref: string) {
    const pending = this.#pending;
    return !!pending && !this.isRefresh(pending.navId) && pending.target !== pageKeyOf(renderedHref);
  }

  //? Only a request whose page has not committed is cut: a committed one may still stream the Suspense content on screen.
  supersede(): number {
    this.#pending?.controller.abort();
    this.#pending = null;
    return ++this.#navId;
  }

  //? A page navigation started after a fallback supersedes its document load, or follows a `beforeunload` that kept the
  //? page; a refresh does not, since a timer can start one while that document is still loading.
  supersedeForMove(): number {
    RscDocumentLoad.isUnderWay = false;
    return this.supersede();
  }

  supersedeForRefresh(): number {
    this.#refreshNavId = this.supersede();
    return this.#refreshNavId;
  }

  signalOf(navId: number, target: string): AbortSignal {
    this.#lastAskedNavId = navId;
    const controller = new AbortController();
    this.#pending = { navId, controller, target: pageKeyOf(target) };
    return controller.signal;
  }

  settle(navId: number): void {
    if (!this.isPendingOf(navId)) return;
    this.#pending = null;
    this.settleOwedRefresh();
  }

  oweRefresh(): Promise<void> {
    return this.#owedRefresh.owe();
  }

  settleOwedRefresh(): void {
    void this.#owedRefresh.settle({ dropped: RscDocumentLoad.isUnderWay });
  }
}
