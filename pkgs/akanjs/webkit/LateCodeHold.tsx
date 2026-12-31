"use client";
import * as React from "react";
import type { PageActivityState } from "../client/csrTypes";
import { sharedContextKey } from "../client/sharedContextKey";

const COUNT = "data-akan-late-code";

//? Read off the global, as `lazy()` runs where React has no contexts to import too. None is there outside a frame.
const isInFront = () => {
  const held = globalThis as { [slot: symbol]: React.Context<never> | undefined };
  const scope = held[sharedContextKey("frameScope")] as React.Context<"page" | "kept"> | undefined;
  const name = scope && React.use(scope) === "kept" ? "keptPageActivity" : "pageActivity";
  const activity = held[sharedContextKey(name)] as React.Context<PageActivityState> | undefined;
  return !activity || React.use(activity).activity === "current";
};

//? A number on the root element: who waits may be in another bundle, and the piece in a tree with no element of the
//? page, as a canvas's is. A canvas drawn by a worker has no page at all.
const hold = () => {
  if (typeof document === "undefined") return undefined;
  const root = document.documentElement;
  const change = (by: 1 | -1) => {
    const count = Number(root.getAttribute(COUNT) ?? 0) + by;
    if (count > 0) root.setAttribute(COUNT, String(count));
    else root.removeAttribute(COUNT);
  };
  change(1);
  return () => change(-1);
};

/** Stands in the place of a piece of `lazy()` until its code is in, for `navigate` of the in-page agent to wait out. */
export const LateCodeHold = (): null => {
  const isShown = isInFront();
  //? Not a passive effect: those of a piece another load hides again would keep it counted.
  React.useLayoutEffect(() => (isShown ? hold() : undefined), [isShown]);
  return null;
};
