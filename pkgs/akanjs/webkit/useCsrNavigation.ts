"use client";
import {
  csrLocation,
  debugFrame,
  type Location,
  type LocationState,
  type NavigationIntent,
  type PageState,
  type RouteOptions,
} from "akanjs/client";
import { useCallback } from "react";
import { LaidUnder } from "../client/laidUnder";
import { VisitorMove } from "../client/visitorMove";
import { CsrLaidPages } from "./CsrLaidPages";
import { CsrLazyRoute } from "./CsrLazyRoute";
import { CsrLinkOpening } from "./CsrLinkOpening";
import { CsrMoves } from "./CsrMoves";
import { CsrPageReadiness } from "./csrPageReadiness";
import { CsrPendingNavigation } from "./csrPendingNavigation";
import { CsrServer } from "./CsrServer";
import { CsrSlide } from "./csrSlide";
import { CsrStack } from "./CsrStack";
import type { CsrKeyboard } from "./useCsrKeyboard";
import type { CsrLocationState } from "./useCsrLocationState";
import { type CsrRefs, currentRouter, type WaitingNavigation } from "./useCsrRefs";
import {
  createFrameSnapshot,
  createTransitionPlan,
  getFrameSlotsForSnapshot,
  isPendingFrameReady,
  PENDING_FRAME_READY_TIMEOUT_MS,
  prepareForFrameTransition,
  type useFrameSlots,
  type useFrameViewport,
} from "./useFrameRuntime";
import type { ResolvedFrame } from "./useResolvedFrame";
import { useBroadcastSyncNavigation } from "./useSyncNavigation";

//? A page switched in place (`transition: "none"`, a tab bar's tab) is drawn out of sight first and swapped in once its
//? layers are drawn: swapped at once, it showed each async layer's loading fallback for a frame or more, a flash on
//? every first visit. A 300ms wait still flashed: a tab under an async layout drew past it on a phone, and the screen
//? turned to the layout's fallback and back. The tab bar marks the press at once from the pending move, so the wait
//? ends only at a page that never draws, which then swaps in with its fallbacks; a page sets its own end to it with
//? `previousPageStays`. A sliding page does not wait: held for its data, a tap paused before anything moved and still
//? slid in with its fallbacks.
const PAGE_DRAWN_TIMEOUT_MS = 2000;

interface EntryWrite {
  kind: "push" | "replace";
  href: string;
  toLocation: Location;
  /** The pages a deep link lays under it, bottom first. */
  under: string[];
  scrollTop: number;
  scrollToTop?: boolean;
}

const writeEntry = (
  { getLocation, setHistoryForward, setHistoryUnder }: CsrLocationState,
  { kind, href, toLocation, under, scrollTop, scrollToTop }: EntryWrite,
) => {
  const laid = under.map((page) => getLocation(page));
  setHistoryForward({ type: kind, location: toLocation, scrollTop, scrollToTop });
  if (laid.length) setHistoryUnder(laid);
  for (const location of laid) {
    CsrLaidPages.lay(location);
    CsrLazyRoute.warm(location.pathRoute, "low");
  }
  const entries = [...laid.map(({ entryId, href }) => ({ entryId, href })), { entryId: toLocation.entryId, href }];
  entries.forEach(({ entryId, href }, idx) => {
    if (kind === "replace" && idx === 0) csrLocation.replace({ akanEntryId: entryId }, href);
    else csrLocation.push({ akanEntryId: entryId }, href);
  });
};

interface ForwardCommit extends EntryWrite {
  intent: NavigationIntent;
  viewport: ReturnType<typeof useFrameViewport>["viewport"];
  slots: ReturnType<typeof useFrameSlots>;
  setTransitionPageStateSnapshot: (snapshot: Map<string, PageState> | null) => void;
  refs: CsrRefs;
  nav: CsrLocationState;
  frame: ResolvedFrame;
}

