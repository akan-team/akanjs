"use client";
import { usePendingNavigation } from "akanjs/client";
import { useEffect, useState } from "react";

export const useBusyUntilMoved = (isRunning: boolean) => {
  const isMoving = usePendingNavigation() !== null;
  const [isLeaving, setIsLeaving] = useState(false);
  useEffect(() => {
    if (isRunning) {
      setIsLeaving(true);
      return;
    }
    if (isMoving) return;
    //? akanjs starts a `replace` in the phone app one task after it is asked, so an idle router may be about to move.
    const timer = setTimeout(() => setIsLeaving(false), 100);
    return () => clearTimeout(timer);
  }, [isRunning, isMoving]);
  return isRunning || (isLeaving && isMoving);
};
