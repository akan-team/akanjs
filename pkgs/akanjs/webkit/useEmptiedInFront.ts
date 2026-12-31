"use client";
import { useEffect } from "react";
import { CsrDeparture } from "./CsrDeparture";

//? The router may lead the visitor back to a page before React has seen them leave it, and then nothing else tells its
//? layers that they came back: a Forward pressed while the browser's Back still plays the leave tells of no move either.
export const useEmptiedInFront = (isEmptied: boolean, entryId: string | undefined, askAgain: () => void) => {
  useEffect(() => {
    if (!isEmptied || !entryId) return;
    const check = () => {
      if (CsrDeparture.isInFront(entryId)) askAgain();
    };
    check();
    const timer = setInterval(check, 16);
    return () => clearInterval(timer);
  }, [isEmptied, entryId]);
};
