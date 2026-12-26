"use client";
import { useEffect } from "react";
import { setCookie } from "./cookie";
import { usePageActivityState } from "./csrTypes";
import { breakpointQuery, type TailwindBreakpoint } from "./frameConfig";
import { router } from "./router";
import type { RefreshOptions } from "./rscNavigation";
import { ScreenBreakpoint } from "./screenBreakpoint";

export interface BreakpointWatchProps {
  /** What the route was drawn with, for each breakpoint it declared. */
  drawn: Partial<Record<TailwindBreakpoint, boolean>>;
  scope: NonNullable<RefreshOptions["scope"]>;
}

//? Drawn beside every route that declared a breakpoint, by the server's composer and by a CSR layer. It leaves the
//? screen's breakpoint in the cookie the next server render reads, and asks for the route again when the screen is not
//? what it was drawn for: a first visit the server guessed wrong, a window resized, a device turned, a parked page
//? shown again. An unchanged answer asks no more.
/** @internal */
export const BreakpointWatch = ({ drawn, scope }: BreakpointWatchProps) => {
  const { activity } = usePageActivityState();
  const drawnKey = JSON.stringify(drawn);
  useEffect(() => {
    if (activity !== "current") return;
    const watched = (Object.keys(drawn) as TailwindBreakpoint[]).map((name) => ({
      name,
      media: window.matchMedia(breakpointQuery(name)),
    }));
    const settle = () => {
      setCookie(ScreenBreakpoint.cookie, ScreenBreakpoint.current());
      if (watched.some(({ name, media }) => media.matches !== drawn[name]))
        ScreenBreakpoint.redraw(scope, (options) => router.refresh(options));
    };
    settle();
    for (const { media } of watched) media.addEventListener("change", settle);
    return () => {
      for (const { media } of watched) media.removeEventListener("change", settle);
    };
  }, [activity, drawnKey, scope]);
  return null;
};
