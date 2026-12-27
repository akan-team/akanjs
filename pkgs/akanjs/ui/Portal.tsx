"use client";

import { type ReactNode, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { reachesReact } from "../webkit/reachesReact";

const FIRST_WAIT_MS = 50;
//? React draws a waiting part anew each time it is asked, up to the piece whose code is missing.
const LONGEST_WAIT_MS = 1_000;
//? A part still waiting then has most likely lost its code: content React may throw away is better than none.
const PATIENCE_MS = 5_000;

//? React's own scripts keep a late part in a hidden element of such an id until they put it in its place.
const isArriving = (element: Element): boolean => {
  const kept = element.closest("[hidden]");
  return !!kept && (kept.id.startsWith("S:") || (!!kept.parentElement && isArriving(kept.parentElement)));
};

//? The document's own element is always hydrated by now: where it hears nothing either, the app stops the event.
const isHydrated = (element: Element) => reachesReact(element) || !reachesReact(document.documentElement);

interface PortalProps {
  children: ReactNode;
  id: string;
}

export const Portal = ({ children, id }: PortalProps) => {
  //? Null on the first client render too: the server cannot portal, and a portal created during hydration makes
  //? React claim the parent's next server node for the portal's content.
  const [targetElement, setTargetElement] = useState<HTMLElement | null>(null);

  useLayoutEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let wait = FIRST_WAIT_MS;
    let patience = PATIENCE_MS;
    //? React throws away the server's HTML of a part in which it finds, as it hydrates, what the server did not draw.
    const settle = () => {
      const element = document.getElementById(id);
      const isHere = !!element && !isArriving(element);
      const isReady = patience <= 0 || (isHere && isHydrated(element));
      setTargetElement(isReady ? element : null);
      if (isReady) return;
      timer = setTimeout(settle, wait);
      if (isHere || document.readyState !== "loading") patience -= wait;
      if (isHere) wait = Math.min(wait * 5, LONGEST_WAIT_MS);
    };
    settle();
    return () => clearTimeout(timer);
  }, [id]);

  return targetElement ? createPortal(children, targetElement) : null;
};
