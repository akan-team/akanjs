"use client";
import { st, usePage } from "@libs/util/client";
import { getPathInfo, usePathCtx } from "akanjs/client";

//* The store's pathname moves when a navigation starts, a prop from a layout's server render only once the page arrives.
export const useLivePath = () => {
  const { lang } = usePage();
  const { prefix, location } = usePathCtx();
  const statePathname = st.use.pathname();
  const pathname = typeof window === "undefined" ? (location?.pathname ?? statePathname) : statePathname;
  return { livePath: getPathInfo(pathname, lang, prefix ?? "").path || "/" };
};
