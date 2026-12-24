import { AkanError } from "akanjs/base";
import { Logger } from "akanjs/common";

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

const isSameMove = (a: NavigationAttempt, b: NavigationAttempt) =>
  a.kind === b.kind && a.isBack === b.isBack && a.from === b.from && a.to === b.to;

export class NavigationGuards {
  #guards = new Set<NavigationGuard>();
  #asking: { navigation: NavigationAttempt; verdict: Promise<boolean> } | null = null;
  #newest: NavigationAttempt | null = null;

  get size() {
    return this.#guards.size;
  }

  add(guard: NavigationGuard) {
    this.#guards.add(guard);
    return () => {
      this.#guards.delete(guard);
    };
  }

  /** `null` for a move let through once a newer one has been asked for: the newer is made in its place. */
  decide(navigation: NavigationAttempt): boolean | Promise<boolean | null> {
    this.#newest = navigation;
    const verdict = this.#asking ? this.#decideAfter(this.#asking, navigation) : this.#decide(navigation);
    if (typeof verdict === "boolean") return verdict;
    return verdict.then((isAllowed) => (isAllowed && this.#newest !== navigation ? null : isAllowed));
  }

  //? One at a time, in the order added: a guard that opens a dialog must not meet a second one, or a second ask.
  #decide(navigation: NavigationAttempt): boolean | Promise<boolean> {
    const guards = [...this.#guards];
    for (const [idx, guard] of guards.entries()) {
      const answer = NavigationGuards.#ask(guard, navigation);
      if (answer === false) return false;
      if (answer === true) continue;
      const verdict = NavigationGuards.#decideRest(answer, guards.slice(idx + 1), navigation).finally(() => {
        this.#asking = null;
      });
      this.#asking = { navigation, verdict };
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

  static async #decideRest(first: Promise<boolean>, rest: NavigationGuard[], navigation: NavigationAttempt) {
    if (!(await first)) return false;
    for (const guard of rest) if (!(await NavigationGuards.#ask(guard, navigation))) return false;
    return true;
  }

  static #ask(guard: NavigationGuard, navigation: NavigationAttempt): boolean | Promise<boolean> {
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
