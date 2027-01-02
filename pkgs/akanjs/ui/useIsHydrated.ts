"use client";
import { useSyncExternalStore } from "react";

const unchanging = () => () => undefined;

/** False on the server, and while React hydrates what it drew there. */
export const useIsHydrated = () =>
  useSyncExternalStore(
    unchanging,
    () => true,
    () => false,
  );
