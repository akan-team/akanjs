"use client";
import { getEnv } from "akanjs/base";
import { useMemo } from "react";
import { usePage } from "./clientRuntime";
import { usePathCtx } from "./csrTypes";
import { type PendingLocation, pendingLocationOf } from "./pendingLocation";
import { PendingNavigation } from "./pendingNavigation";
import { getPathInfo } from "./router";

/** The location a navigation is loading, from the press until its page is drawn or shows its fallback; else `null`. */
export const usePendingNavigation = (): PendingLocation | null => {
  const pending = PendingNavigation.use((href) => href);
  const { lang } = usePage();
  const prefix = usePathCtx().prefix ?? "";
  return useMemo(() => {
    if (!pending) return null;
    const { renderMode, operationMode } = getEnv();
    //? A CSR stack pushes the basePath into every address; a server-rendered one shows it only in local mode.
    const visiblePrefix = renderMode === "csr" || operationMode === "local" ? prefix : "";
    return pendingLocationOf(pending, (href) => getPathInfo(href, lang, visiblePrefix).path);
  }, [pending, lang, prefix]);
};
