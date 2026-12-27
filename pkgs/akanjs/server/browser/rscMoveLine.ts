import { PendingNavigation, type PendingNavigationEntry } from "../../client/pendingNavigation";
import { RedirectCircle } from "../../client/redirectCircle";
import { RscSilence } from "./rscBody";
import { pageKeyOf } from "./rscClientCache";
import { isBuildBundle } from "./rscClientChunks";
import { RscDocumentLoad } from "./rscDocumentLoad";
import type { RscRefreshRetry } from "./rscRefreshRetry";
import type { RscScrollRestoration } from "./rscScrollRestoration";

interface RscMoveLineOptions {
  scroll: RscScrollRestoration;
  retry: RscRefreshRetry;
  isCurrent: () => boolean;
}

/** The line of one page change, from its press to the last row of its page. */
export class RscMoveLine {
  static #drawnPage: object | null = null;
  static #awaited: { line: RscMoveLine; page: object } | null = null;
  static #undrawn: RscMoveLine | null = null;
  readonly silence: RscSilence | undefined;
  readonly #pending: PendingNavigationEntry;
  readonly #options: RscMoveLineOptions;
  #isDrawn = false;
  #isLost = false;
  #isLeft = false;
  #entryIdx: number | null = null;

  constructor(pending: PendingNavigationEntry, options: RscMoveLineOptions) {
    this.#pending = pending;
    this.#options = options;
    //? A page is waited for until it is drawn, past which a part may come as late as it likes. Only a build answers at
    //? once: `akan start` builds the page first.
    const silence = isBuildBundle() ? new RscSilence() : undefined;
    this.silence = silence;
    void PendingNavigation.left(pending).then(() => silence?.end());
  }

  /** The root drew `page`, which ends the move that waited for it. */
  static pageDrawn(page: object) {
    RscMoveLine.#drawnPage = page;
    RscMoveLine.patchDrawn(page);
  }

  static patchDrawn(page: object) {
    const awaited = RscMoveLine.#awaited;
    if (awaited?.page !== page) return;
    RscMoveLine.#awaited = null;
    awaited.line.drawn();
  }

  /** Whether the page a move handed to React waits to be drawn, with the one before it still on screen. */
  static isUndrawn(): boolean {
    return !!RscMoveLine.#undrawn;
  }

  /** The page still on screen, which a move laid and not drawn has taken the address of. */
  static shownHref(rendered: string): string {
    const undrawn = RscMoveLine.#undrawn;
    return (undrawn && undrawn.#pending.from) ?? rendered;
  }

  /** A refresh laid `page` over the one a move laid and React has not drawn: the move ends with this one. */
  static laidOver(page: object) {
    if (RscMoveLine.#undrawn) RscMoveLine.#awaited = { line: RscMoveLine.#undrawn, page };
  }

  /** Gives up the page a move laid and React has not drawn: the address goes back to the page still on screen. */
  static giveUp() {
    const undrawn = RscMoveLine.#undrawn;
    if (!undrawn || undrawn.#isLeft) return;
    undrawn.#isLeft = true;
    undrawn.#leave();
  }

  /** The page of `href` is never drawn; its address stays while another move, which writes its own, is in flight. */
  static lose(href: string) {
    const undrawn = RscMoveLine.#undrawn;
    if (undrawn && pageKeyOf(undrawn.#pending.href) === pageKeyOf(href)) undrawn.#isLost = true;
    RscMoveLine.leaveLost();
  }

  /**
   * One that is only slow keeps its address: it is drawn once its files are in. So does one under a document load, which a
   * step in the history calls off, in Chromium when it comes a moment later and in WebKit when it comes at once.
   */
  static leaveLost() {
    if (RscDocumentLoad.isUnderWay) return;
    const undrawn = RscMoveLine.#undrawn;
    if (undrawn && undrawn.#isLost && !PendingNavigation.entry()) RscMoveLine.giveUp();
  }

  /** The address of a lost page before it, kept while this move was in flight, goes back. */
  static endedWithoutPage(pending: PendingNavigationEntry) {
    PendingNavigation.end(pending);
    RscMoveLine.leaveLost();
  }

  drawnWith(page: object) {
    RscMoveLine.#awaited = { line: this, page };
  }

  /** The move wrote its entry and handed its page to React, which draws it once what stands above any fallback is in. */
  laid(page: object) {
    this.#entryIdx = this.#options.scroll.entryIdx;
    if (this.#isDrawn) this.#options.scroll.shownAt(this.#entryIdx);
    else RscMoveLine.#undrawn = this;
    //? React draws a transition later, and a replay of the page on screen, or of the one under its patch, draws nothing.
    if (page === RscMoveLine.#drawnPage) RscMoveLine.pageDrawn(page);
    this.#options.retry.mend(page, () => (this.isHeld() ? this.#undo() : this.#options.isCurrent()));
  }

  drawn() {
    this.#isDrawn = true;
    if (RscMoveLine.#undrawn === this) RscMoveLine.#undrawn = null;
    RedirectCircle.drawn();
    RscDocumentLoad.pageDrawn(this.#pending.href);
    if (this.#entryIdx !== null) this.#options.scroll.shownAt(this.#entryIdx);
    this.#options.scroll.arrived();
    PendingNavigation.end(this.#pending);
  }

  //? Broken here, the page's rows are left waiting: React keeps the page on screen for them, where one of them failing
  //? above every boundary would leave the document blank.
  readonly isHeld = () => this.#entryIdx !== null && !this.#isDrawn;

  /** Answers whether a refresh is owed instead: another press is on its way over this one. */
  #undo(): boolean {
    if (PendingNavigation.entry() !== this.#pending) return true;
    globalThis.__AKAN_RSC_MOVE_UNANSWERED__?.();
    return this.#leave();
  }

  #leave(): boolean {
    PendingNavigation.end(this.#pending);
    if (this.#options.scroll.returnToShown()) return false;
    const { from } = this.#pending;
    if (!from) return true;
    void globalThis
      .__AKAN_RSC_NAVIGATE__?.(from, { replace: true, scrollToTop: false })
      ?.catch(() => this.#options.retry.failed());
    return false;
  }
}
