"use client";
import { useSpringValue } from "@react-spring/web";
import { defaultPageState, type RouteState, type TransitionType, type UseCsrTransition } from "akanjs/client";
import { useEffect, useMemo } from "react";
import {
  fadeIn,
  fadeOut,
  getBottomInsetTop,
  getFrameContentOffset,
  pageContentStyle,
  prevPageContentStyle,
  tween,
  tweenedBottomInset,
  tweenedSafeAreas,
  tweenedTopInset,
} from "./csrFrameStyles";
import { useBottomUpTrans } from "./useBottomUpTrans";
import { useStackTrans } from "./useStackTrans";
import { useFadeSpring, usePlayOnForward } from "./useTransitionSpring";

const FADE_TRANSITION_DURATION = 150;
const ANDROID_SCALE_TRANSITION_DURATION = 220;

const useNoneTrans = (routeState: RouteState): UseCsrTransition => {
  const { clientHeight, location, prevLocation } = routeState;
  const transUnit = useSpringValue(0, { config: { clamp: true } });
  const transUnitRange = useMemo(() => [0, 0], []);
  const pageState = location.pathRoute.pageState;
  const prevPageState = prevLocation?.pathRoute.pageState ?? defaultPageState;
  return {
    topSafeArea: {
      containerStyle: {
        backgroundColor: pageState.topSafeAreaColor,
        height: pageState.topSafeArea,
      },
    },
    bottomSafeArea: {
      containerStyle: {
        backgroundColor: pageState.bottomSafeAreaColor,
        top: clientHeight - pageState.bottomSafeArea,
        height: pageState.bottomSafeArea,
      },
    },
    page: {
      containerStyle: {
        top: 0,
        left: 0,
        height: clientHeight,
      },
      contentStyle: pageContentStyle(routeState, pageState),
    },
    prevPage: {
      containerStyle: {
        paddingTop: prevPageState.overlay?.top ? 0 : prevPageState.topSafeArea + prevPageState.topInset,
      },
      contentStyle: { opacity: 0 },
    },
    topInset: {
      containerStyle: {
        top: pageState.topSafeArea,
        height: pageState.topInset,
      },
      contentStyle: { opacity: 1 },
      prevContentStyle: { opacity: 0 },
    },
    topLeftAction: {
      containerStyle: {
        top: pageState.topSafeArea,
        height: pageState.topInset,
      },
      contentStyle: { opacity: 1 },
      prevContentStyle: { opacity: 0 },
    },
    bottomInset: {
      containerStyle: {
        height: pageState.bottomInset,
        top: getBottomInsetTop(clientHeight, pageState),
      },
      contentStyle: { opacity: 1 },
      prevContentStyle: { opacity: 0 },
    },
    pageBind: () => ({}),
    pageClassName: "touch-pan-y",
    transDirection: "none",
    transUnitRange,
    transUnit,
    transProgress: transUnit.to(() => 1),
    transPercent: transUnit.to(() => 100),
  };
};

