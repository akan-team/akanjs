"use client";
import { defaultPageState, Device, router, type RouteState, type UseCsrTransition } from "akanjs/client";
import { clamp } from "akanjs/common";
import { type RefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { backBySwipe } from "./backBySwipe";
import {
  fadeIn,
  fadeOut,
  type FramePageState,
  pageContentStyle,
  prevPageContentStyle,
  ridesPage,
  tween,
  tweenedBottomInset,
  tweenedSafeAreas,
  tweenedTopInset,
} from "./csrFrameStyles";
import { CsrLaidPages } from "./CsrLaidPages";
import { CsrSlide, type CsrSlideFrame } from "./csrSlide";
import { isDragLift } from "./isDragLift";
import { scrollerTakesDrag, SWIPE_BACK_EDGE_PX } from "./scrollerTakesDrag";
import { useDragWithTaps } from "./useDragWithTaps";
import { STACK_TRANSITION_DURATION_MS } from "./useFrameRuntime";
import { useSlideSpring } from "./useTransitionSpring";

//? CsrSlide.easing as a function, for a WebView without Web Animations.
const stackEasing = (t: number) => 1 - (1 - t) ** 4;

type GestureIntent = "pending" | "gesture" | "scroll";
const GESTURE_INTENT_THRESHOLD = 8;
const GESTURE_AXIS_LOCK_RATIO = 1.25;
const STACK_VELOCITY_DISMISS_THRESHOLD = 0.45;
const STACK_SETTLE_MIN_DURATION = 90;
const STACK_SETTLE_MAX_DURATION = 260;

const getVelocityAwareDuration = (distance: number, velocity: number, fallback: number) => {
  const absVelocity = Math.abs(velocity);
  if (absVelocity <= 0.01) return fallback;
  return clamp(Math.round(Math.abs(distance) / absVelocity), STACK_SETTLE_MIN_DURATION, STACK_SETTLE_MAX_DURATION);
};

const useStackSlide = (
  { transUnit, transUnitRange }: Pick<UseCsrTransition, "transUnit" | "transUnitRange">,
  { history, location, onBack }: RouteState,
  frame: CsrSlideFrame,
  backConfigRef: RefObject<{ duration: number } | null>,
) => {
  const slideRef = useRef<CsrSlide | null>(null);
  const frameRef = useRef(frame);
  frameRef.current = frame;
  const cancelSlide = useCallback(() => {
    slideRef.current?.cancel();
    slideRef.current = null;
  }, []);
  //? An interrupted slide hands where its page is to the spring, so a back or a drag goes on from there, not from rest.
  const holdSlide = useCallback(() => {
    const unit = slideRef.current?.unitNow() ?? null;
    cancelSlide();
    if (unit === null) return transUnit.get();
    void transUnit.start(unit, { immediate: true });
    return unit;
  }, []);
  useEffect(() => {
    onBack.current.stack = async () => {
      const config = backConfigRef.current;
      backConfigRef.current = null;
      const fromUnit = holdSlide();
      const share = Math.abs(transUnitRange[0] - fromUnit) / Math.max(1, transUnitRange[0]);
      const slide = CsrSlide.isCalm
        ? null
        : CsrSlide.play(frameRef.current, {
            fromUnit,
            toUnit: transUnitRange[0],
            duration: config?.duration ?? Math.max(120, STACK_TRANSITION_DURATION_MS * share),
            keep: true,
          });
      if (!slide) {
        await transUnit.start(transUnitRange[0], config ? { config } : undefined);
        return;
      }
      //? Kept at its end until the page under takes the screen, which cancels it; ended, the page would snap back.
      slideRef.current = slide;
      await slide.finished;
      //? Cancelled, it has made room for another page, which the spring would move off the screen.
      if (slideRef.current !== slide) return;
      await transUnit.start(transUnitRange[0], { immediate: true });
    };
  }, [transUnitRange]);
  useLayoutEffect(() => {
    cancelSlide();
    //? Every page runs this hook whatever its transition, and a slide moves the frame's parts itself rather than a
    //? spring only a stack page reads, so a page that does not slide in (a tab switched with `none`) must not start one.
    const isStack = CsrSlide.motionOf(location) === "stack";
    if (history.current.type !== "forward" || CsrSlide.isCalm || !isStack || CsrSlide.isStill(location.entryId)) {
      //? Not an immediate `start`, which lands a frame later: a back in that frame would slide from the last one's end.
      transUnit.set(transUnitRange[1]);
      return;
    }
    const slide = CsrSlide.play(frameRef.current, {
      fromUnit: transUnitRange[0],
      toUnit: transUnitRange[1],
      duration: STACK_TRANSITION_DURATION_MS,
    });
    if (slide) {
      slideRef.current = slide;
      void transUnit.start(transUnitRange[1], { immediate: true });
      return;
    }
    void transUnit.start(transUnitRange[0], { immediate: true });
    void transUnit.start(transUnitRange[1], {
      config: { duration: STACK_TRANSITION_DURATION_MS, easing: stackEasing },
    });
  }, [location.entryId ?? location.pathname]);
  return holdSlide;
};

const stackNavbarStyle = (
  { transUnit, transProgress }: ReturnType<typeof useSlideSpring>,
  clientWidth: number,
  pageState: FramePageState,
  prevPageState: FramePageState,
) => ({
  topInset: {
    containerStyle: tweenedTopInset(transProgress, pageState, prevPageState),
    ...(ridesPage(pageState)
      ? {
          contentStyle: { translateX: transUnit },
          prevContentStyle: {
            translateX: transUnit.to((unit) => (unit - clientWidth) / 5),
            opacity: transProgress.to((progress) => 1 - progress / 2),
            clipPath: transUnit.to((unit) => CsrSlide.underBarClip(clientWidth, unit)),
          },
        }
      : {
          contentStyle: { ...fadeIn(transProgress), translateX: tween(transProgress, clientWidth / 5, 0) },
          prevContentStyle: { ...fadeOut(transProgress), translateX: tween(transProgress, 0, -clientWidth / 5) },
        }),
  },
  topLeftAction: {
    containerStyle: {
      ...tweenedTopInset(transProgress, pageState, prevPageState),
      minWidth: ridesPage(pageState)
        ? Math.max(prevPageState.topInset, pageState.topInset)
        : tween(transProgress, prevPageState.topInset, pageState.topInset),
    },
    ...(ridesPage(pageState)
      ? {
          contentStyle: { translateX: transUnit },
          prevContentStyle: {
            translateX: transUnit.to((unit) => (unit - clientWidth) / 5),
            ...fadeOut(transProgress),
          },
        }
      : { contentStyle: fadeIn(transProgress), prevContentStyle: fadeOut(transProgress) }),
  },
});

export const useStackTrans = (routeState: RouteState): UseCsrTransition => {
  const { clientWidth, clientHeight, location, prevLocation, pageContentRef } = routeState;
  const spring = useSlideSpring(clientWidth);
  const { transUnit, transUnitRange, transProgress } = spring;
  const initThreshold = useMemo(() => Math.floor(clientWidth), [clientWidth]);
  const threshold = useMemo(() => Math.floor(clientWidth / 3), [clientWidth]);
  const pageState = location.pathRoute.pageState;
  const prevPageState = prevLocation?.pathRoute.pageState ?? defaultPageState;
  const gestureIntent = useRef<GestureIntent>("pending");
  const scrollLockRef = useRef<{ overflowY: string; touchAction: string } | null>(null);
  const stackBackConfigRef = useRef<{ duration: number } | null>(null);
  const lockPageScroll = useCallback(() => {
    const pageContent = pageContentRef.current;
    if (!pageContent || scrollLockRef.current) return;
    scrollLockRef.current = {
      overflowY: pageContent.style.overflowY,
      touchAction: pageContent.style.touchAction,
    };
    pageContent.style.overflowY = "hidden";
    pageContent.style.touchAction = "none";
  }, [pageContentRef]);
  const unlockPageScroll = useCallback(() => {
    const pageContent = pageContentRef.current;
    const scrollLock = scrollLockRef.current;
    if (!pageContent || !scrollLock) return;
    pageContent.style.overflowY = scrollLock.overflowY;
    pageContent.style.touchAction = scrollLock.touchAction;
    scrollLockRef.current = null;
  }, [pageContentRef]);
  const holdSlide = useStackSlide(
    spring,
    routeState,
    { width: clientWidth, height: clientHeight, pageState, prevPageState },
    stackBackConfigRef,
  );
  useEffect(() => unlockPageScroll, [unlockPageScroll]);
  const dragOriginRef = useRef(0);

  const pageBind = useDragWithTaps(
    ({ first, last, movement: [mx, my], velocity: [vx], direction: [dx], initial: [ix], cancel, event, target }) => {
      if (first) {
        gestureIntent.current = "pending";
        stackBackConfigRef.current = null;
        unlockPageScroll();
      }
      if (ix > initThreshold) {
        gestureIntent.current = "scroll";
        cancel();
        return;
      }
      if (gestureIntent.current === "pending") {
        const absX = Math.abs(mx);
        const absY = Math.abs(my);
        const isVertical = absY >= GESTURE_INTENT_THRESHOLD && absY > absX * GESTURE_AXIS_LOCK_RATIO;
        const isHorizontal = absX >= GESTURE_INTENT_THRESHOLD && absX > absY * GESTURE_AXIS_LOCK_RATIO;
        const yields = ix > SWIPE_BACK_EDGE_PX && scrollerTakesDrag(target, pageContentRef.current, "x", mx);
        if (isVertical || (isHorizontal && yields)) {
          gestureIntent.current = "scroll";
          void transUnit.start(transUnitRange[1], { immediate: true });
          cancel();
          return;
        }
        if (!isHorizontal) return;
        gestureIntent.current = "gesture";
        dragOriginRef.current = holdSlide();
        lockPageScroll();
        CsrLaidPages.reveal(routeState.history.current, prevLocation);
        void Device.getDevice().hideKeyboard();
      }
      if (gestureIntent.current !== "gesture") {
        cancel();
        return;
      }
      if (event.cancelable) event.preventDefault();
      const unit = dragOriginRef.current + mx;
      if (unit < transUnitRange[1]) void transUnit.start(transUnitRange[1], { immediate: true });
      else if (unit > transUnitRange[0]) void transUnit.start(transUnitRange[0], { immediate: true });
      else if (!last) void transUnit.start(unit, { immediate: true });
      if (last) {
        const shouldComplete =
          isDragLift(event) && (unit > threshold || (dx > 0 && vx > STACK_VELOCITY_DISMISS_THRESHOLD));
        const target = shouldComplete ? transUnitRange[0] : transUnitRange[1];
        const duration = getVelocityAwareDuration(target - unit, vx, shouldComplete ? 150 : 180);
        if (shouldComplete) stackBackConfigRef.current = router.canGoBack() ? { duration } : null;
        else void transUnit.start(transUnitRange[1], { config: { duration } });
        unlockPageScroll();
        gestureIntent.current = "pending";
        if (!shouldComplete) return;
        backBySwipe(routeState, {
          slideOut: () => void transUnit.start(transUnitRange[0], { config: { duration } }),
          comeBack: () => {
            stackBackConfigRef.current = null;
            holdSlide();
            void transUnit.start(transUnitRange[1], { config: { duration } });
          },
        });
      }
    },
    //? Captured, the drag ends when the element under the finger leaves the DOM; the window keeps it to the lift.
    //? Touch, not pointer, events: a scroller that starts panning cancels the pointer but keeps sending touchmove.
    { pointer: { touch: true, capture: false }, eventOptions: { passive: false } },
  );

  return {
    ...tweenedSafeAreas(transProgress, clientHeight, pageState, prevPageState),
    page: {
      containerStyle: {},
      contentStyle: { ...pageContentStyle(routeState, pageState), translateX: transUnit },
    },
    prevPage: {
      containerStyle: {
        top: 0,
        left: 0,
        height: clientHeight,
        translateX: transUnit.to((unit) => (unit - clientWidth) / 5),
      },
      contentStyle: {
        ...prevPageContentStyle(clientHeight, prevPageState),
        opacity: transProgress.to((progress) => 1 - progress / 2),
      },
    },
    ...stackNavbarStyle(spring, clientWidth, pageState, prevPageState),
    bottomInset: {
      containerStyle: tweenedBottomInset(transProgress, clientHeight, pageState, prevPageState),
      contentStyle: { height: pageState.bottomInset, translateX: transUnit, ...fadeIn(transProgress) },
      prevContentStyle: {
        height: prevPageState.bottomInset,
        translateX: transUnit.to((unit) => (unit - clientWidth) / 5),
        ...fadeOut(transProgress),
      },
    },
    pageBind,
    pageClassName: "touch-pan-y",
    transDirection: "horizontal",
    ...spring,
  };
};
