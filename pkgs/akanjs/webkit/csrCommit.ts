"use client";
import { csrLocation, debugFrame, type Location, type NavigationIntent, type PageState } from "akanjs/client";
import { VisitorMove } from "../client/visitorMove";
import { BrowserEntry } from "./browserEntry";
import { CsrLaidPages } from "./CsrLaidPages";
import { CsrLazyRoute } from "./CsrLazyRoute";
import { CsrMoves } from "./CsrMoves";
import { CsrPageReadiness } from "./csrPageReadiness";
import { CsrSlide } from "./csrSlide";
import { CsrStack } from "./CsrStack";
import type { CsrLocationState } from "./useCsrLocationState";
import { type CsrRefs, currentRouter } from "./useCsrRefs";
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

//? A page switched in place (`transition: "none"`, a tab bar's tab) is drawn out of sight first and swapped in once its
//? layers are drawn: swapped at once, it showed each async layer's loading fallback for a frame or more, a flash on
//? every first visit. A 300ms wait still flashed: a tab under an async layout drew past it on a phone, and the screen
//? turned to the layout's fallback and back. The tab bar marks the press at once from the pending move, so the wait
//? ends only at a page that never draws, which then swaps in with its fallbacks; a page sets its own end to it with
//? `previousPageStays`. A sliding page does not wait: held for its data, a tap paused before anything moved and still
//? slid in with its fallbacks.
const PAGE_DRAWN_TIMEOUT_MS = 2000;

export interface CsrCommitInput {
  viewport: ReturnType<typeof useFrameViewport>["viewport"];
  slots: ReturnType<typeof useFrameSlots>;
  setTransitionPageStateSnapshot: (snapshot: Map<string, PageState> | null) => void;
  refs: CsrRefs;
  nav: CsrLocationState;
  frame: ResolvedFrame;
}

export interface EntryWrite {
  kind: "push" | "replace";
  href: string;
  toLocation: Location;
  /** The pages a deep link lays under it, bottom first. */
  under: string[];
  scrollTop: number;
  scrollToTop?: boolean;
}

export const writeEntry = (
  { getLocation, history, setHistoryForward, setHistoryUnder }: CsrLocationState,
  { kind, href, toLocation, under, scrollTop, scrollToTop }: EntryWrite,
) => {
  const laid = under.map((page) => getLocation(page));
  setHistoryForward({ type: kind, location: toLocation, scrollTop, scrollToTop });
  if (laid.length) setHistoryUnder(laid);
  for (const location of laid) {
    CsrLaidPages.lay(location);
    CsrLazyRoute.warm(location.pathRoute, "low");
  }
  const lowest = history.current.idx - laid.length;
  [...laid, { ...toLocation, href }].forEach((location, idx) => {
    const state = BrowserEntry.stateOf(location, lowest + idx);
    if (kind === "replace" && idx === 0) csrLocation.replace(state, location.href);
    else csrLocation.push(state, location.href);
  });
};

const planSlide = (
  { viewport, refs: { transitionPlanId }, nav: { getCurrentLocation }, frame }: CsrCommitInput,
  intent: NavigationIntent,
) => {
  const frameOf = (location: Location, slots: ResolvedFrame["latestFrameSlots"]["current"]) => {
    const { path, pageState } = location.pathRoute;
    return createFrameSnapshot({
      location,
      pageState: frame.latestPageStateByPath.current.get(path) ?? pageState,
      viewport,
      frameSlots: getFrameSlotsForSnapshot(path, slots),
    });
  };
  const toFrame = frameOf(intent.to, frame.latestPendingFrameSlots.current);
  return createTransitionPlan({
    id: ++transitionPlanId.current,
    intent,
    type: toFrame.pageState.transition,
    direction: "forward",
    fromFrame: frameOf(getCurrentLocation(), frame.latestFrameSlots.current),
    toFrame,
  });
};

const settleSlide = (
  {
    slots: { clearPendingSlots },
    setTransitionPageStateSnapshot,
    refs: { navigationLocked, waitingNavigation, latestRouter },
    nav: { setLocationState, getPrevLocation },
    frame: { latestPageStateByPath },
  }: CsrCommitInput,
  planId: number,
) => {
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
  debugFrame("transition.actionEnd", { id: planId, phase: "idle" });
  const waiting = waitingNavigation.current;
  waitingNavigation.current = null;
  if (!waiting) return;
  const { kind, href, options, isPressed } = waiting;
  CsrMoves.follow(
    waiting,
    VisitorMove.as(isPressed, () => currentRouter(latestRouter)[kind](href, options)),
  );
};

const slideIn = async (input: CsrCommitInput, intent: NavigationIntent, entry: EntryWrite, timedOut: boolean) => {
  const { pendingNavigation } = input.refs;
  const { getCurrentLocation, setLocationState } = input.nav;
  const latestPageStates = input.frame.latestPageStateByPath.current;
  const plan = planSlide(input, intent);
  debugFrame(timedOut ? "navigation.frameTimeout" : "navigation.frameReady", {
    id: intent.id,
    to: entry.href,
    pendingSlots: plan.toFrame.frameSlots,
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
  CsrStack.shown(intent.to);
  input.setTransitionPageStateSnapshot(new Map(latestPageStates));
  writeEntry(input.nav, entry);
  input.slots.promotePendingSlots();
  setLocationState({
    location: getCurrentLocation(),
    prevLocation: left,
    pendingLocation: null,
    navigationIntent: intent,
    phase: "transitioning",
  });
  CsrMoves.settle(intent);
  debugFrame("navigation.commit", { id: intent.id, kind: entry.kind, to: entry.href });
  window.setTimeout(() => settleSlide(input, plan.id), Math.max(360, plan.duration));
};

export const commitWhenFrameReady = (input: CsrCommitInput, intent: NavigationIntent, entry: EntryWrite) => {
  const waitUntilReady = () => {
    if (input.refs.pendingNavigation.current !== intent) return;
    const elapsedMs = Date.now() - intent.createdAt;
    const isFrameReady = isPendingFrameReady({
      path: intent.to.pathRoute.path,
      pendingFrameSlots: input.frame.latestPendingFrameSlots.current,
      elapsedMs,
    });
    if (isFrameReady) void slideIn(input, intent, entry, elapsedMs >= PENDING_FRAME_READY_TIMEOUT_MS);
    else window.setTimeout(waitUntilReady, 16);
  };
  window.setTimeout(waitUntilReady, 16);
};

export const commitWhenDrawn = (
  intent: NavigationIntent,
  pendingNavigation: CsrRefs["pendingNavigation"],
  commit: () => void,
) => {
  const { previousPageStays = PAGE_DRAWN_TIMEOUT_MS } = intent.to.pathRoute.pageState;
  const waitMs = previousPageStays === "untilDrawn" ? Number.POSITIVE_INFINITY : previousPageStays;
  const waitUntilDrawn = () => {
    if (pendingNavigation.current !== intent) return;
    const elapsedMs = Date.now() - intent.createdAt;
    const isWaiting = !CsrPageReadiness.isDrawn(intent.to.entryId) && !CsrPageReadiness.isShutOut(intent.to);
    if (isWaiting && elapsedMs < waitMs) {
      window.setTimeout(waitUntilDrawn, 16);
      return;
    }
    pendingNavigation.current = null;
    debugFrame("navigation.drawn", { id: intent.id, to: intent.to.href, elapsedMs });
    commit();
  };
  window.setTimeout(waitUntilDrawn, 16);
};
