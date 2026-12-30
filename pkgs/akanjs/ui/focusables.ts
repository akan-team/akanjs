"use client";
import { type KeyboardEvent, type RefObject, useEffect, useRef, useState } from "react";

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

//? Safari's own Tab goes past these unless the person set it otherwise, so from the last field before one it would
//? leave the panel. A `tabindex` written on one makes it stop there.
const passedInSafari =
  "a:not([tabindex]), button:not([tabindex]), input:is([type='checkbox'], [type='radio'], [type='range'], [type='file'], [type='color'], [type='button'], [type='submit'], [type='reset']):not([tabindex])";
const isPassedByBrowser = (stop: Element) => navigator.vendor.startsWith("Apple") && stop.matches(passedInSafari);

const isRadio = (el: Element | null): el is HTMLInputElement =>
  el instanceof HTMLInputElement && el.type === "radio" && !!el.name;
/** Radios of one name are one stop: the checked one, and none of them for Tab out of the group. */
const isOneOfTaken = (stop: Element, at: Element, stops: Element[]) => {
  if (!isRadio(stop)) return false;
  const isMate = (el: Element): el is HTMLInputElement => isRadio(el) && el.name === stop.name && el.form === stop.form;
  return stop !== at && (isMate(at) || (!stop.checked && stops.some((el) => isMate(el) && el.checked)));
};

/** Tab goes round inside `panel` instead of on to the page drawn under it. */
export const keepTabInside = (event: KeyboardEvent<HTMLElement>, panel: HTMLElement | null) => {
  // React hands over keys of an overlay portalled out of the panel too; those are that overlay's.
  if (event.key !== "Tab" || event.nativeEvent.isComposing || event.defaultPrevented) return;
  if (!panel?.contains(event.target as Node)) return;
  const at = document.activeElement ?? panel;
  const all = focusablesIn(panel);
  const stops = all.filter((stop) => !isOneOfTaken(stop, at, all));
  const side = event.shiftKey ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
  const isAhead = (stop: Element) => !!(at.compareDocumentPosition(stop) & side);
  const next = event.shiftKey ? stops.findLast(isAhead) : stops.find(isAhead);
  if (next && !isPassedByBrowser(next)) return;
  event.preventDefault();
  (next ?? stops.at(event.shiftKey ? -1 : 0))?.focus();
};

/** A dialog, sheet, drawer or question on screen, what had the focus as it opened, and the one that was in. */
interface Surface {
  panelRef: RefObject<HTMLElement | null>;
  from: Element | null;
  under?: Surface;
}
const openSurfaces = new Set<Surface>();

/** What to go back to: one that has closed took its buttons along, so the focus goes to what that one was opened from. */
const openerOf = (surface: Surface) => {
  while (surface.under && !openSurfaces.has(surface.under)) {
    const { from, under } = surface.under;
    Object.assign(surface, { from, under });
  }
  return surface.from;
};

//? A live range stays at the place of what it stood before once that is removed, as the browser's own start of a Tab does.
let lastFocused: Range | null = null;
const noteFocus = ({ target }: FocusEvent) => {
  if (!(target instanceof Element) || !target.parentNode) return;
  lastFocused ??= document.createRange();
  lastFocused.setStartBefore(target);
  lastFocused.collapse(true);
};

const isShown = (panel: HTMLElement | null) =>
  !!panel && (panel.checkVisibility?.({ visibilityProperty: true }) ?? true);

/**
 * Tab with nothing focused, as after the row it was on is removed: no key reaches `keepTabInside` then, and the browser's
 * own step from the panel's last control is out to the page under it.
 */
const keepLostTabInside = (event: globalThis.KeyboardEvent) => {
  if (event.key !== "Tab" || event.isComposing || event.defaultPrevented) return;
  if (document.activeElement && document.activeElement !== document.body) return;
  const panel = [...openSurfaces].map(({ panelRef }) => panelRef.current).findLast(isShown);
  if (!panel) return;
  const stops = focusablesIn(panel);
  const sideOf = (stop: Element) => lastFocused?.comparePoint(stop, 0) ?? 0;
  const next = event.shiftKey
    ? (stops.findLast((stop) => sideOf(stop) < 0) ?? stops.at(-1))
    : (stops.find((stop) => sideOf(stop) > 0) ?? stops[0]);
  (next ?? panel).focus();
  if (document.activeElement !== document.body) event.preventDefault();
};

const addSurface = (surface: Surface) => {
  openSurfaces.add(surface);
  if (openSurfaces.size > 1) return;
  document.addEventListener("focusin", noteFocus);
  document.addEventListener("keydown", keepLostTabInside);
};
const dropSurface = (surface: Surface) => {
  openSurfaces.delete(surface);
  if (openSurfaces.size) return;
  document.removeEventListener("focusin", noteFocus);
  document.removeEventListener("keydown", keepLostTabInside);
  lastFocused = null;
};

/** Moves focus into a surface as it opens and back to where it was as it closes. */
export const useFocusInside = (open: boolean, panelRef: RefObject<HTMLElement | null>) => {
  const surface = useRef<Surface | null>(null);
  // Read while rendering: by the time an effect runs, an `autoFocus` field in the surface already has the focus.
  if (open !== !!surface.current && typeof document !== "undefined") {
    const from = document.activeElement;
    const under = [...openSurfaces].reverse().find((other) => other.panelRef.current?.contains(from));
    surface.current = open ? { panelRef, from, under } : null;
  }
  useEffect(() => {
    const own = surface.current;
    if (!open || !own) return;
    addSurface(own);
    openerOf(own);
    const cancel = panelRef.current?.contains(document.activeElement) ? null : focusOnceShown(() => panelRef.current);
    return () => {
      cancel?.();
      dropSurface(own);
      const from = openerOf(own);
      const at = document.activeElement;
      const layer = panelRef.current?.closest("[data-akan-overlay]") ?? panelRef.current;
      const isLeftBehind = !at || at === document.body || !!layer?.contains(at);
      if (!isLeftBehind) return;
      const back = from instanceof HTMLElement && document.contains(from) ? from : own.under?.panelRef.current;
      back?.focus({ preventScroll: true });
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

/** A box of `display: contents` draws no focus ring and takes no focus in some browsers, so one that is a button is laid out. */
export const classOfPressable = (className: string | undefined, isPressable: boolean) =>
  isPressable && className === "contents" ? "inline" : className;

/** For a wrapper whose click opens something: with nothing in it that a key can reach, the wrapper is the button. */
export const usePressable = (ref: RefObject<HTMLElement | null>) => {
  const [isBare, setIsBare] = useState(false);
  useEffect(() => {
    const el = ref.current;
    setIsBare(!!el?.childNodes.length && !el.querySelector(ownControlSelector));
  });
  return isBare ? pressableProps : null;
};
