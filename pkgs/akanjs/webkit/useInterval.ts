"use client";
import { isThenable } from "akanjs/common";
import { useEffect, useRef } from "react";
import { timerMs } from "../common/timerMs";

/** Runs the latest callback every `delay` ms, but for a turn that comes while the promise of the last one is still out. */
export const useInterval = (callback: (() => void) | (() => Promise<void>), delay: number) => {
  const savedCallback = useRef<(() => void) | (() => Promise<void>) | null>(null);
  useEffect(() => {
    savedCallback.current = callback;
  }, [callback]);
  useEffect(() => {
    let isOut = false;
    const tick = () => {
      if (isOut) return;
      const run = savedCallback.current?.();
      if (!isThenable(run)) return;
      isOut = true;
      void (run as Promise<void>).finally(() => {
        isOut = false;
      });
    };

    const id = setInterval(tick, timerMs(delay));
    return () => {
      clearInterval(id);
    };
  }, [delay]);
  return savedCallback;
};
