import { PendingNavigation, type PendingNavigationEntry } from "../../client/pendingNavigation";
import { withoutHash } from "./rscClientCache";

interface MoveOptions {
  replace?: boolean;
  shallow?: boolean;
  traversal?: boolean;
}

export const pathnameOf = (href: string) => new URL(href).pathname;

let begun: { pending: PendingNavigationEntry; options: MoveOptions } | null = null;

export const beginMove = (target: string, from: string, options: MoveOptions) => {
  const pending = PendingNavigation.begin(target, { from, traversal: options.traversal });
  begun = { pending, options };
  return pending;
};

//? A move loading the rendered path has a query its page was never rendered with. Written over it unasked, that query
//? would show in the address and nowhere in the page, so a shallow change made then loads its page instead.
export const isOverLoadingMove = (options: MoveOptions, renderedHref: string): boolean => {
  const target = options.shallow ? PendingNavigation.target() : null;
  if (target === null || withoutHash(target) === withoutHash(renderedHref)) return false;
  return pathnameOf(target) === pathnameOf(renderedHref);
};

//? The change lands as the move it takes over would have: a push writes no entry until its page commits, so the change
//? is what stacks one.
export const takeOverMove = <Options extends MoveOptions>(options: Options): Options =>
  begun?.pending === PendingNavigation.entry()
    ? { ...options, replace: options.replace && begun?.options.replace }
    : options;
