"use client";
import { useSpringValue } from "@react-spring/web";
import type { RouteState, UseCsrTransition } from "akanjs/client";
import { useLayoutEffect, useMemo } from "react";
import { CsrSlide } from "./csrSlide";

export const useFadeSpring = () => {
  const transUnit = useSpringValue(1, { config: { clamp: true } });
  const transUnitRange = useMemo(() => [0, 1], []);
  return {
    transUnit,
    transUnitRange,
    transProgress: transUnit.to((unit) => unit),
    transPercent: transUnit.to([0, 1], [0, 100], "clamp"),
  };
};

export const useSlideSpring = (size: number) => {
  const transUnit = useSpringValue(0, { config: { clamp: true } });
  const transUnitRange = useMemo(() => [size, 0], [size]);
  const transUnitReversed = transUnit.to((unit) => transUnitRange[0] - unit);
  const transUnitRangeReversed = useMemo(() => [0, size], [size]);
  return {
    transUnit,
    transUnitRange,
    transProgress: transUnitReversed.to(transUnitRangeReversed, [0, 1], "clamp"),
    transPercent: transUnitReversed.to(transUnitRangeReversed, [0, 100], "clamp"),
  };
};

export const usePlayOnForward = (
  { transUnit, transUnitRange }: Pick<UseCsrTransition, "transUnit" | "transUnitRange">,
  { history, location }: RouteState,
  config: { duration: number; easing?: (t: number) => number },
) => {
  //? Before paint: started from a passive effect, the incoming page showed one frame at rest before it slid in.
  useLayoutEffect(() => {
    if (history.current.type === "forward" && !CsrSlide.isStill(location.entryId)) {
      void transUnit.start(transUnitRange[0], { immediate: true });
      void transUnit.start(transUnitRange[1], { config });
    } else void transUnit.start(transUnitRange[1], { immediate: true });
  }, [location.entryId ?? location.pathname]);
};