const useFadeTrans = (routeState: RouteState): UseCsrTransition => {
  const { clientHeight, location, prevLocation, onBack } = routeState;
  const spring = useFadeSpring();
  const { transUnit, transUnitRange, transProgress } = spring;
  const pageState = location.pathRoute.pageState;
  const prevPageState = prevLocation?.pathRoute.pageState ?? defaultPageState;
  const pageBottomInsetTop = getBottomInsetTop(clientHeight, pageState);
  const prevBottomInsetTop = getBottomInsetTop(clientHeight, prevPageState);

  useEffect(() => {
    onBack.current.fade = async () => {
      await transUnit.start(transUnitRange[0], { config: { duration: FADE_TRANSITION_DURATION } });
    };
  }, []);
  usePlayOnForward(spring, routeState, { duration: FADE_TRANSITION_DURATION });

  return {
    ...tweenedSafeAreas(transProgress, clientHeight, pageState, prevPageState),
    page: {
      containerStyle: {},
      contentStyle: { ...pageContentStyle(routeState, pageState), opacity: transUnit },
    },
    prevPage: {
      containerStyle: {
        opacity: transProgress.to((progress) => 1 - progress),
      },
      contentStyle: prevPageContentStyle(clientHeight, prevPageState),
    },
    topInset: {
      containerStyle: tweenedTopInset(transProgress, pageState, prevPageState),
      contentStyle: { opacity: transProgress },
      prevContentStyle: fadeOut(transProgress),
    },
    topLeftAction: {
      containerStyle: tweenedTopInset(transProgress, pageState, prevPageState),
      contentStyle: {
        top: tween(transProgress, 0, -(pageState.bottomInset - prevPageState.bottomInset) * 2),
        ...fadeIn(transProgress),
      },
      prevContentStyle: {
        top: tween(transProgress, 0, -(pageState.bottomInset - prevPageState.bottomInset) * 2),
        ...fadeOut(transProgress),
      },
    },
    bottomInset: {
      containerStyle: tweenedBottomInset(transProgress, clientHeight, pageState, prevPageState),
      contentStyle: {
        height: pageState.bottomInset,
        translateY: transProgress.to((progress) =>
          getFrameContentOffset(pageBottomInsetTop, prevBottomInsetTop, pageBottomInsetTop, progress),
        ),
        ...fadeIn(transProgress),
        transformOrigin: "top",
      },
      prevContentStyle: {
        height: prevPageState.bottomInset,
        translateY: transProgress.to((progress) =>
          getFrameContentOffset(prevBottomInsetTop, prevBottomInsetTop, pageBottomInsetTop, progress),
        ),
        ...fadeOut(transProgress),
        transformOrigin: "top",
      },
    },
    pageBind: () => ({}),
    pageClassName: "",
    transDirection: "none",
    ...spring,
  };
};

const useScaleOutTrans = (routeState: RouteState): UseCsrTransition => {
  const { clientHeight, location, prevLocation, onBack } = routeState;
  const spring = useFadeSpring();
  const { transUnit, transUnitRange, transProgress } = spring;
  const pageState = location.pathRoute.pageState;
  const prevPageState = prevLocation?.pathRoute.pageState ?? defaultPageState;

  useEffect(() => {
    onBack.current.scaleOut = async () => {
      await transUnit.start(transUnitRange[0], { config: { duration: ANDROID_SCALE_TRANSITION_DURATION } });
    };
  }, []);
  usePlayOnForward(spring, routeState, { duration: ANDROID_SCALE_TRANSITION_DURATION });

  return {
    ...tweenedSafeAreas(transProgress, clientHeight, pageState, prevPageState),
    page: {
      containerStyle: {
        transform: transProgress.to((progress) => `scale(${0.92 + progress * 0.08})`),
      },
      contentStyle: { ...pageContentStyle(routeState, pageState), opacity: transProgress },
    },
    prevPage: {
      containerStyle: {
        transform: transProgress.to((progress) => `scale(${1 - progress * 0.02})`),
      },
      contentStyle: {
        ...prevPageContentStyle(clientHeight, prevPageState),
        opacity: transProgress.to((progress) => 1 - progress * 0.35),
      },
    },
    topInset: {
      containerStyle: tweenedTopInset(transProgress, pageState, prevPageState),
      contentStyle: { opacity: transProgress },
      prevContentStyle: fadeOut(transProgress),
    },
    topLeftAction: {
      containerStyle: tweenedTopInset(transProgress, pageState, prevPageState),
      contentStyle: { opacity: transProgress },
      prevContentStyle: fadeOut(transProgress),
    },
    bottomInset: {
      containerStyle: tweenedBottomInset(transProgress, clientHeight, pageState, prevPageState),
      contentStyle: { opacity: transProgress },
      prevContentStyle: fadeOut(transProgress),
    },
    pageBind: () => ({}),
    pageClassName: "",
    transDirection: "none",
    ...spring,
  };
};

export const useCsrTransitions = (routeState: RouteState): { [key in TransitionType]: UseCsrTransition } => {
  const useNonTransition = useNoneTrans(routeState);
  const useFadeTransition = useFadeTrans(routeState);
  const useScaleOutTransition = useScaleOutTrans(routeState);
  const useStackTransition = useStackTrans(routeState);
  const useBottomUpTransition = useBottomUpTrans(routeState);
  return {
    none: useNonTransition,
    fade: useFadeTransition,
    stack: useStackTransition,
    bottomUp: useBottomUpTransition,
    scaleOut: useScaleOutTransition,
  };
};
