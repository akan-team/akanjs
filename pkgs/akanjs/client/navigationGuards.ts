import { AkanError } from "akanjs/base";
import { Logger } from "akanjs/common";
import { isSamePath } from "./routePath";

export type NavigationKind = "push" | "replace" | "back" | "pop";

export interface NavigationAttempt {
  /**
   * `pop` is the browser's back or forward; `back` is `router.back()`, a native back button or a swipe. With no page
   * under this one, the last two are a `replace` by the app's first page.
   */
  kind: NavigationKind;
  /**
   * The visitor is going back: a `back`, a `pop` to an earlier entry, or the `replace` that stands in for a back with no
   * page under this one, which a tab bar's `replace` to that same page is not.
   */
  isBack: boolean;
  /** The route on screen, without its locale and basePath, as `/docs/1?tab=a`. */
  from: string;
  /** Where it goes, written the same way; `null` for `back`, whose entry is not known until it arrives. */
  to: string | null;
}

/** Answers `false` to keep the page; a guard that throws or rejects keeps it too. */
export type NavigationGuard = (navigation: NavigationAttempt) => boolean | Promise<boolean>;

export class NavigationRefused extends AkanError<"navigationRefused"> {
  constructor(navigation: NavigationAttempt) {
    super(
      "navigationRefused",
      `A navigation guard kept ${navigation.from} instead of moving to ${navigation.to ?? "the previous page"}`,
    );
    this.name = "NavigationRefused";
  }
}

const pageOf = (route: string) => route.split(/[?#]/)[0];

const isSameMove = (a: NavigationAttempt, b: NavigationAttempt) =>
  a.kind === b.kind && a.isBack === b.isBack && a.from === b.from && a.to === b.to;

export class NavigationGuards {
  #guards = new Set<NavigationGuard>();
  #asking: { navigation: NavigationAttempt; verdict: Promise<boolean> } | null = null;
  /** The guard asked last. */
  #asked: NavigationGuard | null = null;
  #newest: NavigationAttempt | null = null;
  #isNewestWrite = false;
  #deciding: Promise<boolean | null> | null = null;
  /** The last address written while a move was decided on. */
  #written: NavigationAttempt | null = null;

  get size() {
    return this.#guards.size;
  }

  /** Whether a guard still thinks about a move to another page. */
  get isThinking() {
    return !!this.#asking && !this.#isNewestWrite;
  }

  /** Whether a guard still thinks about an address of the page on screen. */
  get isWriteAsked() {
    return !!this.#asking && this.#isNewestWrite;
  }

  /** Whether a guard still thinks about this very move, which is then made once for both. */
  isAsked(navigation: NavigationAttempt) {
    return !!this.#asking && !!this.#newest && isSameMove(this.#newest, navigation);
  }

  /** Whether no other move has been asked about since. */
  isNewest(navigation: NavigationAttempt) {
    return this.#newest === navigation;
  }

  /** Gone with the page it was asked about, a guard may never answer, and holds up no move of the next one. */
  leaveOld(navigation: NavigationAttempt) {
    if (!this.#asking || !this.#asked || this.#guards.has(this.#asked)) return;
    if (!isSamePath(pageOf(this.#asking.navigation.from), pageOf(navigation.from))) this.#asking = null;
  }

  add(guard: NavigationGuard) {
    this.#guards.add(guard);
    return () => {
      this.#guards.delete(guard);
    };
  }

  /** The visitor goes on with no guard left to ask, which takes the place of the move still thought about. */
  overtake(from: string, to: string | undefined) {
    //? The button that answers a guard may close its editor or dialog as well, and take that off the address.
    if (to !== undefined && isSamePath(pageOf(to), pageOf(from))) return;
    this.#newest = null;
    this.#asking = null;
  }

  /** `null` for a move let through once a newer one has been asked for: the newer is made in its place. */
  decide(navigation: NavigationAttempt, isWrite = false): boolean | Promise<boolean | null> {
    this.leaveOld(navigation);
    this.#newest = navigation;
    this.#isNewestWrite = isWrite;
    //? Before the guards are asked: one that moves elsewhere as it refuses has that move decided on next.
    this.#deciding = null;
    const verdict = this.#asking ? this.#decideAfter(this.#asking, navigation) : this.#decide(navigation);
    if (typeof verdict === "boolean") return verdict;
    const deciding = verdict.then((isAllowed) => (isAllowed && this.#newest !== navigation ? null : isAllowed));
    this.#deciding = deciding;
    return deciding;
  }

  /**
   * For an address a page writes by itself while a guard thinks about a move, whose place it does not take: `null` once
   * that move is let through, and asked about where it is refused. `isOvertaken` tells, once what the press of a refused
   * move goes on to ask for is asked about, whether some move was made meanwhile.
   */
  async decideBehind(navigation: NavigationAttempt, isOvertaken: () => Promise<boolean>): Promise<boolean | null> {
    this.#written = navigation;
    let decided: Promise<boolean | null> | null = null;
    while (decided !== this.#deciding) {
      decided = this.#deciding;
      if ((await decided) || (await isOvertaken())) return null;
    }
    return this.#written === navigation ? this.decide(navigation, true) : null;
  }

  //? One at a time, in the order added: a guard that opens a dialog must not meet a second one, or a second ask.
  #decide(navigation: NavigationAttempt): boolean | Promise<boolean> {
    const guards = [...this.#guards];
    for (const [idx, guard] of guards.entries()) {
      const answer = this.#ask(guard, navigation);
      if (answer === false) return false;
      if (answer === true) continue;
      const verdict = this.#decideRest(answer, guards.slice(idx + 1), navigation).finally(() => {
        if (this.#asking === asking) this.#asking = null;
      });
      const asking = { navigation, verdict };
      this.#asking = asking;
      return verdict;
    }
    return true;
  }

  async #decideAfter(
    { navigation, verdict }: { navigation: NavigationAttempt; verdict: Promise<boolean> },
    newer: NavigationAttempt,
  ) {
    const isAllowed = await verdict;
    if (this.#newest !== newer) return null;
    return isSameMove(navigation, newer) ? isAllowed : this.#decide(newer);
  }

  async #decideRest(first: Promise<boolean>, rest: NavigationGuard[], navigation: NavigationAttempt) {
    if (!(await first)) return false;
    for (const guard of rest) if (!(await this.#ask(guard, navigation))) return false;
    return true;
  }

  #ask(guard: NavigationGuard, navigation: NavigationAttempt): boolean | Promise<boolean> {
    this.#asked = guard;
    const refuse = (error: unknown) => {
      Logger.error(`A navigation guard failed, so ${navigation.from} was kept: ${String(error)}`);
      return false;
    };
    try {
      const answer = guard(navigation);
      return answer instanceof Promise ? answer.then((value) => value !== false, refuse) : answer !== false;
    } catch (error) {
      return refuse(error);
    }
  }
}
