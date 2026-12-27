"use client";
import { useEffect } from "react";

// Shared by every overlay: with a per-component flag, the first to unmount would unlock a page another still covers.
let lockCount = 0;
let previousOverflow = "";
let previousOverscroll = "";

export const useBodyScrollLock = (active: boolean) => {
  useEffect(() => {
    if (!active || typeof document === "undefined") return;
    lockCount += 1;
    if (lockCount === 1) {
      previousOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      //? A page that scrolls in a box of its own is not held by the line above, and Chrome on Android would reload it at
      //? a pull down over the overlay.
      previousOverscroll = document.documentElement.style.getPropertyValue("overscroll-behavior-y");
      document.documentElement.style.setProperty("overscroll-behavior-y", "none");
    }
    return () => {
      lockCount -= 1;
      if (lockCount === 0) {
        document.body.style.overflow = previousOverflow;
        document.documentElement.style.setProperty("overscroll-behavior-y", previousOverscroll);
        previousOverflow = "";
        previousOverscroll = "";
      }
    };
  }, [active]);
};