const commitWhenFrameReady = ({
  intent,
  viewport,
  slots: { promotePendingSlots, clearPendingSlots },
  setTransitionPageStateSnapshot,
  refs: { transitionPlanId, pendingNavigation, navigationLocked, waitingNavigation, latestRouter },
  nav,
  frame: { latestPageStateByPath, latestFrameSlots, latestPendingFrameSlots },
  ...entry
}: ForwardCommit) => {
  const { kind, href, toLocation } = entry;
  const { setLocationState, getCurrentLocation, getPrevLocation } = nav;
  const commitNavigation = async (timedOut: boolean) => {
    const fromLocation = getCurrentLocation();
    const latestPageStates = latestPageStateByPath.current;
    const fromPageState = latestPageStates.get(fromLocation.pathRoute.path) ?? fromLocation.pathRoute.pageState;
    const toPageState = latestPageStates.get(toLocation.pathRoute.path) ?? toLocation.pathRoute.pageState;
    const fromFrame = createFrameSnapshot({
      location: fromLocation,
      pageState: fromPageState,
      viewport,
      frameSlots: getFrameSlotsForSnapshot(fromLocation.pathRoute.path, latestFrameSlots.current),
    });
    const toFrame = createFrameSnapshot({
      location: toLocation,
      pageState: toPageState,
      viewport,
      frameSlots: getFrameSlotsForSnapshot(toLocation.pathRoute.path, latestPendingFrameSlots.current),
    });
    const plan = createTransitionPlan({
      id: ++transitionPlanId.current,
      intent,
      type: toPageState.transition,
      direction: "forward",
      fromFrame,
      toFrame,
    });
    debugFrame(timedOut ? "navigation.frameTimeout" : "navigation.frameReady", {
      id: intent.id,
      to: href,
      pendingSlots: toFrame.frameSlots,
    });
    debugFrame("transition.plan", {
      id: plan.id,
      type: plan.type,
      duration: plan.duration,
      actions: plan.actions.map((action) => action.type),
    });
    await prepareForFrameTransition();
    if (pendingNavigation.current !== intent) return;
    pendingNavigation.current = null;
    //? Read again: the page left may have rewritten its address while the frame was prepared.
    const left = getCurrentLocation();
    CsrStack.shown(toLocation);
    setTransitionPageStateSnapshot(new Map(latestPageStates));
    writeEntry(nav, entry);
    promotePendingSlots();
    setLocationState({
      location: getCurrentLocation(),
      prevLocation: left,
      pendingLocation: null,
      navigationIntent: intent,
      phase: "transitioning",
    });
    CsrMoves.settle(intent);
    debugFrame("navigation.commit", { id: intent.id, kind, to: href });
    window.setTimeout(
      () => {
        setTransitionPageStateSnapshot(null);
        CsrSlide.follow(latestPageStateByPath.current);
        setLocationState((current) => ({
          ...current,
          //? A replace slid out the entry it replaced; settled, the page under is the entry before, as after a push.
          prevLocation: getPrevLocation(),
          pendingLocation: null,
          navigationIntent: null,
          phase: "idle",
        }));
        navigationLocked.current = false;
        clearPendingSlots();
        debugFrame("transition.actionEnd", { id: plan.id, phase: "idle" });
        const waiting = waitingNavigation.current;
        waitingNavigation.current = null;
        if (!waiting) return;
        const { kind, href, options, isPressed } = waiting;
        CsrMoves.follow(
          waiting,
          VisitorMove.as(isPressed, () => currentRouter(latestRouter)[kind](href, options)),
        );
      },
      Math.max(360, plan.duration),
    );
  };

  const waitUntilReady = () => {
    if (pendingNavigation.current !== intent) return;
    const elapsedMs = Date.now() - intent.createdAt;
    const isFrameReady = isPendingFrameReady({
      path: toLocation.pathRoute.path,
      pendingFrameSlots: latestPendingFrameSlots.current,
      elapsedMs,
    });
    if (isFrameReady) {
      void commitNavigation(elapsedMs >= PENDING_FRAME_READY_TIMEOUT_MS);
      return;
    }
    window.setTimeout(waitUntilReady, 16);
  };
  window.setTimeout(waitUntilReady, 16);
};

