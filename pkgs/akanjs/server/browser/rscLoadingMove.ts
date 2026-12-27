import { PendingNavigation, type PendingNavigationEntry } from "../../client/pendingNavigation";
import { VisitorMove } from "../../client/visitorMove";
import { withoutHash } from "./rscClientCache";

interface MoveOptions {
  replace?: boolean;
  shallow?: boolean;
  traversal?: boolean;
  rendered?: string;
  press?: object | null;
}

export const pathnameOf = (href: string) => new URL(href).pathname;

let begun: PendingNavigationEntry | null = null;

export const beginMove = (target: string, from: string, options: MoveOptions, drop: () => void) => {
  begun = PendingNavigation.begin(target, { from, traversal: options.traversal, press: options.press });
  if (!options.replace) begun.drop = drop;
  return begun;
};

//? A move loading the rendered path has a query its page was never rendered with. Written over it unasked, that query
//? would show in the address and nowhere in the page, so a shallow change made then loads its page instead.
export const isOverLoadingMove = (options: MoveOptions, renderedHref: string): boolean => {
  const target = options.shallow ? PendingNavigation.target() : null;
  if (target === null || withoutHash(target) === withoutHash(renderedHref)) return false;
  return pathnameOf(target) === pathnameOf(renderedHref);
};

//? Like `history.replaceState`, a shallow replace leaves the page pressed before it on its way: that one is written only
//? as it commits, over the address written here. A Back has moved the address already.
export const keepsMoveOnItsWay = ({ replace, press }: MoveOptions, isLeavingPage: boolean): boolean => {
  const moving = PendingNavigation.entry();
  return !!replace && isLeavingPage && !moving?.traversal && !VisitorMove.isLater(press, moving);
};

export const entryWritten = () => {
  if (begun) begun.drop = undefined;
};

//? A move refused as a bare 404 is still pending while the redirect of the page it was made from runs, which is that
//? page's own.
export const forgetMove = () => {
  begun = null;
};

//? A push writes no entry until its page commits, so a replace asked over one is what stacks it: written as a replace, it
//? would take the entry of the page the push was made from. One that rewrites that page's own address leaves it unmade.
export const takeOverMove = <Options extends MoveOptions>(
  options: Options,
  target: string,
  renderedHref: string,
): Options => {
  if (!options.replace || options.traversal || !begun?.drop) return options;
  if (begun !== PendingNavigation.entry()) return options;
  const isLeaving = pathnameOf(begun.href) !== pathnameOf(renderedHref);
  const isOwnRewrite = isLeaving
    ? pathnameOf(target) === pathnameOf(renderedHref)
    : withoutHash(target) === withoutHash(renderedHref);
  return isOwnRewrite ? options : { ...options, replace: false };
};
