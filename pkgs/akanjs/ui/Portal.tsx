"use client";

import { type ReactNode, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { reachesReact } from "../webkit/reachesReact";

const RETRY_MS = 50;

const isDrawnByReact = (element: Element) => Object.keys(element).some((key) => key.startsWith("__reactFiber$"));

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
    //? React throws away the server's HTML of a part in which it finds, as it hydrates, what the server did not draw.
    const settle = () => {
      const element = document.getElementById(id);
      const isReady = element ? isDrawnByReact(element) || reachesReact(element) : document.readyState !== "loading";
      if (isReady) setTargetElement(element);
      else timer = setTimeout(settle, RETRY_MS);
    };
    settle();
    return () => clearTimeout(timer);
  }, [id]);

  return targetElement ? createPortal(children, targetElement) : null;
};
