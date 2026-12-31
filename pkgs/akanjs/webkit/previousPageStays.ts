import type { Location } from "akanjs/client";

//? A page switched in place (`transition: "none"`, a tab bar's tab) is drawn out of sight first and swapped in once its
//? layers are drawn: swapped at once, it showed each async layer's loading fallback for a frame or more, a flash on
//? every first visit. A 300ms wait still flashed: a tab under an async layout drew past it on a phone, and the screen
//? turned to the layout's fallback and back. The tab bar marks the press at once from the pending move, so the wait
//? ends only at a page that never draws, which then swaps in with its fallbacks; a page sets its own end to it with
//? `previousPageStays`. A sliding page does not wait: held for its data, a tap paused before anything moved and still
//? slid in with its fallbacks.
const PAGE_DRAWN_TIMEOUT_MS = 2000;

/** How long what was on screen before the page stays there while the page is drawn. */
export const previousPageStaysMs = ({ pathRoute }: Pick<Location, "pathRoute">): number => {
  const { previousPageStays = PAGE_DRAWN_TIMEOUT_MS } = pathRoute.pageState;
  return previousPageStays === "untilDrawn" ? Number.POSITIVE_INFINITY : previousPageStays;
};

/** The same where the address has moved already, as on a back: what is on screen is not of it, so it has an end. */
export const previousPageStaysLandedMs = (to: Pick<Location, "pathRoute">): number =>
  Math.min(previousPageStaysMs(to), PAGE_DRAWN_TIMEOUT_MS);
