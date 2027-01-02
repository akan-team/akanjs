"use client";
import type { Location, RouteOptions } from "akanjs/client";
import { LaidUnder } from "../client/laidUnder";
import type { LangTurnOptions } from "../client/langTurn";
import { isSamePath as isSamePathname } from "../client/routePath";
import type { EntryWrite } from "./csrCommit";
import { CsrInstances } from "./CsrInstances";
import { CsrServer } from "./CsrServer";
import { CsrSlide } from "./csrSlide";
import { CsrStack } from "./CsrStack";
import type { CsrLocationState } from "./useCsrLocationState";
import type { CsrRefs } from "./useCsrRefs";

/** The move on its way that a new one takes the place of. */
export interface ReplacedMove {
  to?: Location;
  /** The pages a link laid under it, which the new one is made over as well. */
  under?: string[];
}

interface AskedMove {
  asked: "push" | "replace";
  href: string;
  options?: RouteOptions;
  replaced: ReplacedMove;
}

const entryOf = (
  requested: "push" | "replace",
  from: Location,
  target: Location,
  { cachedLocationMap }: CsrLocationState["history"]["current"],
  options: RouteOptions | undefined,
) => {
  //? A push that changes only the query or hash of the page on screen is that page in another state (a filter, a day, an
  //? open record), not a screen to stack: it rewrites the entry as a replace does, so one back leaves it.
  const isElsewhere = CsrServer.isElsewhere(from.entryId);
  const isSamePage = !isElsewhere && isSamePath(target, from);
  const kind = requested === "push" && isSamePage ? "replace" : requested;
  //? A replace within one route rewrites the entry it is on, so the page on screen stays mounted; a `cache` page visited
  //? again at the same address is the location it keeps, so nothing it reads changes as it comes back. The same route on
  //? another server is another page.
  const isSameRoute = kind === "replace" && !isElsewhere && target.pathRoute.path === from.pathRoute.path;
  //? Under an id of its own, another address of a page that stays mounted is drawn ahead as a push to it is.
  const isDrawnAhead = !isSamePage && !options?.shallow && CsrInstances.stays(target);
  if (isSameRoute && !isDrawnAhead) return { kind, toLocation: { ...target, entryId: from.entryId } };
  const kept = target.pathRoute.pageState.cache ? cachedLocationMap.get(target.pathRoute.path) : undefined;
  const isKept =
    !!kept &&
    !CsrServer.isElsewhere(kept.entryId) &&
    isSamePathname(kept.pathname, target.pathname) &&
    kept.search === target.search &&
    kept.hash === target.hash;
  return { kind, toLocation: isKept ? kept : target };
};

const pathnameOf = (href: string) => href.split(/[?#]/)[0];

//? The page on screen may be the lowest one a launch link lays: it stays as it is, and the rest goes over it.
const approachOf = (asked: "push" | "replace", under: string[], from: Location) => {
  if (asked === "push") {
    const at = under.findIndex((page) => isSamePathname(pathnameOf(page), from.pathname));
    return { requested: asked, under: under.slice(at + 1) };
  }
  return under[0] === from.href ? { requested: "push" as const, under: under.slice(1) } : { requested: asked, under };
};

/** Whether `target` is the page of the same path, though the app may call another server by now. */
export const isSamePath = (target: Location, page: Location) =>
  isSamePathname(target.pathname, page.pathname) && target.pathRoute.path === page.pathRoute.path;

export const isSamePage = (target: Location, page: Location) =>
  isSamePath(target, page) && !CsrServer.isElsewhere(page.entryId);

export const landingOf = (
  { pageContentRef }: Pick<CsrRefs, "pageContentRef">,
  { getCurrentLocation, getLocation, history }: CsrLocationState,
  { asked, href, options, replaced }: AskedMove,
) => {
  const fromLocation = getCurrentLocation();
  const target = getLocation(href);
  //? A link to the page on screen, or whose page sends the visitor back to it, opens nothing, so nothing goes under.
  const isOnScreen = (!!replaced.under || asked === "push") && isSamePage(target, fromLocation);
  const laid = isOnScreen ? undefined : (replaced.under ?? LaidUnder.ofLink(options));
  const { requested, under } = approachOf(asked, laid ?? [], fromLocation);
  const { kind, toLocation: landing } = entryOf(requested, fromLocation, target, history.current, options);
  const isOwnRewrite = !!options?.shallow && !!replaced.to && isSamePage(target, replaced.to);
  const toLocation = isOwnRewrite ? { ...target, entryId: replaced.to?.entryId } : landing;
  const scrollTop = pageContentRef.current?.scrollTop ?? 0;
  //? By the route as it is now: a page a `cache` route keeps still has the one it was first opened with.
  const isStill = CsrSlide.settleMove(kind, fromLocation, { ...toLocation, pathRoute: target.pathRoute });
  const slides = !isStill && CsrStack.keyOf(toLocation) !== CsrStack.keyOf(fromLocation);
  const { scrollToTop, staysInPlace }: LangTurnOptions = options ?? {};
  const entry: EntryWrite = { kind, href, toLocation, under, scrollTop, scrollToTop, staysInPlace };
  return { fromLocation, entry, slides, isLink: !!laid };
};
