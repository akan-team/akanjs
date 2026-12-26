"use client";
import { usePendingNavigation } from "akanjs/client";
import { useEffect, useState } from "react";

//* A press that leaves the page: true from the press until the next page is there or the move came to nothing.
export const useGoing = () => {
  const isMoving = usePendingNavigation() !== null;
  const [isPressed, setIsPressed] = useState(false);
  useEffect(() => {
    if (!isMoving) setIsPressed(false);
  }, [isMoving]);
  const press = () => setIsPressed(true);
  return { isGoing: isPressed && isMoving, press };
};
