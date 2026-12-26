"use client";
import { appState, nativePlatform } from "akanjs/client/native";
import { useEffect, useRef } from "react";

const settleMs = 1500;

//? An iOS icon keeps the number the last push named, so a read lowers it only once the server sends the new count.
export const useIosBadgeSync = (unreadNum: number, onSync: () => void) => {
  const numRef = useRef(unreadNum);
  const syncedNumRef = useRef<number | null>(null);
  const isForcedRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  numRef.current = unreadNum;
  const schedule = (isForced: boolean) => {
    isForcedRef.current ||= isForced;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      if (!isForcedRef.current && syncedNumRef.current === numRef.current) return;
      isForcedRef.current = false;
      syncedNumRef.current = numRef.current;
      onSync();
    }, settleMs);
  };
  useEffect(() => {
    if (nativePlatform() === "ios") schedule(false);
  }, [unreadNum]);
  useEffect(() => {
    if (nativePlatform() !== "ios") return;
    const stop = appState.listen("change", ({ state }) => {
      if (state === "active") schedule(true);
    });
    return () => {
      stop();
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);
};
