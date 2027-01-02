"use client";
import {
  type CsrContextType,
  csrLocation,
  debugFrame,
  getAuthToken,
  Href,
  isRedirectMove,
  type Location,
  type NavigationIntent,
  type PageState,
  type PageTransition,
  type PathRoute,
  type RouteGuide,
  type RouteOptions,
  type RouterInstance,
  type RouteState,
} from "akanjs/client";
import { isNativeApp, openExternalUrl } from "akanjs/client/native";
import { useCallback, useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { LaidUnder } from "../client/laidUnder";
import type { LangTurnOptions } from "../client/langTurn";
import { mergedStyle } from "../client/mergedStyle";
import { VisitorMove } from "../client/visitorMove";
import { BrowserEntry } from "./browserEntry";
import { CsrDeparture } from "./CsrDeparture";
import { CsrInstances } from "./CsrInstances";
import { CsrLaidPages } from "./CsrLaidPages";
import { isSamePath } from "./csrLanding";
import { CsrLazyRoute } from "./CsrLazyRoute";
import { CsrLeave } from "./CsrLeave";
import { CsrLinkOpening } from "./CsrLinkOpening";
import { CsrMoves } from "./CsrMoves";
import { CsrPendingNavigation } from "./csrPendingNavigation";
import { CsrRefresh } from "./csrRefresh";
import { CsrServer } from "./CsrServer";
import { CsrSlide } from "./csrSlide";
import { CsrStack } from "./CsrStack";
import { useCsrPlace, useCsrTurn } from "./csrTurn";
import { dropWaiting, markWaiting, pressedBefore, queueMove } from "./csrWaiting";
import { FragmentLanding } from "./FragmentLanding";
import { NativeNavigation } from "./nativeNavigation";
import { RouteRun } from "./RouteRun";
import { useCsrKeyboard } from "./useCsrKeyboard";
import { type CsrLocationState, useCsrLocationState } from "./useCsrLocationState";
import { type CsrNavigation, useCsrNavigation } from "./useCsrNavigation";
import { type CsrRefs, currentRouter, useCsrRefs, type WaitingNavigation } from "./useCsrRefs";
import { useCsrRenderTrace } from "./useCsrRenderTrace";
import { useCsrStackLifecycle } from "./useCsrStackLifecycle";
import { useCsrTransitions } from "./useCsrTransitions";
import { FRAME_Z_INDEX, useFrameSlots, useFrameViewport } from "./useFrameRuntime";
import { useResolvedFrame } from "./useResolvedFrame";
import { getSyncRouteHref, useSyncNavigation } from "./useSyncNavigation";

//? A redirect says the page it left draws nothing, so a move back to that page while the redirect is on its way, as a
//? page drawn out of sight sends when its render redirects too, would leave the visitor on a blank page.
const sentByRedirect = new WeakSet<NavigationIntent>();

interface RouterParts {
  refs: CsrRefs;
  nav: CsrLocationState;
  navigation: CsrNavigation;
}

//? Another document, which pushState refuses. The tab leaves rather than opening a new one as `CsrLink` does: a
//? redirect has no click for a popup blocker to let through. A native app keeps `CsrLink`'s in-app browser.
const leaveDocument = (kind: "push" | "replace", href: string) => {
  const target = Href.toExternalUrl(href, document.baseURI);
  //? A refusal by the app's capabilities is final; window.open is not a second way out.
  if (isNativeApp())
    void openExternalUrl(target).catch((error: unknown) => {
      if (!(error instanceof Error && "code" in error && error.code === "NOT_ALLOWED"))
        window.open(target, "_blank", "noopener,noreferrer");
    });
  else if (kind === "push") csrLocation.assign(target);
  else window.location.replace(target);
};

const popstateOf = ({ refs, nav, navigation }: RouterParts) => {
  const { pageContentRef, onBack } = refs;
  const { getLocation, getCurrentLocation, getPrevLocation, history } = nav;
  const { setHistoryForward, setHistoryBack, setHistoryJump } = nav;
  const { cancelPendingNavigation, broadcastSyncNavigation, settle } = navigation;
  const { shouldPrepareFrameTransition, startFrameTransition } = navigation;
  const land = async (event: PopStateEvent, isFollowing: boolean) => {
    const href = csrLocation.href;
    const { idx } = history.current;
    const at = BrowserEntry.idxIn(history.current);
    const routeType = at === idx + 1 ? "forward" : at >= 0 && at === idx - 1 ? "back" : null;
    const scrollTop = pageContentRef.current?.scrollTop ?? 0;
    //? Safari's own swipe back has already slid the page away; playing ours as well would show the back twice.
    const isUaAnimated = (event as PopStateEvent & { hasUAVisualTransition?: boolean }).hasUAVisualTransition === true;
    debugFrame("router.popstate", { href, routeType, scrollTop });
    //? Every `#section` the browser itself went to on the page on screen is an entry under this page's own id.
    const isHere = at === idx;
    if (isHere && getCurrentLocation().href === href) return;
    CsrSlide.release();
    const { current: landed } = refs.leave;
    //? React may not have drawn yet where the last one landed, and a page just slid away takes its place only anew.
    if (landed && !landed.isAhead && !landed.isOf(history.current)) flushSync(() => settle(getPrevLocation()));
    //? The browser has moved already: a page the frame has not shown yet would be pushed onto the wrong entry. What was
    //? asked for since that move waits.
    if (!isFollowing) {
      dropWaiting(refs);
      CsrPendingNavigation.end();
      CsrMoves.settle(cancelPendingNavigation());
    }
    if (!routeType) {
      if (at >= 0 && !isHere) setHistoryJump(at, scrollTop);
      else {
        //? An entry this stack never saw: one from before a reload that kept no stack, or a hash the browser pushed.
        const found = getLocation(href);
        const current = getCurrentLocation();
        const isUndrawn = CsrInstances.stays(found) && !isSamePath(found, current);
        const inPlace = !isUndrawn && found.pathRoute.path === current.pathRoute.path;
        const location = inPlace ? { ...found, entryId: current.entryId } : found;
        setHistoryForward({ type: "replace", location, scrollTop, isUndrawn });
        //? Left under the id it was pushed with, the entry would tell the page's guards that the visitor is elsewhere.
        csrLocation.replace({ ...(csrLocation.state as object | null), ...BrowserEntry.stateOf(location, idx) });
      }
      settle(getPrevLocation());
      broadcastSyncNavigation("pop", getSyncRouteHref(getLocation(href)));
      return;
    }
    broadcastSyncNavigation(routeType === "back" ? "back" : "pop", getSyncRouteHref(getLocation(href)));
    if (routeType === "back") CsrLaidPages.reveal(history.current, getPrevLocation());
    //? What moved the stack while the page played its leave has the last word on the entry; the browser on the place.
    const isOvertaken = (location: Location) => {
      const current = getCurrentLocation();
      if (current === location) return false;
      const at = BrowserEntry.idxIn(history.current);
      //? The browser has come back to the page, which wrote its address there: slid away, it takes its place anew.
      const isStillHere = at === history.current.idx && current.entryId === location.entryId;
      if (routeType === "back" && isStillHere) return false;
      if (at >= 0 && at !== history.current.idx) {
        setHistoryJump(at, scrollTop);
        settle(getPrevLocation());
      }
      return true;
    };
    const location = getCurrentLocation();
    const to = history.current.locations[at];
    const leave = CsrLeave.begin(refs, { history, idx, page: location, to, isAhead: true });
    try {
      await leave.play([
        shouldPrepareFrameTransition(href) && startFrameTransition,
        routeType === "back" && !isUaAnimated && (() => onBack.current[CsrSlide.motionOf(location)]?.()),
      ]);
      if (isOvertaken(location)) return;
      if (routeType === "back") setHistoryBack({ type: "popBack", location: getCurrentLocation(), scrollTop });
      else setHistoryForward({ type: "popForward", location, scrollTop });
      settle(routeType === "back" ? getPrevLocation() : location);
      leave.isAhead = false;
      await new Promise((resolve) => window.setTimeout(resolve, 16));
      if (BrowserEntry.isOnTop(history.current)) return;
      void land(new PopStateEvent("popstate"), true);
    } finally {
      leave.end();
    }
  };
  return (event: PopStateEvent) => land(event, false);
};

/** Opens the page on its way anew: its guards, its layouts and its render are asked from the start. */
const openAgain = ({ cancelPendingNavigation, runForwardNavigation }: CsrNavigation) => {
  const move = cancelPendingNavigation();
  if (!move) return;
  const { to, scrollToTop } = move;
  const kind = move.kind === "push" ? "push" : "replace";
  CsrStack.mountAnew(to);
  const made = runForwardNavigation(kind, to.href, { scrollToTop }, { under: LaidUnder.ofLink(move) });
  CsrMoves.follow(move, made);
  return made;
};

/** Keeps `move`, which leads to `target`, until the back on its way has landed. */
const waitToLand = ({ refs, nav, navigation }: RouterParts, move: WaitingNavigation, target: Location) => {
  const { pendingNavigation, waitingNavigation, leave, latestRouter } = refs;
  const { kind, href, options } = move;
  const location = nav.getCurrentLocation();
  //? The address a page writes takes the place of no press that waits with it, and only that of one written before it.
  const isWrite = !!options?.shallow && (kind === "replace" || !!waitingNavigation.current);
  if (isWrite && isSamePath(target, location)) {
    navigation.yieldToPress();
    return leave.current?.write(() => currentRouter(latestRouter).replace(href, options));
  }
  const pressed = pressedBefore(refs);
  const { current: onItsWay } = pendingNavigation;
  if (pressed && (!onItsWay || RouteRun.askerOf(options) !== onItsWay.to.entryId)) return CsrMoves.of(pressed);
  //? A page on its way that sends the visitor on is given up for the press: kept, it would ask again and again.
  const cancelled = navigation.cancelPendingNavigation();
  const next = pressed ?? { ...move, kind: cancelled?.kind === "push" ? "push" : move.kind };
  const to = pressed ? nav.getLocation(pressed.href) : target;
  markWaiting(next, location, to);
  const made = queueMove(refs, next, location.href);
  CsrMoves.follow(cancelled, made);
  return made;
};

//? CSR.Wrapper hands this to `router.init` once, at mount, so each call has to run the latest render's closures.
const steadyRouterOf = ({ latestRouter }: CsrRefs, { getCurrentLocation }: CsrLocationState): RouterInstance => ({
  push: (href, routeOptions) => currentRouter(latestRouter).push(href, routeOptions),
  //? A redirect begins a turn after it was asked for, and the visitor may have left its page in between.
  replace: (href, routeOptions) =>
    CsrDeparture.hasLeft(routeOptions) ? undefined : currentRouter(latestRouter).replace(href, routeOptions),
  prefetch: (href, priority) => currentRouter(latestRouter).prefetch?.(href, priority),
  back: (routeOptions) => currentRouter(latestRouter).back(routeOptions),
  refresh: (options) => currentRouter(latestRouter).refresh(options),
  shownHref: () => CsrInstances.shownAt(getCurrentLocation()).href,
  ...RouteRun.routerHooks,
  noteMove: (options) => {
    CsrInstances.asked(options);
    RouteRun.routerHooks.noteMove(options);
  },
});

const useCsrRouter = ({ refs, nav, navigation }: RouterParts) => {
  const { pendingNavigation, pageContentRef, waitingNavigation, onBack, latestRouter } = refs;
  const { getLocation, getCurrentLocation, getPrevLocation, getScrollTop, setHistoryBack } = nav;
  const { history, landed, findPage } = nav;
  const { cancelPendingNavigation, dropMoves, rewriteUnder, runForwardNavigation, settle } = navigation;
  const { broadcastSyncNavigation, shouldPrepareFrameTransition, startFrameTransition } = navigation;
  const getRouter = useCallback((): RouterInstance => {
    const forward = (kind: "push" | "replace") => (href: string, options?: RouteOptions) => {
      const scrollToTop = options?.scrollToTop;
      const location = getCurrentLocation();
      debugFrame(`router.${kind}`, { from: location.href, to: href, scrollToTop });
      //? A replace takes the place of the move it cancels, as a guard refusing the page on its way redirects.
      const inPlaceOf = (move: { kind: string } | null) => (move?.kind === "push" ? "push" : kind);
      const { press, isPressed } = VisitorMove;
      if (Href.hasWebScheme(href)) {
        //? Left to go on, the page that redirects gets its entry while the other site loads, and Back meets it again.
        const redirected = isRedirectMove(options) ? cancelPendingNavigation() : null;
        CsrMoves.settle(redirected);
        if (redirected) CsrPendingNavigation.end();
        return leaveDocument(inPlaceOf(redirected), href);
      }
      //? Before the move is weighed: one that changes the server as it begins is told of only after, and the same
      //? address there would pass for the page on screen.
      if ((history.current.account?.server ?? null) !== CsrServer.active)
        CsrStack.redrawFor(history.current, location, getAuthToken() ?? null);
      const leaving = refs.leave.current;
      const target = leaving || CsrInstances.isLeaving ? getLocation(href) : null;
      const write = { options, isReplacedBySelf: kind === "replace" && !isPressed };
      if (target && (leaving?.hasLeft(target, location, options) || CsrInstances.hasLeft(target, write))) return;
      if (target && leaving?.holds(history.current, target, options, isPressed))
        return waitToLand({ refs, nav, navigation }, { kind, href, options, press }, target);
      if (rewriteUnder(href, options)) return;
      const isElsewhere = CsrServer.isElsewhere(location.entryId);
      const pending = pendingNavigation.current;
      const asker = RouteRun.askerOf(options);
      //? The page on its way may itself lead back to the one that redirected to it, which is then asked again.
      const isLedBack = !!pending && asker === pending.to.entryId;
      const isStale = isRedirectMove(options) && !isLedBack && !!pending && sentByRedirect.has(pending);
      const isAsked = !!pending && pending.to.href === href && !CsrServer.isElsewhere(pending.to.entryId);
      if (isAsked) CsrPendingNavigation.askedAgain();
      if (pending && (isAsked || (location.href === href && isStale))) return CsrMoves.of(pending);
      const held = kind === "replace" ? CsrLinkOpening.hold(pending?.to ?? location, href, options) : null;
      if (held === "again") return openAgain(navigation);
      if (held) {
        //? Where it waited for a back to land, it was told of as a move on its way.
        if (!pending && !waitingNavigation.current) CsrPendingNavigation.end();
        return CsrMoves.of(pending);
      }
      const waiting = isPressed || !waitingNavigation.current?.press ? waitingNavigation.current : null;
      //? Typed so the API report prints `NavigationIntent` bare; it spells out any type this file does not import.
      const cancelled: NavigationIntent | null = cancelPendingNavigation();
      const laysUnder = kind === "replace" && !!LaidUnder.of(options).length;
      if (location.href === href && !isElsewhere && !laysUnder) {
        CsrMoves.settle(cancelled);
        if (waiting) dropWaiting(refs);
        CsrPendingNavigation.end();
        if (cancelled) NativeNavigation.turnedBack();
        const { staysInPlace }: LangTurnOptions = options ?? {};
        if (!pageContentRef.current || staysInPlace) return;
        if (location.hash) FragmentLanding.start(location, () => pageContentRef.current);
        else pageContentRef.current.scrollTop = getScrollTop(location) ?? 0;
        return;
      }
      //? A page a link opened may send the visitor on before it shows, within the press itself where it does so at once:
      //? the pages under it are under that one too.
      const isSentOn = kind === "replace" && (!isPressed || !!asker) && !laysUnder;
      const replaced = { to: cancelled?.to, ...(isSentOn ? { under: LaidUnder.ofLink(cancelled) } : {}) };
      const made = runForwardNavigation(inPlaceOf(cancelled ?? waiting), href, options, replaced);
      const isLedOn = !cancelled || sentByRedirect.has(cancelled);
      if (isLedOn && pendingNavigation.current && isRedirectMove(options))
        sentByRedirect.add(pendingNavigation.current);
      CsrMoves.follow(cancelled, made);
      return made;
    };
    const router: RouterInstance = {
      push: forward("push"),
      replace: forward("replace"),
      prefetch: (href, priority) => CsrLazyRoute.warm(findPage(href), priority),
      refresh: ({ scope = "all" } = {}) => {
        const location = getCurrentLocation();
        debugFrame("router.refresh", { href: location.href, scope });
        CsrRefresh.request(location, scope);
      },
      back: async ({ scrollToTop }: RouteOptions = {}) => {
        const isSentOn = !!pendingNavigation.current && sentByRedirect.has(pendingNavigation.current);
        //? The page on screen redirected and draws nothing: a back leaves it, or lets the redirect go on with none under it.
        if (isSentOn && !getPrevLocation()) return;
        //? Back from a page still preparing returns to the one on screen, which is where the frame already is.
        const cancelled = dropMoves();
        if (cancelled && !isSentOn) return;
        const targetLocation = getPrevLocation();
        if (!targetLocation) return;
        const location = getCurrentLocation();
        const leaving = refs.leave.current;
        if (leaving?.takes(history.current, landed)) return leaving.landed;
        //? The browser makes one at a time, and the page under is on screen a moment before it has made this one.
        if (leaving?.isSplit) {
          const { press } = VisitorMove;
          const { href } = targetLocation;
          return queueMove(refs, { kind: "back", href, options: { scrollToTop }, press }, location.href);
        }
        debugFrame("router.back", { from: location.href, to: targetLocation.href, scrollToTop });
        CsrLaidPages.reveal(history.current, targetLocation);
        //? Sent before the animation, so the screens following this one play their back alongside it, not after it.
        broadcastSyncNavigation("back", getSyncRouteHref(targetLocation));
        const { idx } = history.current;
        const leave = CsrLeave.begin(refs, { history, idx, page: location, to: targetLocation });
        try {
          await leave.play([
            shouldPrepareFrameTransition() && startFrameTransition,
            () => onBack.current[CsrSlide.motionOf(location)]?.(),
          ]);
          //? The browser's own back meanwhile has moved the address already: its popstate moves the stack.
          const isLeft = history.current.idx !== idx || getCurrentLocation().entryId !== location.entryId;
          if (refs.leave.current !== leave || isLeft || !BrowserEntry.isOnTop(history.current)) return;
          const scrollTop = pageContentRef.current?.scrollTop ?? 0;
          setHistoryBack({ type: "back", location: getCurrentLocation(), scrollTop, scrollToTop });
          settle(getPrevLocation());
          await csrLocation.back();
        } finally {
          leave.end();
        }
      },
    };
    window.onpopstate = popstateOf({ refs, nav, navigation });
    return router;
  }, [landed, runForwardNavigation, cancelPendingNavigation, broadcastSyncNavigation, shouldPrepareFrameTransition]);
  const liveRouter = getRouter();
  latestRouter.current = liveRouter;
  //? At every render: a link given up in the step it was pressed in leaves no trace in the state React holds.
  useEffect(() => {
    const isLeaving = !!refs.leave.current?.isOf(history.current);
    const owed = pendingNavigation.current || isLeaving ? undefined : CsrLinkOpening.returnTo(getCurrentLocation());
    if (owed) void currentRouter(latestRouter).replace(owed.href, owed.options);
  });
  const [router] = useState(() => steadyRouterOf(refs, nav));
  return router;
};

export const useCsrValues = (rootRouteGuide: RouteGuide, pathRoutes: PathRoute[]) => {
  const { viewport, updateViewport } = useFrameViewport();
  const slots = useFrameSlots();
  const [transitionPageStateSnapshot, setTransitionPageStateSnapshot] = useState<Map<string, PageState> | null>(null);
  const refs = useCsrRefs();
  const nav = useCsrLocationState(rootRouteGuide);
  useSyncExternalStore(CsrLaidPages.subscribe, CsrLaidPages.revealed, CsrLaidPages.revealed);
  const frame = useResolvedFrame({ pathRoutes, slots, transitionPageStateSnapshot, refs, nav });
  const keyboard = useCsrKeyboard({
    viewport,
    updateViewport,
    frameSlots: slots.frameSlots,
    phase: nav.phase,
    resolvedLocation: frame.resolvedLocation,
    pageContentRef: refs.pageContentRef,
  });
  const navigation = useCsrNavigation({ viewport, slots, setTransitionPageStateSnapshot, refs, nav, frame, keyboard });
  //? At every render: a move off a page and back to it in one step leaves the location React holds the same.
  useLayoutEffect(() => CsrPendingNavigation.drawn(nav.location));
  useCsrRenderTrace({ viewport, frameSlots: slots.frameSlots, refs, nav, frame, keyboard });
  const router = useCsrRouter({ refs, nav, navigation });
  useSyncNavigation({
    refs,
    nav,
    resolvedLocation: frame.resolvedLocation,
    broadcastSyncNavigation: navigation.broadcastSyncNavigation,
    router,
  });
  const { registerFrameSlot } = slots;
  const { topSafeAreaRef, bottomSafeAreaRef, prevPageContentRef, pageContentRef, frameRootRef, onBack } = refs;
  const { navigationIntent, phase, isBackgrounded, history } = nav;
  const { resolvedLocation, resolvedPrevLocation, resolvedPendingLocation, stackEntries } = frame;
  const { resolvedPathRoutes, effectivePageStateByPath } = frame;
  const { keyboardFrame, keyboardLayout, shouldAnchorContentBottom, platformProfile } = keyboard;
  const routeState: RouteState = {
    clientWidth: viewport.width,
    clientHeight: viewport.height,
    location: resolvedLocation,
    prevLocation: resolvedPrevLocation,
    pendingLocation: resolvedPendingLocation,
    stackEntries,
    navigationIntent,
    phase,
    isBackgrounded,
    history,
    topSafeAreaRef,
    bottomSafeAreaRef,
    prevPageContentRef,
    pageContentRef,
    frameRootRef,
    onBack,
    router,
    pathRoutes: resolvedPathRoutes,
    registerFrameSlot,
    frameLayout: {
      viewport,
      keyboard: keyboardFrame,
      contentViewport: keyboardLayout.contentViewport,
      keyboardAccessory: keyboardLayout.keyboardAccessory,
      contentAnchor: shouldAnchorContentBottom ? "bottom" : undefined,
      platformProfile,
      zIndex: FRAME_Z_INDEX,
      pageStateByPath: effectivePageStateByPath,
    },
  };
  const useCsrTransitionMap = useCsrTransitions(routeState);
  // Merged here, not in CSR: CSR renders one container per path route and would rebuild it for each on every render.
  const contentResizeStyle = useMemo(() => {
    //? Where the shell left the keyboard to the page the box changes once and `KeyboardRide` animates the riders.
    if (keyboardFrame.avoidsContent && !keyboardFrame.sticky) return null;
    if (!keyboardFrame.avoidsContent && (!shouldAnchorContentBottom || !keyboardFrame.sticky)) return null;
    const duration = keyboardFrame.avoidsContent
      ? "var(--akan-keyboard-duration, 250ms)"
      : `${keyboardFrame.animationDuration ?? 420}ms`;
    const easing = keyboardFrame.avoidsContent
      ? "var(--akan-keyboard-easing, ease)"
      : (keyboardFrame.animationEasing ?? "cubic-bezier(0.16, 1, 0.3, 1)");
    return {
      transition: `height ${duration} ${easing}, padding-bottom ${duration} ${easing}`,
      willChange: "height, padding-bottom",
    };
  }, [
    shouldAnchorContentBottom,
    keyboardFrame.sticky,
    keyboardFrame.avoidsContent,
    keyboardFrame.animationDuration,
    keyboardFrame.animationEasing,
  ]);
  const csrTransition = useCsrTransitionMap[CsrSlide.motionOf(resolvedLocation)];
  const page: PageTransition | null =
    contentResizeStyle && csrTransition.page
      ? { ...csrTransition.page, contentStyle: mergedStyle(csrTransition.page.contentStyle, contentResizeStyle) }
      : csrTransition.page;
  useCsrTurn(nav);
  useCsrPlace(refs, nav);
  useCsrStackLifecycle({ refs, nav, frame, keyboard, csrTransition });

  return {
    ...routeState,
    ...csrTransition,
    page,
  } satisfies CsrContextType;
};
