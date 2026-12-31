"use client";
import { Logger } from "akanjs/common";
import { useEffect, useState } from "react";

//? Twice what a request may take. The run goes on, and its answer still takes the notice's place.
const unansweredMs = 60_000;
/** Whether a layer has waited for its guards or its render for so long that it says so, and the call that asks again. */
export const useUnanswered = (isLoading: boolean, path: string) => {
  const [isUnanswered, setIsUnanswered] = useState(false);
  const [asks, setAsks] = useState(0);
  useEffect(() => {
    if (!isLoading) return;
    const timer = setTimeout(() => {
      Logger.error(`${path} has not answered for ${unansweredMs / 1000} s: a guard or a render of it is still waiting`);
      setIsUnanswered(true);
    }, unansweredMs);
    return () => {
      clearTimeout(timer);
      setIsUnanswered(false);
    };
  }, [isLoading, path, asks]);
  return { isUnanswered: isLoading && isUnanswered, askAgain: () => setAsks((count) => count + 1) };
};
