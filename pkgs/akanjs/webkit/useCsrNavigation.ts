"use client";
import { debugFrame, type LocationState, type NavigationIntent, type RouteOptions } from "akanjs/client";
import { useCallback } from "react";
import { LaidUnder } from "../client/laidUnder";
import { VisitorMove } from "../client/visitorMove";
import { commitWhenDrawn, commitWhenFrameReady, type CsrCommitInput, writeEntry } from "./csrCommit";
import { isSamePath, landingOf, type ReplacedMove } from "./csrLanding";
import { CsrLinkOpening } from "./CsrLinkOpening";
import { CsrMoves } from "./CsrMoves";
import { CsrPageReadiness } from "./csrPageReadiness";
import { CsrPendingNavigation } from "./csrPendingNavigation";
import { CsrSlide } from "./csrSlide";
import { CsrStack } from "./CsrStack";
import { dropWaiting, pressedBefore, queueMove } from "./csrWaiting";
import type { CsrKeyboard } from "./useCsrKeyboard";
import { prepareForFrameTransition } from "./useFrameRuntime";
import { useBroadcastSyncNavigation } from "./useSyncNavigation";

interface CsrNavigationInput extends CsrCommitInput {
  keyboard: CsrKeyboard;
}

const useFrameTransitionStart = ({
  setTransitionPageStateSnapshot,
  refs: { pageStateByPathRef },
  nav: { getLocation },
  frame: { resolvedLocation },
  keyboard: { keyboardFrame },
}: CsrNavigationInput) => {
  const shouldPrepareFrameTransition = useCallback(
    (nextHref?: string) => {
      if (keyboardFrame.visible) return true;
      if (!nextHref) return CsrSlide.motionOf(resolvedLocation) !== "none";
      const nextLocation = getLocation(nextHref);
      return CsrSlide.motionOf(resolvedLocation) !== "none" || nextLocation.pathRoute.pageState.transition !== "none";
    },
    [getLocation, keyboardFrame.visible, resolvedLocation],
  );
  const startFrameTransition = useCallback(async () => {
    const snapshot = new Map(pageStateByPathRef.current);
    setTransitionPageStateSnapshot(snapshot);
    window.setTimeout(() => setTransitionPageStateSnapshot(null), 360);
    await prepareForFrameTransition();
  }, []);
  return { shouldPrepareFrameTransition, startFrameTransition };
};

//? Like `history.replaceState` in a browser, a shallow move stops no other on its way: what the visitor pressed is made
//? over the address it writes.
const rewriteUnder = (
  { refs: { pendingNavigation, waitingNavigation, pageContentRef }, nav }: CsrNavigationInput,
  href: string,
  options: RouteOptions | undefined,
) => {
  if (!options?.shallow || !(pendingNavigation.current || waitingNavigation.current)) return false;
  const from = nav.getCurrentLocation();
  const target = nav.getLocation(href);
  if (!isSamePath(target, from)) return false;
  if (from.href === href) return true;
  const toLocation = { ...target, entryId: from.entryId };
  const scrollTop = pageContentRef.current?.scrollTop ?? 0;
  writeEntry(nav, { kind: "replace", href, toLocation, under: [], scrollTop, scrollToTop: options.scrollToTop });
  nav.setLocationState((current) => ({ ...current, location: nav.getCurrentLocation() }));
  return true;
};

const beginMove = (
  {
    slots,
    refs: { navigationIntentId, pendingNavigation },
    nav: { prevLocation, setLocationState },
  }: CsrNavigationInput,
  { fromLocation, entry, slides, isLink }: ReturnType<typeof landingOf>,
) => {
  const { kind, href, toLocation, under, scrollTop, scrollToTop } = entry;
  const intent: NavigationIntent = {
    id: ++navigationIntentId.current,
    kind,
    from: fromLocation,
    to: toLocation,
    scrollTop,
    scrollToTop,
    createdAt: Date.now(),
  };
  if (isLink) LaidUnder.keep(intent, under);
  pendingNavigation.current = intent;
  void CsrMoves.open(intent);
  debugFrame(slides ? "navigation.intent" : "navigation.drawAhead", {
    id: intent.id,
    kind,
    from: fromLocation.href,
    to: href,
  });
  slots.clearPendingSlots();
  setLocationState({
    location: fromLocation,
    prevLocation,
    pendingLocation: toLocation,
    navigationIntent: intent,
    phase: "preparing",
  });
  return intent;
};

