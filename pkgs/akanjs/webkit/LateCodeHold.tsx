"use client";
import * as React from "react";
import type { PageActivityState } from "../client/csrTypes";
import { LateCode } from "../client/lateCode";
import { sharedContextKey } from "../client/sharedContextKey";

//? Read off the global, as `lazy()` runs where React has no contexts to import too. None is there outside a frame.
const isInFront = () => {
  const held = globalThis as { [slot: symbol]: React.Context<never> | undefined };
  const scope = held[sharedContextKey("frameScope")] as React.Context<"page" | "kept"> | undefined;
  const name = scope && React.use(scope) === "kept" ? "keptPageActivity" : "pageActivity";
  const activity = held[sharedContextKey(name)] as React.Context<PageActivityState> | undefined;
  return !activity || React.use(activity).activity === "current";
};

/** Stands in the place of a piece of `lazy()` until its code is in, for `navigate` of the in-page agent to wait out. */
export const LateCodeHold = (): null => {
  const isShown = isInFront();
  //? Not a passive effect: those of a piece another load hides again would keep it counted.
  React.useLayoutEffect(() => (isShown ? LateCode.hold() : undefined), [isShown]);
  return null;
};
