import { PendingNavigation, type PendingNavigationEntry } from "../../client/pendingNavigation";
import { withoutHash } from "./rscClientCache";

interface MoveOptions {
  replace?: boolean;
  scrollToTop?: boolean;
  shallow?: boolean;
  traversal?: boolean;
}

export const pathnameOf = (href: string) => new URL(href).pathname;

export class RscLoadingMove {
  static #begun: { pending: PendingNavigationEntry; replace?: boolean; scrollToTop?: boolean } | null = null;

  static begin(target: string, from: string, { replace, scrollToTop, traversal }: MoveOptions) {
    const pending = PendingNavigation.begin(target, { from, traversal });
    RscLoadingMove.#begun = { pending, replace, scrollToTop };
    return pending;
  }

  //? A move loading the rendered path has a query its page was never rendered with. Written over it unasked, that query
  //? would show in the address and nowhere in the page, so a shallow change made then loads its page instead.
  static isOver(options: MoveOptions, renderedHref: string): boolean {
    const target = options.shallow ? PendingNavigation.target() : null;
    if (target === null || withoutHash(target) === withoutHash(renderedHref)) return false;
    return pathnameOf(target) === pathnameOf(renderedHref);
  }

  //? The change lands as the move it takes over would have: a push writes no entry until its page commits, so the change
  //? is what stacks one.
  static takeOver<Options extends MoveOptions>(options: Options): Options {
    const begun = RscLoadingMove.#begun;
    if (!begun || begun.pending !== PendingNavigation.entry()) return options;
    return { scrollToTop: begun.scrollToTop, ...options, replace: !!options.replace && !!begun.replace };
  }
}
