"use client";
import { useEffect, useRef } from "react";
import { startVisibleInterval } from "./visibleInterval";

export const useVisibleInterval = (callback: (() => void) | (() => Promise<void>), delayMs: number) => {
  const savedCallback = useRef(callback);
  useEffect(() => {
    savedCallback.current = callback;
  }, [callback]);
  useEffect(() => startVisibleInterval(() => void savedCallback.current(), delayMs, document), [delayMs]);
};
