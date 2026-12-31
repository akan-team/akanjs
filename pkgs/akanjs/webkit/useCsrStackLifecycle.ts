"use client";
import { getAuthToken, router as clientRouter, type UseCsrTransition } from "akanjs/client";
import { useCallback, useEffect, useRef, useState } from "react";
import { PendingNavigation } from "../client/pendingNavigation";
import { CsrInstances } from "./CsrInstances";
import { CsrLaidPages } from "./CsrLaidPages";
import { CsrPageReadiness } from "./csrPageReadiness";
import { CsrPendingNavigation } from "./csrPendingNavigation";
import { CsrRefresh } from "./csrRefresh";
import { CsrServer } from "./CsrServer";
import { CsrSlide } from "./csrSlide";
import { CsrStack } from "./CsrStack";
import { isScrolledHere } from "./csrTurn";
import { FragmentLanding } from "./FragmentLanding";
import { NativeIncoming } from "./nativeIncoming";
import { type NativeBackProgress, NativeNavigation } from "./nativeNavigation";
import { NativeUpdates } from "./nativeUpdates";
import type { CsrKeyboard } from "./useCsrKeyboard";
import type { CsrLocationState } from "./useCsrLocationState";
import type { CsrRefs } from "./useCsrRefs";
import { prepareForFrameTransition } from "./useFrameRuntime";
import type { ResolvedFrame } from "./useResolvedFrame";

export const useCsrStackLifecycle = ({
  refs: { pageContentRef, prevPageContentRef },
  nav: { location, prevLocation, history, getScrollTop, getCurrentLocation, getPrevLocation, setIsBackgrounded, phase },
  frame: { resolvedLocation, stackEntries },
  keyboard: { keyboardFrame },
  csrTransition,
}: {
  refs: CsrRefs;
  nav: CsrLocationState;
  frame: ResolvedFrame;
  keyboard: CsrKeyboard;
  csrTransition: UseCsrTransition;
}) => {
  const nativeNavigation = useRef<NativeNavigation | null>(null);
  const nativeBackStateRef = useRef({
    path: resolvedLocation.pathRoute.path,
    keyboardHeight: keyboardFrame.height,
    keyboardVisible: keyboardFrame.visible,
    router: clientRouter,
  });

  useEffect(() => {
    const [content, under] = [pageContentRef.current, prevPageContentRef.current];
    const scrollTop = getScrollTop(location);
    const scrollTo = (top: number) => {
      if (pageContentRef.current) pageContentRef.current.scrollTop = top;
    };
    if (scrollTop === null) FragmentLanding.start(location, () => pageContentRef.current);
    else if (content) content.scrollTop = scrollTop;
    //? Read again, a page that stays mounted (`remount: false`) is too short for the place it was left at until then.
    const { entryId } = location;
    const isRead = !!scrollTop && !!entryId && !isScrolledHere(location);
    const drop = isRead ? CsrPageReadiness.onceDrawn(entryId, () => scrollTo(scrollTop)) : undefined;
    const underTop = prevLocation ? getScrollTop(prevLocation) : 0;
    if (under && underTop !== null) under.scrollTop = underTop;
    else if (under && prevLocation) FragmentLanding.scrollTo(under, prevLocation.hash);
    return () => {
      drop?.();
      FragmentLanding.end();
    };
  }, [location.href]);

  useEffect(() => CsrInstances.drew(stackEntries));

  useEffect(() => {
    CsrLaidPages.reveal(history.current, location);
    for (const shown of [location, prevLocation]) if (shown?.entryId) history.current.dormant?.delete(shown.entryId);
    CsrStack.save(history.current);
  }, [location, prevLocation]);

  useEffect(() => {
    const sync = () => {
      const isHidden = document.visibilityState === "hidden";
      if (isHidden) CsrStack.keep(history.current);
      setIsBackgrounded(isHidden);
    };
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);

  useEffect(() => {
    nativeNavigation.current?.showPushesExcept(location.pathname);
  }, [location.pathname]);

  useEffect(() => {
    nativeBackStateRef.current = {
      path: resolvedLocation.pathRoute.path,
      keyboardHeight: keyboardFrame.height,
      keyboardVisible: keyboardFrame.visible,
      router: clientRouter,
    };
    nativeNavigation.current?.syncBack();
  }, [keyboardFrame.height, keyboardFrame.visible, resolvedLocation.pathRoute.path]);

  const backFollow = useRef(csrTransition);
  backFollow.current = csrTransition;
  const followedBack = useRef<UseCsrTransition | null>(null);
  const followBack = useCallback(({ phase, progress }: NativeBackProgress) => {
    if (phase === "cancelled") {
      //? By the transition the finger moved: turned since, the window may give the page another.
      const { transUnit, transUnitRange } = followedBack.current ?? backFollow.current;
      void transUnit.start(transUnitRange[1]);
      return;
    }
    const { transUnit, transUnitRange } = backFollow.current;
    const transition = CsrSlide.motionOf(getCurrentLocation());
    if (transition === "none" || history.current.idx === 0 || nativeBackStateRef.current.keyboardVisible) return;
    CsrLaidPages.reveal(history.current, getPrevLocation());
    followedBack.current = backFollow.current;
    const [hidden, shown] = transUnitRange;
    //? A slide follows the finger all the way; a fade only half, as the system's own back preview just hints.
    const follow = transition === "stack" || transition === "bottomUp" ? progress : progress / 2;
    void transUnit.start(shown + (hidden - shown) * follow, { immediate: true });
  }, []);
  const [, setReleased] = useState(0);
  const latestStackEntries = useRef(stackEntries);
  latestStackEntries.current = stackEntries;
  const releaseHidden = useCallback(() => {
    history.current.dormant ??= new Set();
    for (const { pageType, location: hidden } of latestStackEntries.current)
      if (pageType === "cached" && hidden.entryId) history.current.dormant.add(hidden.entryId);
    setReleased((count) => count + 1);
  }, []);
  useEffect(() => {
    const redraw = () => {
      if (CsrStack.redrawFor(history.current, getCurrentLocation(), getAuthToken() ?? null))
        setReleased((count) => count + 1);
    };
    redraw();
    window.addEventListener("akan:auth", redraw);
    return () => window.removeEventListener("akan:auth", redraw);
  }, []);
  useEffect(() => {
    //? A move off a page of the server just left was given up, before React drew the one it led to or after, so the
    //? visitor is on it after all: it is asked again there.
    const askAgain = () => {
      const shown = getCurrentLocation();
      if (CsrServer.isElsewhere(shown.entryId) && !CsrPendingNavigation.target()) CsrRefresh.request(shown);
    };
    if (phase === "idle") {
      CsrStack.leave(history.current, location);
      askAgain();
    }
    return PendingNavigation.subscribe(askAgain);
  }, [phase, location]);

  useEffect(() => {
    const navigation = new NativeNavigation({
      historyIdx: () => history.current.idx,
      backState: () => nativeBackStateRef.current,
      dismissKeyboard: prepareForFrameTransition,
      onBackProgress: followBack,
      onMemoryWarning: releaseHidden,
    });
    nativeNavigation.current = navigation;
    const stop = navigation.listen();
    navigation.showPushesExcept(getCurrentLocation().pathname);
    const stopUpdates = new NativeUpdates().listen();
    const stopIncoming = new NativeIncoming((page) => navigation.openIncoming(page)).listen();
    return () => {
      stop();
      stopUpdates();
      stopIncoming();
      nativeNavigation.current = null;
    };
  }, []);
};
