"use client";
import { defaultPageState, Device, type RouteState, type UseCsrTransition } from "akanjs/client";
import { clamp } from "akanjs/common";
import { useEffect, useMemo } from "react";
import { backBySwipe } from "./backBySwipe";
import {
  fadeIn,
  fadeOut,
  pageContentStyle,
  prevPageContentStyle,
  ridesPage,
  tweenedBottomInset,
  tweenedSafeAreas,
  tweenedTopInset,
} from "./csrFrameStyles";
import { CsrLaidPages } from "./CsrLaidPages";
import { isDragLift } from "./isDragLift";
import { scrollerTakesDrag } from "./scrollerTakesDrag";
import { useDragWithTaps } from "./useDragWithTaps";
import { usePlayOnForward, useSlideSpring } from "./useTransitionSpring";

const linearEasing = (t: number) => t;

export const useBottomUpTrans = (routeState: RouteState): UseCsrTransition => {
  const { clientHeight, location, prevLocation, onBack, pageContentRef } = routeState;
  const spring = useSlideSpring(clientHeight);
  const { transUnit, transUnitRange, transProgress } = spring;
  const initThreshold = useMemo(() => Math.floor(clientHeight / 3), [clientHeight]);
  const threshold = useMemo(() => Math.floor(clientHeight / 2), [clientHeight]);
  const pageState = location.pathRoute.pageState;
  const prevPageState = prevLocation?.pathRoute.pageState ?? defaultPageState;
  useEffect(() => {
    onBack.current.bottomUp = async () => {
      await transUnit.start(transUnitRange[0], { config: { duration: 220, easing: linearEasing } });
    };
  }, [transUnitRange]);
  usePlayOnForward(spring, routeState, { duration: 220, easing: linearEasing });

  const pageBind = useDragWithTaps(
    ({ first, last, tap, movement: [, my], initial: [, iy], cancel, event, target }) => {
      //? A tap still calls this on its touchend, and a preventDefault there swallows the tap's click.
      if (tap) return;
      if (iy > initThreshold || (first && scrollerTakesDrag(target, pageContentRef.current, "y", my))) {
        cancel();
        return;
      }
      if (event.cancelable) event.preventDefault();
      if (first) {
        CsrLaidPages.reveal(routeState.history.current, prevLocation);
        void Device.getDevice().hideKeyboard();
      }
      if (my < transUnitRange[1]) void transUnit.start(transUnitRange[1], { immediate: true });
      else if (my > transUnitRange[0]) void transUnit.start(transUnitRange[0], { immediate: true });
      else if (!last) void transUnit.start(my, { immediate: true });
      if (!last) return;
      if (!isDragLift(event) || my <= threshold) {
        void transUnit.start(transUnitRange[1]);
        return;
      }
      backBySwipe(routeState, {
        slideOut: () => void transUnit.start(transUnitRange[0]),
        comeBack: () => void transUnit.start(transUnitRange[1]),
      });
    },
    {
      axis: "y",
      threshold: 10,
      pointer: { touch: true, capture: false },
      eventOptions: { passive: false },
    },
  );

  return {
    ...tweenedSafeAreas(transProgress, clientHeight, pageState, prevPageState),
    page: {
      containerStyle: {},
      contentStyle: { ...pageContentStyle(routeState, pageState), translateY: transUnit },
    },
    prevPage: {
      containerStyle: {
        translateY: 0,
      },
      contentStyle: {
        ...prevPageContentStyle(clientHeight, prevPageState),
        opacity: transProgress.to((progress) => 1 - progress / 2),
      },
    },
    topInset: {
      containerStyle: tweenedTopInset(transProgress, pageState, prevPageState),
      ...(ridesPage(pageState)
        ? {
            contentStyle: { translateY: transUnit },
            //? The sheet rising covers the bar under from its bottom edge up: cut what lies below the sheet's top.
            prevContentStyle: {
              opacity: transProgress.to((progress) => 1 - progress / 2),
              clipPath: transUnit.to((unit) => {
                const covered = clamp(
                  prevPageState.topSafeArea + prevPageState.topInset - unit,
                  0,
                  prevPageState.topInset,
                );
                return `inset(0px 0px ${covered}px 0px)`;
              }),
            },
          }
        : { contentStyle: fadeIn(transProgress), prevContentStyle: fadeOut(transProgress) }),
    },
    topLeftAction: {
      containerStyle: tweenedTopInset(transProgress, pageState, prevPageState),
      contentStyle: ridesPage(pageState) ? { translateY: transUnit } : fadeIn(transProgress),
      prevContentStyle: fadeOut(transProgress),
    },
    bottomInset: {
      containerStyle: tweenedBottomInset(transProgress, clientHeight, pageState, prevPageState),
      contentStyle: fadeIn(transProgress),
      prevContentStyle: fadeOut(transProgress),
    },
    pageBind,
    pageClassName: "touch-pan-x",
    transDirection: "vertical",
    ...spring,
  };
};
