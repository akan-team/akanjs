import { type History, isRedirectMove, type Location, type RouteOptions } from "akanjs/client";
import { Logger } from "akanjs/common";
import { LaidUnder } from "../client/laidUnder";
import { BrowserEntry } from "./browserEntry";
import { isSamePath } from "./csrLanding";
import { CsrPendingNavigation } from "./csrPendingNavigation";
import { CsrServer } from "./CsrServer";
import { dropWaiting, makeWaiting } from "./csrWaiting";
import { RouteRun } from "./RouteRun";
import type { CsrRefs, WaitingNavigation } from "./useCsrRefs";

//? Well over the longest slide: a spring never comes back once its page is gone, nor does a native keyboard asked to
//? hide as the app is suspended.
const playWaitMs = 1000;

interface LeaveOption {
  history: { readonly current: History };
  /** Its place in the stack, which may hold a kept page twice. */
  idx: number;
  /** The page the back takes off the screen. */
  page: Location;
  to: Location | undefined;
  /** The browser's own back, which has moved its entry before the page slides away. */
  isAhead?: boolean;
}

/** A back on its way, the app's or the browser's own, from the press until the stack and the browser have both landed. */
export class CsrLeave {
  readonly #refs: CsrRefs;
  readonly #history: LeaveOption["history"];
  readonly #idx: number;
  readonly #page: Location;
  readonly #to: Location | undefined;
  isAhead: boolean;
  readonly landed: Promise<void>;
  #land: () => void = () => undefined;
  #write: () => void = () => undefined;

  private constructor(refs: CsrRefs, { history, idx, page, to, isAhead = false }: LeaveOption) {
    this.#refs = refs;
    this.#history = history;
    this.#idx = idx;
    this.#page = page;
    this.#to = to;
    this.isAhead = isAhead;
    this.landed = new Promise((resolve) => (this.#land = resolve));
  }

  static begin(refs: CsrRefs, option: LeaveOption): CsrLeave {
    const leave = new CsrLeave(refs, option);
    refs.leave.current = leave;
    return leave;
  }

  /** The browser stands on another entry than the stack: one written now would be the wrong one. */
  get isSplit(): boolean {
    return this.isAhead || !BrowserEntry.isOnTop(this.#history.current);
  }

  /** Has the page under it write its address once the browser stands on its entry. */
  write(write: () => void): Promise<void> {
    this.#write = write;
    return this.landed;
  }

  /** Plays `steps` one by one; one that fails or never ends holds up neither the stack nor the next press. */
  async play(steps: ((() => Promise<void> | undefined) | false)[]) {
    let isOver = false;
    const played = async () => {
      for (const step of steps) if (step && !isOver) await step();
    };
    const failed = (error: unknown) => Logger.error(`[csr] the back's animation failed: ${String(error)}`);
    await Promise.race([played().catch(failed), new Promise((resolve) => setTimeout(resolve, playWaitMs))]);
    isOver = true;
  }

  /** Makes what waited for it. */
  end() {
    this.#land();
    if (this.#refs.leave.current !== this) return;
    this.#refs.leave.current = null;
    this.#write();
    const { pendingNavigation, waitingNavigation } = this.#refs;
    if (this.#isOfPageLeft(waitingNavigation.current)) dropWaiting(this.#refs);
    //? A page that rewrote its address as it left is not drawn again, which would have ended that move.
    if (!pendingNavigation.current && !waitingNavigation.current) CsrPendingNavigation.end();
    makeWaiting(this.#refs);
  }

  /** Whether it is the redirect of a page the browser has gone on from before that redirect could be made. */
  #isOfPageLeft(waiting: WaitingNavigation | null): boolean {
    const isRedirect = !!waiting && isRedirectMove(waiting.options);
    return isRedirect && RouteRun.askerOf(waiting.options) === this.#page.entryId && !this.isOf(this.#history.current);
  }

  isOf({ locations, idx }: History): boolean {
    return idx === this.#idx && locations[idx].entryId === this.#page.entryId;
  }

  takes(history: History, drawn: Location): boolean {
    //? A second back asked for while this page leaves would take the one under it off the stack too. A browser that
    //? has gone forward again meanwhile brings it back, and only then is it left.
    if (this.isOf(history) && (!this.isAhead || !BrowserEntry.isOnTop(history))) return true;
    //? Until the page under is drawn, only the one just left can have asked for it.
    const { entryId } = history.locations[history.idx];
    return entryId === this.#to?.entryId && entryId !== drawn.entryId;
  }

  /**
   * Whether it is the address of the page just left, asked for as the browser's own back landed on another, or of a page
   * of the last server being left: written, that would open the page anew in place of the one under it.
   */
  hasLeft(target: Location, location: Location, options: RouteOptions | undefined): boolean {
    if (!options?.shallow || !isSamePath(target, this.#page)) return false;
    return location.entryId === this.#page.entryId
      ? CsrServer.isElsewhere(location.entryId)
      : !isSamePath(target, location);
  }

  /** Whether a move is made only once this has landed: it is to the page being left or the one under it, or of the latter. */
  holds(history: History, target: Location, options: RouteOptions | undefined, isPressed: boolean): boolean {
    const asker = RouteRun.askerOf(options);
    const isOnPage = this.isOf(history);
    const isOfPage = isSamePath(target, this.#page);
    const isOwn = asker ? asker === this.#page.entryId : !isPressed && !isRedirectMove(options);
    if (isOfPage && (isOwn || options?.shallow) && isOnPage) return false;
    //? A page pressed as the browser's own back plays is drawn ahead meanwhile, which a slide on its way does not allow.
    if (this.isSplit && (!isOnPage || this.#refs.navigationLocked.current)) return true;
    if (!isOnPage) return false;
    //? A page its route keeps is mounted once for all its addresses, so none is drawn ahead beside the one coming back.
    const isOfPageUnder = target.pathRoute.path === this.#to?.pathRoute.path;
    //? What a link lays under its page is told by the page it was pressed on, and is not to be laid on that page twice.
    const laysUnder = LaidUnder.of(options).length > 0;
    return laysUnder || isOfPage || isOfPageUnder || (!!asker && asker === this.#to?.entryId);
  }
}
