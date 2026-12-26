"use client";
import { useEffect, useState } from "react";
import { waitOrLineBack } from "../../client/goneChunk";
import type { PageNotices } from "../../client/pageNotices";
import { typedFields } from "./typedFields";

const noticesAfterMs = 2000;
const noticesAgainMs = 1000;

export const useNotices = (notices?: PageNotices) => {
  const [drawer, setDrawer] = useState<typeof import("./PageNotices") | null>(null);
  useEffect(() => {
    //? Held in memory before it is needed: a lost line keeps this file away, and a deploy takes it with the others. On a
    //? CSR page every build names it anew, so it has to be in as soon as there is something to lose.
    let wait = noticesAgainMs;
    let isLeft = false;
    //? A server that restarts is back within seconds, and the browser says nothing of it.
    const hold = () =>
      void import("./PageNotices").then(setDrawer, async () => {
        await waitOrLineBack(wait);
        wait *= 1.5;
        if (!isLeft) hold();
      });
    const begin = () => {
      stopWaiting();
      hold();
    };
    const timer = setTimeout(begin, noticesAfterMs);
    document.addEventListener("input", begin, true);
    const stopWaiting = () => {
      clearTimeout(timer);
      document.removeEventListener("input", begin, true);
    };
    return () => {
      isLeft = true;
      stopWaiting();
    };
  }, []);
  useEffect(() => drawer?.giveNotices(typedFields, notices), [drawer]);
  return drawer;
};
