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
  type TransitionType,
} from "akanjs/client";
import { isNativeApp, openExternalUrl } from "akanjs/client/native";
import { useCallback, useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react";
import { LaidUnder } from "../client/laidUnder";
import { mergedStyle } from "../client/mergedStyle";
import { VisitorMove } from "../client/visitorMove";
import { CsrLaidPages } from "./CsrLaidPages";
import { CsrLazyRoute } from "./CsrLazyRoute";
import { CsrLinkOpening } from "./CsrLinkOpening";
import { CsrMoves } from "./CsrMoves";
import { CsrPendingNavigation } from "./csrPendingNavigation";
import { CsrRefresh } from "./csrRefresh";
import { CsrServer } from "./CsrServer";
import { CsrSlide } from "./csrSlide";
import { CsrStack } from "./CsrStack";
import { FragmentLanding } from "./FragmentLanding";
import { NativeNavigation } from "./nativeNavigation";
import { RouteRun } from "./RouteRun";
import { useCsrKeyboard } from "./useCsrKeyboard";
import { type CsrLocationState, useCsrLocationState } from "./useCsrLocationState";
import { type CsrNavigation, useCsrNavigation } from "./useCsrNavigation";
import { type CsrRefs, currentRouter, useCsrRefs } from "./useCsrRefs";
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

const isBrowserAt = ({ entryId }: Location) => {
  const shown = (csrLocation.state as { akanEntryId?: string } | null)?.akanEntryId;
  return shown === undefined || shown === entryId;
};

const popstateOf = ({ refs, nav, navigation }: RouterParts) => {
  const { pageContentRef, waitingNavigation, onBack } = refs;
  const { getLocation, getCurrentLocation, getPrevLocation, getNextLocation, history } = nav;
  const { setHistoryForward, setHistoryBack, setHistoryJump } = nav;
  const { cancelPendingNavigation, broadcastSyncNavigation, settle } = navigation;
  const { shouldPrepareFrameTransition, startFrameTransition } = navigation;
  return async (event: PopStateEvent) => {
    const href = csrLocation.href;
    const entryId = (csrLocation.state as { akanEntryId?: string } | null)?.akanEntryId;
    const isAt = (target: Location | null | undefined) =>
      !!target && (entryId ? target.entryId === entryId : target.href === href);
    const routeType = isAt(getNextLocation()) ? "forward" : isAt(getPrevLocation()) ? "back" : null;
    const scrollTop = pageContentRef.current?.scrollTop ?? 0;
    //? Safari's own swipe back has already slid the page away; playing ours as well would show the back twice.
    const isUaAnimated = (event as PopStateEvent & { hasUAVisualTransition?: boolean }).hasUAVisualTransition === true;
    debugFrame("router.popstate", { href, routeType, scrollTop });
    const target = routeType ? null : history.current.locations.findIndex((candidate) => isAt(candidate));
    //? Every `#section` the browser itself went to on the page on screen is an entry under this page's own id.
    const isHere = target === history.current.idx;
    if (isHere && getCurrentLocation().href === href) return;
    CsrSlide.release();
    //? The browser has moved already: a page the frame has not shown yet would be pushed onto the wrong entry.
    CsrMoves.settle(waitingNavigation.current);
    waitingNavigation.current = null;
    CsrPendingNavigation.end();
    CsrMoves.settle(cancelPendingNavigation());
    if (target !== null) {
      if (target >= 0 && !isHere) setHistoryJump(target, scrollTop);
      else {
        //? An entry this stack never saw: one from before a reload that kept no stack, or a hash the browser pushed.
        const found = getLocation(href);
        const current = getCurrentLocation();
        const inPlace = found.pathRoute.path === current.pathRoute.path;
        const location = inPlace ? { ...found, entryId: current.entryId } : found;
        setHistoryForward({ type: "replace", location, scrollTop });
        //? Left under the id it was pushed with, the entry would tell the page's guards that the visitor is elsewhere.
        csrLocation.replace({ ...(csrLocation.state as object | null), akanEntryId: location.entryId });
      }
      settle(getPrevLocation());
      broadcastSyncNavigation("pop", getSyncRouteHref(getLocation(href)));
      return;
    }
    broadcastSyncNavigation(routeType === "back" ? "back" : "pop", getSyncRouteHref(getLocation(href)));
    if (routeType === "back") CsrLaidPages.reveal(history.current, getPrevLocation());
    //? What moved the stack while the page played its leave has the last word on the entry; the browser on the place.
    const isOvertaken = (location: Location) => {
      if (getCurrentLocation() === location) return false;
      const at = history.current.locations.findIndex((candidate) => isAt(candidate));
      if (at >= 0 && at !== history.current.idx && isBrowserAt(history.current.locations[at])) {
        setHistoryJump(at, scrollTop);
        settle(getPrevLocation());
      }
      return true;
    };
    //? A pop that lands as this one plays finds the stack still on the page it came back to, and does nothing.
    const settleAndFollow = (prev: Location | null) => {
      settle(prev);
      window.setTimeout(() => {
        if (!isBrowserAt(getCurrentLocation())) void window.onpopstate?.(new PopStateEvent("popstate"));
      }, 16);
    };
    if (routeType === "forward") {
      const location = getCurrentLocation();
      if (shouldPrepareFrameTransition(href)) await startFrameTransition();
      if (isOvertaken(location)) return;
      setHistoryForward({ type: "popForward", location, scrollTop });
      settleAndFollow(location);
    } else {
      const location = getCurrentLocation();
      if (shouldPrepareFrameTransition(href)) await startFrameTransition();
      if (!isUaAnimated) await onBack.current[CsrSlide.motionOf(location)]?.();
      if (isOvertaken(location)) return;
      setHistoryBack({ type: "popBack", location, scrollTop });
      settleAndFollow(getPrevLocation());
    }
  };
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

const useCsrRouter = ({ refs, nav, navigation }: RouterParts) => {
  const { pendingNavigation, pageContentRef, waitingNavigation, onBack, latestRouter } = refs;
  const { getCurrentLocation, getPrevLocation, getScrollTop, history, location, findPage, setHistoryBack } = nav;
  const { cancelPendingNavigation, rewriteUnder, runForwardNavigation, broadcastSyncNavigation, settle } = navigation;
  const { shouldPrepareFrameTransition, startFrameTransition } = navigation;
  const getRouter = useCallback((): RouterInstance => {
    const playBack = (transition: TransitionType) => onBack.current[transition]?.();
    const forward = (kind: "push" | "replace") => (href: string, options?: RouteOptions) => {
      const scrollToTop = options?.scrollToTop;
      const location = getCurrentLocation();
      debugFrame(`router.${kind}`, { from: location.href, to: href, scrollToTop });
      //? A replace takes the place of the move it cancels, as a guard refusing the page on its way redirects.
      const inPlaceOf = (move: NavigationIntent | null) => (move?.kind === "push" ? "push" : kind);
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
      if (rewriteUnder(href, options)) return;
      const isElsewhere = CsrServer.isElsewhere(location.entryId);
      const pending = pendingNavigation.current;
      //? The page on its way may itself lead back to the one that redirected to it, which is then asked again.
      const isLedBack = !!pending && RouteRun.askerOf(options) === pending.to.entryId;
      const isStale = isRedirectMove(options) && !isLedBack && !!pending && sentByRedirect.has(pending);
      const isAsked = !!pending && pending.to.href === href && !CsrServer.isElsewhere(pending.to.entryId);
      if (pending && (isAsked || (location.href === href && isStale))) return CsrMoves.of(pending);
      const held = kind === "replace" ? CsrLinkOpening.hold(pending?.to ?? location, href, options) : null;
      if (held) return held === "again" ? openAgain(navigation) : CsrMoves.of(pending);
      //? Typed so the API report prints `NavigationIntent` bare; it spells out any type this file does not import.
      const cancelled: NavigationIntent | null = cancelPendingNavigation();
      if (location.href === href && !isElsewhere && !LaidUnder.of(options).length) {
        CsrMoves.settle(cancelled);
        CsrPendingNavigation.end();
        if (cancelled) NativeNavigation.turnedBack();
        if (!pageContentRef.current) return;
        if (location.hash) FragmentLanding.start(location, () => pageContentRef.current);
        else pageContentRef.current.scrollTop = getScrollTop(location) ?? 0;
        return;
      }
      //? A page a link opened may send the visitor on before it shows: the pages under it are under that one too.
      const isSentOn = kind === "replace" && !VisitorMove.isPressed && !LaidUnder.of(options).length;
      const replaced = { to: cancelled?.to, ...(isSentOn ? { under: LaidUnder.ofLink(cancelled) } : {}) };
      const made = runForwardNavigation(inPlaceOf(cancelled), href, options, replaced);
      if (!cancelled && pendingNavigation.current && isRedirectMove(options))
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
        CsrMoves.settle(waitingNavigation.current);
        waitingNavigation.current = null;
        CsrPendingNavigation.end();
        //? Back from a page still preparing returns to the one on screen, which is where the frame already is.
        const cancelled = cancelPendingNavigation();
        CsrMoves.settle(cancelled);
        if (cancelled && !isSentOn) return;
        const targetLocation = getPrevLocation();
        if (!targetLocation) return;
        const location = getCurrentLocation();
        debugFrame("router.back", { from: location.href, to: targetLocation.href, scrollToTop });
        CsrLaidPages.reveal(history.current, targetLocation);
        //? Sent before the animation, so the screens following this one play their back alongside it, not after it.
        broadcastSyncNavigation("back", getSyncRouteHref(targetLocation));
        if (shouldPrepareFrameTransition()) await startFrameTransition();
        await playBack(CsrSlide.motionOf(location));
        //? A second back asked for while this page left would take the one under it off the stack too, and the
        //? browser's own has moved the address already: its popstate moves the stack.
        if (getCurrentLocation() !== location || !isBrowserAt(location)) return;
        const scrollTop = pageContentRef.current?.scrollTop ?? 0;
        setHistoryBack({ type: "back", location, scrollTop, scrollToTop });
        settle(getPrevLocation());
        await csrLocation.back();
      },
    };
    window.onpopstate = popstateOf({ refs, nav, navigation });
    return router;
  }, [location, runForwardNavigation, cancelPendingNavigation, broadcastSyncNavigation, shouldPrepareFrameTransition]);
  const liveRouter = getRouter();
  latestRouter.current = liveRouter;
  useEffect(() => {
    const owed = pendingNavigation.current ? undefined : CsrLinkOpening.returnTo(getCurrentLocation());
    if (owed) void currentRouter(latestRouter).replace(owed.href, owed.options);
  }, [location, nav.pendingLocation]);
  //? CSR.Wrapper hands this to `router.init` once, at mount, so each call has to run the latest render's closures.
  const [router] = useState<RouterInstance>(() => ({
    push: (href, routeOptions) => currentRouter(latestRouter).push(href, routeOptions),
    replace: (href, routeOptions) => currentRouter(latestRouter).replace(href, routeOptions),
    prefetch: (href, priority) => currentRouter(latestRouter).prefetch?.(href, priority),
    back: (routeOptions) => currentRouter(latestRouter).back(routeOptions),
    refresh: (options) => currentRouter(latestRouter).refresh(options),
    ...RouteRun.routerHooks,
  }));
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
  useCsrStackLifecycle({ refs, nav, frame, keyboard, csrTransition });

  return {
    ...routeState,
    ...csrTransition,
    page,
  } satisfies CsrContextType;
};