export const useCsrNavigation = (input: CsrNavigationInput) => {
  const { viewport, slots, refs, nav } = input;
  const { clearPendingSlots, promotePendingSlots } = slots;
  const { navigationLocked, pendingNavigation, pageContentRef } = refs;
  const { getLocation, getCurrentLocation, getPrevLocation, setLocationState, prevLocation } = nav;
  const { shouldPrepareFrameTransition, startFrameTransition } = useFrameTransitionStart(input);
  //? A page asked for while a Back played the leave is still on its way as that Back lands: dropped from the stack here,
  //? it would never be drawn, and would open only once the wait for it ran out.
  const settle = (prev: LocationState["prevLocation"]) => {
    const pending = pendingNavigation.current;
    setLocationState({
      location: getCurrentLocation(),
      prevLocation: prev,
      pendingLocation: pending?.to ?? null,
      navigationIntent: pending,
      phase: pending ? "preparing" : "idle",
    });
  };
  //? The router counts a navigation as made when it is asked, so a newer move takes the place of one still preparing.
  const cancelPendingNavigation = useCallback(() => {
    const pending = pendingNavigation.current;
    if (!pending) return null;
    pendingNavigation.current = null;
    navigationLocked.current = false;
    clearPendingSlots();
    CsrStack.keepAhead(nav.history.current, pending.to);
    debugFrame("navigation.cancel", { reason: "superseded", id: pending.id, to: pending.to.href });
    setLocationState((current) => ({ ...current, pendingLocation: null, navigationIntent: null, phase: "idle" }));
    return pending;
  }, [clearPendingSlots]);
  const broadcastSyncNavigation = useBroadcastSyncNavigation(refs);
  const runForwardNavigation = useCallback(
    (asked: "push" | "replace", href: string, options?: RouteOptions, replaced: ReplacedMove = {}) => {
      const landing = landingOf(refs, nav, { asked, href, options, replaced });
      const { fromLocation, entry, slides } = landing;
      const { toLocation } = entry;
      const commitInPlace = () => {
        CsrStack.shown(toLocation);
        //? Read again: the visitor may have scrolled the page being left while the next one was read.
        writeEntry(nav, { ...entry, scrollTop: pageContentRef.current?.scrollTop ?? 0 });
        settle(getPrevLocation());
      };
      const isPressed = VisitorMove.isPressed;
      const isQueued = slides && navigationLocked.current;
      const pressed = isQueued ? pressedBefore(refs) : null;
      if (pressed) return CsrMoves.of(pressed);
      if (!isQueued && isPressed) dropWaiting(refs);
      //? A page the stack holds shows what it last drew. While another page slides in, the move is made at once as
      //? well: that slide's end clears the pending page, so one drawn ahead would be dropped and drawn again.
      const isHeld = CsrStack.holds(
        { history: nav.history.current, location: fromLocation, prevLocation, pendingLocation: null, phase: "idle" },
        toLocation,
      );
      const drawsLater = CsrPageReadiness.drawsLater(toLocation);
      const isReady = navigationLocked.current || !drawsLater || (isHeld && CsrStack.wasShown(toLocation));
      const isRewrite = toLocation.entryId === fromLocation.entryId;
      const isDrawnAtOnce = isReady && (isRewrite || !refs.leave.current?.isSplit);
      CsrPendingNavigation.begin(href, fromLocation, toLocation, slides ? drawsLater && !isHeld : !isDrawnAtOnce);
      if (!isQueued) CsrLinkOpening.begin(fromLocation, toLocation, landing.isLink);
      if (!slides && isDrawnAtOnce) {
        commitInPlace();
        return;
      }
      //? Dropped, a redirect from the guard of the page sliding in would leave it blank.
      if (isQueued) return queueMove(refs, { kind: asked, href, options, isPressed }, fromLocation.href);
      if (slides) navigationLocked.current = true;
      const intent = beginMove(input, landing);
      if (slides) commitWhenFrameReady(input, intent, entry);
      else
        commitWhenDrawn(intent, refs, () => {
          commitInPlace();
          promotePendingSlots();
          CsrMoves.settle(intent);
        });
      return CsrMoves.of(intent);
    },
    [
      clearPendingSlots,
      broadcastSyncNavigation,
      getCurrentLocation,
      getLocation,
      getPrevLocation,
      prevLocation,
      promotePendingSlots,
      viewport,
    ],
  );
  return {
    shouldPrepareFrameTransition,
    startFrameTransition,
    settle,
    cancelPendingNavigation,
    broadcastSyncNavigation,
    rewriteUnder: (href: string, options?: RouteOptions) => rewriteUnder(input, href, options),
    runForwardNavigation,
  };
};

export type CsrNavigation = ReturnType<typeof useCsrNavigation>;
