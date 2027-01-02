import { csrLocation } from "../../client/csrLocation";
import type {} from "../../client/rscNavigation";
import { writeRscShallowQuery } from "../../client/rscShallowQuery";
import { parseSearchParams } from "../../common/parseSearchParams";
import { normalizeHref, withoutHash } from "./rscClientCache";
import { RscDocumentLoad } from "./rscDocumentLoad";
import { entryWritten, pathnameOf } from "./rscLoadingMove";
import { RscFetchFailed } from "./rscMoveErrors";
import type { RscScrollRestoration } from "./rscScrollRestoration";

interface RouterEntryState {
  __akanRouter?: { shallow?: boolean; rendered?: string };
}

export interface RscHistoryMoves {
  /** Ends a navigation on its way, where the entry moved to shows the page already on screen. */
  keepPage: () => void;
  /** Told of a page the server did not answer for, with the entry it was asked for still the current one. */
  unanswered: () => void;
}

/** The browser's history entries as the router writes and follows them, and the render the page on screen came from. */
export class RscHistory {
  /** The href the page on screen was rendered for; a shallow entry changes the query without rendering anything. */
  renderedHref = normalizeHref(window.location.href);
  readonly #scroll: RscScrollRestoration;
  #isTraversalCut = false;

  constructor(scroll: RscScrollRestoration) {
    this.#scroll = scroll;
  }

  /** The href an entry's page was rendered for, the entry being the one the address names. */
  static renderedOf(state: unknown): string | undefined {
    const entry = (state as RouterEntryState | null)?.__akanRouter;
    return entry?.shallow ? entry.rendered : normalizeHref(window.location.href);
  }

  commit(target: string, replace: boolean | undefined, rendered = target): void {
    this.#write(target, !!replace, rendered === target ? undefined : rendered);
    entryWritten();
    this.#isTraversalCut = false;
    this.renderedHref = rendered;
    this.#showShallowQuery(target);
  }

  /** Writes the entry without asking the server for the page; only a change that keeps the rendered path qualifies. */
  writeShallow(target: string, replace: boolean | undefined): boolean {
    if (pathnameOf(target) !== pathnameOf(this.renderedHref)) return false;
    this.#write(target, !!replace, this.renderedHref);
    this.#isTraversalCut = false;
    this.#scroll.shownAt();
    this.#showShallowQuery(target);
    return true;
  }

  listen({ keepPage, unanswered }: RscHistoryMoves): void {
    window.addEventListener("popstate", (event) => {
      const here = normalizeHref(window.location.href);
      const scrollY = this.#scroll.traverseTo(event.state);
      //? A shallow entry shows the render that was on screen when it was written, which a later same-path push replaces.
      if (withoutHash(RscHistory.renderedOf(event.state)) !== withoutHash(this.renderedHref))
        this.#traverse(event.state, scrollY, unanswered);
      else {
        //? Still a navigation: one in flight would otherwise commit its page onto the entry this move landed on.
        keepPage();
        this.#scroll.shownAt();
        this.#showShallowQuery(here);
        if (scrollY !== undefined) this.#scroll.scrollTo(scrollY);
      }
      window.setTimeout(() => {
        if (globalThis.__AKAN_DEV_SYNC_NAVIGATION_APPLYING__) return;
        const href = globalThis.__AKAN_GET_SYNC_ROUTE_HREF__?.(window.location.href) ?? window.location.href;
        globalThis.__AKAN_DEV_SYNC_NAVIGATION__?.(href, "pop");
      }, 0);
    });
  }

  /** A move began over a Back or Forward still loading, whose entry the address names already. */
  traversalCut(): void {
    this.#isTraversalCut = true;
  }

  /** Whether the address is that of a page a cut Back or Forward was loading, with another one on screen. */
  get #isAhead(): boolean {
    const rendered = RscHistory.renderedOf(window.history.state);
    return this.#isTraversalCut && withoutHash(rendered) !== withoutHash(this.renderedHref);
  }

  /** Where the page a cut Back or Forward was loading had been left; none where the address is the page on screen's. */
  get offsetAhead(): number | undefined {
    return this.#isAhead ? (this.#scroll.offsetOf(window.history.state) ?? 0) : undefined;
  }

  /** Goes on with the Back or Forward that a move given up since had cut; `false` where there is none. */
  openAddress(unanswered: () => void): boolean {
    const { state } = window.history;
    if (!this.#isAhead || this.#scroll.isReturning) return false;
    this.#traverse(state, this.#scroll.offsetOf(state), unanswered);
    return true;
  }

  // The URL already moved, so a refused route falls back to the document route's real not-found page.
  #traverse(state: unknown, scrollY: number | undefined, unanswered: () => void): void {
    const entry = (state as RouterEntryState | null)?.__akanRouter;
    this.#isTraversalCut = false;
    void globalThis
      .__AKAN_RSC_NAVIGATE__?.(window.location.href, {
        replace: true,
        scrollToTop: false,
        scrollY,
        traversal: true,
        rendered: entry?.shallow ? entry.rendered : undefined,
      })
      ?.catch((error: unknown) => {
        if (!RscFetchFailed.isUnanswered(error)) RscDocumentLoad.start(window.location.href, true, error);
        else if (this.#scroll.returnToShown()) globalThis.__AKAN_RSC_MOVE_UNANSWERED__?.();
        else unanswered();
      });
  }

  #write(target: string, replace: boolean, shallowOver?: string): void {
    const entry = replace ? this.#scroll.replaceEntry() : this.#scroll.pushEntry();
    const state = { __akanRouter: { ...entry, ...(shallowOver ? { shallow: true, rendered: shallowOver } : {}) } };
    if (replace) csrLocation.replace(state, target);
    else csrLocation.push(state, target);
  }

  //? A shallow entry draws nothing, so its query reaches the page on screen only through this; back on the render, none.
  #showShallowQuery(href: string): void {
    const isRender = withoutHash(href) === withoutHash(this.renderedHref);
    writeRscShallowQuery(isRender ? null : parseSearchParams(new URL(href).search));
  }
}