const commitWhenDrawn = (
  intent: NavigationIntent,
  pendingNavigation: CsrRefs["pendingNavigation"],
  commit: () => void,
) => {
  const { previousPageStays = PAGE_DRAWN_TIMEOUT_MS } = intent.to.pathRoute.pageState;
  const waitMs = previousPageStays === "untilDrawn" ? Number.POSITIVE_INFINITY : previousPageStays;
  const waitUntilDrawn = () => {
    if (pendingNavigation.current !== intent) return;
    const elapsedMs = Date.now() - intent.createdAt;
    if (!CsrPageReadiness.isDrawn(intent.to.entryId) && elapsedMs < waitMs) {
      window.setTimeout(waitUntilDrawn, 16);
      return;
    }
    pendingNavigation.current = null;
    debugFrame("navigation.drawn", { id: intent.id, to: intent.to.href, elapsedMs });
    commit();
  };
  window.setTimeout(waitUntilDrawn, 16);
};

//? Run once the page sliding in has settled: dropped, a redirect from that page's guard would leave it blank.
const queueAfterSlide = (waitingNavigation: CsrRefs["waitingNavigation"], move: WaitingNavigation, from: string) => {
  const waiting = waitingNavigation.current;
  const queued = { ...move, kind: waiting?.kind === "push" ? ("push" as const) : move.kind };
  waitingNavigation.current = queued;
  debugFrame("navigation.wait", { kind: move.kind, from, to: move.href });
  const made = CsrMoves.open(queued);
  CsrMoves.follow(waiting, made);
  return made;
};

/** The move on its way that a new one takes the place of. */
interface ReplacedMove {
  to?: Location;
  /** The pages a link laid under it, which the new one is made over as well. */
  under?: string[];
}

interface CsrNavigationInput {
  viewport: ReturnType<typeof useFrameViewport>["viewport"];
  slots: ReturnType<typeof useFrameSlots>;
  setTransitionPageStateSnapshot: (snapshot: Map<string, PageState> | null) => void;
  refs: CsrRefs;
  nav: CsrLocationState;
  frame: ResolvedFrame;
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

const landingOf = (
  requested: "push" | "replace",
  from: Location,
  target: Location,
  { cachedLocationMap }: CsrNavigationInput["nav"]["history"]["current"],
) => {
  //? A push that changes only the query or hash of the page on screen is that page in another state (a filter, a day, an
  //? open record), not a screen to stack: it rewrites the entry as a replace does, so one back leaves it.
  const isElsewhere = CsrServer.isElsewhere(from.entryId);
  const isSamePage = !isElsewhere && target.pathname === from.pathname;
  const kind = requested === "push" && isSamePage ? "replace" : requested;
  //? A replace within one route rewrites the entry it is on, so the page on screen stays mounted; a `cache` page visited
  //? again at the same address is the location it keeps, so nothing it reads changes as it comes back. The same route on
  //? another server is another page.
  if (kind === "replace" && !isElsewhere && target.pathRoute.path === from.pathRoute.path)
    return { kind, toLocation: { ...target, entryId: from.entryId } };
  const kept = target.pathRoute.pageState.cache ? cachedLocationMap.get(target.pathRoute.path) : undefined;
  const isKept =
    !!kept &&
    !CsrServer.isElsewhere(kept.entryId) &&
    kept.pathname === target.pathname &&
    kept.search === target.search &&
    kept.hash === target.hash;
  return { kind, toLocation: isKept ? kept : target };
};

//? The page on screen may be the lowest one a launch link lays: it stays as it is, and the rest goes over it.
const approachOf = (asked: "push" | "replace", under: string[], from: Location) =>
  under[0] === from.href ? { requested: "push" as const, under: under.slice(1) } : { requested: asked, under };

const isSamePage = (target: Location, page: Location) =>
  target.pathname === page.pathname &&
  target.pathRoute.path === page.pathRoute.path &&
  !CsrServer.isElsewhere(page.entryId);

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
  if (!isSamePage(target, from)) return false;
  if (from.href === href) return true;
  const toLocation = { ...target, entryId: from.entryId };
  const scrollTop = pageContentRef.current?.scrollTop ?? 0;
  writeEntry(nav, { kind: "replace", href, toLocation, under: [], scrollTop, scrollToTop: options.scrollToTop });
  nav.setLocationState((current) => ({ ...current, location: toLocation }));
  return true;
};

