"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

const neverChanges = () => () => undefined;

//? Not useSyncExternalStore: it renders a store change at once even inside startTransition, so the reset a full RSC
//? commit makes would show the last full page's head, path and body for a frame before the new page commits.
export const useTransitionStore = <T>(
  subscribe: (listener: () => void) => () => void,
  read: () => T | null,
): T | null => {
  const first = useRef<{ value: T | null }>(null);
  const firstOf = (value: T | null) => (first.current ??= { value }).value;
  //? React may hydrate a late Suspense boundary after the store has changed; the server drew it with nothing in there.
  const drawn = useSyncExternalStore(
    neverChanges,
    () => firstOf(read()),
    () => firstOf(null),
  );
  const [value, setValue] = useState(() => drawn);
  useEffect(() => {
    const sync = () => setValue(() => read());
    const unsubscribe = subscribe(sync);
    sync();
    return unsubscribe;
  }, [subscribe, read]);
  return value;
};
