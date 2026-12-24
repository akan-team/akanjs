"use client";
import { type FocusEvent, type KeyboardEvent, type RefObject, useEffect, useRef, useState } from "react";

const controlSelector =
  "a[href], button, input:not([type='hidden']), select, textarea, summary, [contenteditable]:not([contenteditable='false']), [tabindex]";
// A wrapper made a button by `usePressable` still holds nothing of its own to press.
const PRESSABLE_ATTR = "data-akan-pressable";
const ownControlSelector = controlSelector.replace("[tabindex]", `[tabindex]:not([${PRESSABLE_ATTR}])`);
/** A field, whose arrow keys are its own. */
export const typingSelector =
  "input:not([type='button']):not([type='checkbox']):not([type='submit']), select, textarea, [role='combobox'], [contenteditable]:not([contenteditable='false'])";

/** What Tab stops at inside `root`, in its order. */
export const focusablesIn = (root: Element | null) =>
  [...(root?.querySelectorAll<HTMLElement>(controlSelector) ?? [])].filter(
    (el) =>
      el.tabIndex >= 0 &&
      !el.matches(":disabled") &&
      !el.closest("[hidden], [inert]") &&
      (el.checkVisibility?.({ visibilityProperty: true }) ?? true),
  );

const SHOWN_WITHIN_FRAMES = 30;

/** Focuses `target()` once it can take focus: an overlay is hidden until it is placed or its opening motion starts. */
export const focusOnceShown = (target: () => HTMLElement | null | undefined) => {
  let frame = 0;
  const attempt = (framesLeft: number) => {
    const el = target();
    el?.focus({ preventScroll: true });
    if (framesLeft && (!el || document.activeElement !== el))
      frame = requestAnimationFrame(() => attempt(framesLeft - 1));
  };
  attempt(SHOWN_WITHIN_FRAMES);
  return () => cancelAnimationFrame(frame);
};

/** Tab goes round inside `panel` instead of on to the page drawn under it. */
export const keepTabInside = (event: KeyboardEvent<HTMLElement>, panel: HTMLElement | null) => {
  // React hands over keys of an overlay portalled out of the panel too; those are that overlay's.
  if (event.key !== "Tab" || event.defaultPrevented || !panel?.contains(event.target as Node)) return;
  const stops = focusablesIn(panel);
  const at = document.activeElement;
  const isAtEdge = event.shiftKey ? at === stops[0] || at === panel : at === stops.at(-1) || !stops.length;
  if (!isAtEdge) return;
  event.preventDefault();
  (event.shiftKey ? stops.at(-1) : stops[0])?.focus();
};

/** What had the focus as `open` turned true. */
export const useOpenedFrom = (open: boolean) => {
  const openedFrom = useRef<Element | null>(null);
  const wasOpen = useRef(false);
  // Read while rendering: by the time an effect runs, an `autoFocus` field in the surface already has the focus.
  if (open !== wasOpen.current && typeof document !== "undefined") {
    wasOpen.current = open;
    if (open) openedFrom.current = document.activeElement;
  }
  return openedFrom;
};

/** Moves focus into a surface as it opens and back to where it was as it closes. */
export const useFocusInside = (open: boolean, panelRef: RefObject<HTMLElement | null>) => {
  const openedFrom = useOpenedFrom(open);
  useEffect(() => {
    if (!open) return;
    const cancel = panelRef.current?.contains(document.activeElement) ? null : focusOnceShown(() => panelRef.current);
    return () => {
      cancel?.();
      const from = openedFrom.current;
      const at = document.activeElement;
      const isLeftBehind = !at || at === document.body || !!panelRef.current?.contains(at);
      if (isLeftBehind && from instanceof HTMLElement && document.contains(from)) from.focus({ preventScroll: true });
    };
  }, [open]);
};

const isPressKey = (event: KeyboardEvent) => event.key === "Enter" || event.key === " ";

/** Props for an element that takes a click but is no button of its own. */
export const pressableProps = {
  [PRESSABLE_ATTR]: "",
  role: "button",
  tabIndex: 0,
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
    if (event.target !== event.currentTarget || !isPressKey(event)) return;
    event.preventDefault();
    event.currentTarget.click();
  },
} as const;

/** `onFocus`/`onBlur` for an element that opens on hover: a key's focus opens it, and leaving it for good closes it. */
export const hoverByFocus = (open: () => void, close: () => void) => ({
  onFocus: (event: FocusEvent<HTMLElement>) => {
    if (event.target.matches(":focus-visible")) open();
  },
  onBlur: (event: FocusEvent<HTMLElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget)) close();
  },
});

/** For a wrapper whose click opens something: with nothing in it that a key can reach, the wrapper is the button. */
export const usePressable = (ref: RefObject<HTMLElement | null>) => {
  const [isBare, setIsBare] = useState(false);
  useEffect(() => {
    const el = ref.current;
    setIsBare(!!el?.childNodes.length && !el.querySelector(ownControlSelector));
  });
  return isBare ? pressableProps : null;
};
