"use client";
import { useEffect, useRef } from "react";
import type { usePageActivity } from "./usePageActivity";

//? Effects stop while the page is hidden, so a cleanup is the one place that sees it leave the screen. A page drawn
//? ahead counts as wanted, so one passed over and tapped again runs again out of sight, not once it is shown.
export const useOnScreen = (activity: ReturnType<typeof usePageActivity>, locationId: string | null) => {
  const isWanted = activity === "current" || activity === "pending";
  const onScreenRef = useRef(isWanted);
  const locationIdRef = useRef(locationId);
  locationIdRef.current = locationId;
  useEffect(() => {
    onScreenRef.current = activity === "current" || activity === "pending";
    return () => {
      onScreenRef.current = false;
    };
  }, [activity]);
  return {
    returned: isWanted && !onScreenRef.current,
    isShown: (id: string | null) => onScreenRef.current && locationIdRef.current === id,
    isOnScreen: () => onScreenRef.current,
  };
};
