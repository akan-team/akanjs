"use client";
import { usePathCtx } from "akanjs/client";

/** The address of a page that stays mounted from one to the next (`remount: false`), `undefined` on any other page. */
export const usePageAddress = (): string | undefined => {
  const { location } = usePathCtx();
  return location?.pathRoute?.pageState?.remount === false ? location.pathname : undefined;
};
