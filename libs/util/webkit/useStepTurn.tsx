"use client";
import { usePage, usePendingNavigation } from "akanjs/client";
import { useLayoutEffect, useRef } from "react";

export type StepTurn = "next" | "back";

interface Shown {
  flow: string;
  at: number;
  from: number;
}
const shownStep: Shown = { flow: "", at: -1, from: -1 };
const shownFill: Shown = { flow: "", at: -1, from: -1 };
const fromOf = (shown: Shown, flow: string, at: number) => {
  if (shown.flow !== flow) Object.assign(shown, { flow, at, from: -1 });
  else if (shown.at !== at) Object.assign(shown, { from: shown.at, at });
  return shown.from;
};
export const stepShownBefore = (order: readonly string[], at: number) => fromOf(shownStep, order.join(","), at);

interface StepTurnOptions {
  order: readonly string[];
  step: string;
  param: string;
}
export const useStepTurn = ({ order, step, param }: StepTurnOptions) => {
  const ref = useRef<HTMLDivElement>(null);
  const { path } = usePage();
  const pending = usePendingNavigation();
  const at = Math.max(0, order.indexOf(step));
  const pendingParam = pending?.path === path ? pending.searchParams[param] : undefined;
  const pendingAt = pending?.path === path ? Math.max(0, order.indexOf(String(pendingParam ?? ""))) : at;
  const leave: StepTurn | null = pendingAt === at ? null : pendingAt > at ? "next" : "back";
  useLayoutEffect(() => {
    const from = stepShownBefore(order, at);
    if (!ref.current || from < 0 || from === at) return;
    ref.current.dataset.stepTurn = at > from ? "next" : "back";
    ref.current.parentElement?.scrollTo({ top: 0 });
  }, [at]);
  return { ref, leave };
};

export const useFillFrom = (ratio: number, flow: string) => {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const fill = ref.current;
    const from = fromOf(shownFill, flow, ratio);
    if (!fill || from < 0 || from === ratio) return;
    fill.style.width = `${from * 100}%`;
    void fill.offsetWidth;
    fill.style.width = `${ratio * 100}%`;
  }, [ratio, flow]);
  return { ref };
};
