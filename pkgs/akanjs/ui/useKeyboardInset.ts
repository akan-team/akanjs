"use client";
import { isPageKeyboardAvoidance, useVisualViewportFrame } from "akanjs/webkit";
import { type CSSProperties, type RefObject, useEffect } from "react";

/**
 * The style that ends a surface portalled out of the page at the keys, where the iOS shell no longer pans to a focused
 * field; the field `surfaceRef` holds is brought back into view once they are up.
 */
export const useKeyboardInset = (surfaceRef: RefObject<HTMLElement | null>): CSSProperties | null => {
  const { keyboardHeight } = useVisualViewportFrame();
  const inset = isPageKeyboardAvoidance() ? keyboardHeight : null;
  useEffect(() => {
    if (!inset) return;
    const duration = document.documentElement.style.getPropertyValue("--akan-keyboard-duration");
    const timer = setTimeout(
      () => surfaceRef.current?.querySelector(":focus")?.scrollIntoView({ block: "nearest" }),
      Number.parseFloat(duration),
    );
    return () => clearTimeout(timer);
  }, [inset]);
  if (inset === null) return null;
  return {
    paddingBottom: inset,
    transition: "padding-bottom var(--akan-keyboard-duration, 0ms) var(--akan-keyboard-easing, ease)",
  };
};