export const useCsrNavigation = (input: CsrNavigationInput) => {
  const { viewport, slots, setTransitionPageStateSnapshot, refs, nav, frame } = input;
  const { clearPendingSlots, promotePendingSlots } = slots;
  const { navigationIntentId, navigationLocked, pendingNavigation, waitingNavigation, pageContentRef } = refs;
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
      const fromLocation = getCurrentLocation();
      const target = getLocation(href);
      const laid = replaced.under ?? LaidUnder.ofLink(options);
      const { requested, under } = approachOf(asked, laid ?? [], fromLocation);
      const { kind, toLocation: landing } = landingOf(requested, fromLocation, target, nav.history.current);
      const isOwnRewrite = !!options?.shallow && !!replaced.to && isSamePage(target, replaced.to);
      const toLocation = isOwnRewrite ? { ...target, entryId: replaced.to?.entryId } : landing;
      const scrollTop = pageContentRef.current?.scrollTop ?? 0;
      //? By the route as it is now: a page a `cache` route keeps still has the one it was first opened with.
      const isStill = CsrSlide.settleMove(kind, fromLocation, { ...toLocation, pathRoute: target.pathRoute });
      const slides = !isStill && CsrStack.keyOf(toLocation) !== CsrStack.keyOf(fromLocation);
      const entry = { kind, href, toLocation, under, scrollTop, scrollToTop: options?.scrollToTop };
      const commitInPlace = () => {
        CsrStack.shown(toLocation);
        //? Read again: the visitor may have scrolled the page being left while the next one was read.
        writeEntry(nav, { ...entry, scrollTop: pageContentRef.current?.scrollTop ?? 0 });
        settle(getPrevLocation());
      };
      const waiting = waitingNavigation.current;
      const isPressed = VisitorMove.isPressed;
      const isQueued = slides && navigationLocked.current;
      //? A page that leaves by itself as it slides in is no newer wish than the press made over it: in front again, it may
      //? leave then.
      if (isQueued && waiting?.isPressed && !isPressed) return CsrMoves.of(waiting);
      //? A page the stack holds shows what it last drew. While another page slides in, the move is made at once as
      //? well: that slide's end clears the pending page, so one drawn ahead would be dropped and drawn again.
      const isHeld = CsrStack.holds(
        { history: nav.history.current, location: fromLocation, prevLocation, pendingLocation: null, phase: "idle" },
        toLocation,
      );
      const drawsLater = CsrPageReadiness.drawsLater(toLocation);
      const isDrawnAtOnce = navigationLocked.current || !drawsLater || (isHeld && CsrStack.wasShown(toLocation));
      CsrPendingNavigation.begin(href, fromLocation, toLocation, slides ? drawsLater && !isHeld : !isDrawnAtOnce);
      if (!isQueued) CsrLinkOpening.begin(fromLocation, toLocation, !!laid);
      if (!slides && isDrawnAtOnce) {
        commitInPlace();
        return;
      }
      if (isQueued)
        return queueAfterSlide(waitingNavigation, { kind: asked, href, options, isPressed }, fromLocation.href);
      if (slides) navigationLocked.current = true;
      const intent: NavigationIntent = {
        id: ++navigationIntentId.current,
        kind,
        from: fromLocation,
        to: toLocation,
        scrollTop,
        scrollToTop: options?.scrollToTop,
        createdAt: Date.now(),
      };
      if (laid) LaidUnder.keep(intent, under);
      pendingNavigation.current = intent;
      const made = CsrMoves.open(intent);
      debugFrame(slides ? "navigation.intent" : "navigation.drawAhead", {
        id: intent.id,
        kind,
        from: fromLocation.href,
        to: href,
      });
      clearPendingSlots();
      setLocationState({
        location: fromLocation,
        prevLocation,
        pendingLocation: toLocation,
        navigationIntent: intent,
        phase: "preparing",
      });
      if (!slides) {
        commitWhenDrawn(intent, pendingNavigation, () => {
          commitInPlace();
          promotePendingSlots();
          CsrMoves.settle(intent);
        });
        return made;
      }
      commitWhenFrameReady({
        ...entry,
        intent,
        viewport,
        slots,
        setTransitionPageStateSnapshot,
        refs,
        nav,
        frame,
      });
      return made;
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
