"use client";
import { type KeyboardEvent, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { InputModality } from "./Link/inputModality";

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

//? A live range stays at the place of what it stood before once that is removed, as the browser's own start of a Tab does.
const rangeBefore = (el: Element, range = document.createRange()) => {
  range.setStartBefore(el);
  range.collapse(true);
  return range;
};

const OVERLAY = "[data-akan-overlay]";
const PAGE_OF_STACK = '[id^="pageContainer-"]';
const isNothingFocused = () => !document.activeElement || document.activeElement === document.body;

interface Place {
  range: Range;
  /** The innermost box that stands apart from the page around it, as an overlay or a banner fixed to the window does. */
  frame: Element | null;
}
const frameOf = (el: Element) => {
  for (let box: Element | null = el; box && box !== document.body; box = box.parentElement)
    if (box.matches(`${OVERLAY}, ${PAGE_OF_STACK}`) || getComputedStyle(box).position === "fixed") return box;
  return null;
};
const placeOf = (el: Element): Place => ({ range: rangeBefore(el), frame: frameOf(el) });

const isPressKey = ({ key }: { key: string }) => key === "Enter" || key === " ";

//? A key held down presses what has the focus again and again, so it would take away one row after another.
const dropRepeat = (event: globalThis.KeyboardEvent) => {
  if (!event.repeat || !isPressKey(event)) return;
  event.preventDefault();
  event.stopPropagation();
};
const dropRepeats = () => {
  document.addEventListener("keydown", dropRepeat, true);
  document.addEventListener("keyup", () => document.removeEventListener("keydown", dropRepeat, true), {
    capture: true,
    once: true,
  });
};

/** Focuses what follows `place` now, or else what is before it, in the smallest part of its frame that holds either. */
const focusAt = ({ range, frame }: Place) => {
  //? An overlay returns the focus itself, a page moved to has its own start, and a banner has nothing of the page by it.
  if (frame?.isConnected === false) return;
  for (let part: Node | null = range.startContainer; part instanceof Element; part = part.parentNode) {
    const stops = focusablesIn(part);
    const next = stops.find((stop) => range.comparePoint(stop, 0) > 0) ?? stops.at(-1);
    if (next) {
      dropRepeats();
      return next.focus();
    }
    if (part === frame) return;
  }
};

//? A move changes the address before the new page is drawn, and the focus of that page is not given here.
let pressedOn: string | undefined;
const notePress = () => {
  pressedOn = window.location.pathname;
};
//? A Back may lead to the very page of the last press, and one who scrolls on with the wheel is not pulled back.
const forgetPress = () => {
  pressedOn = undefined;
};
const watchPresses = () => {
  InputModality.watch();
  document.addEventListener("click", notePress, true);
  window.addEventListener("popstate", forgetPress, true);
  window.addEventListener("wheel", forgetPress, { capture: true, passive: true });
};
//? The router may hear a Back first, and React draws the page it leads to within that very event.
const isInBack = () => window.event?.type === "popstate";
const isPressedHere = () => InputModality.usesKeyboard() && pressedOn === window.location.pathname && !isInBack();

/**
 * A control that goes with the focus on it, as the button that removes its own row does, hands the focus to what stands
 * there now. Left alone it falls to the page's body, and a screen reader starts again at the top. `panelRef` is what the
 * control opened, drawn elsewhere.
 */
export const useFocusHandOver = (ref: RefObject<HTMLElement | null>, panelRef?: RefObject<HTMLElement | null>) => {
  const left = useRef<Place | null>(null);
  useLayoutEffect(() => {
    watchPresses();
    const el = ref.current;
    return () => {
      const at = document.activeElement;
      const isLeft = (!!el?.contains(at) || !!panelRef?.current?.contains(at)) && isPressedHere();
      left.current = el && isLeft ? placeOf(el) : null;
    };
  }, []);
  useEffect(
    () => () => {
      const place = left.current;
      if (!place) return;
      //? After the other effects of this update, one of which may give the focus a place of its own.
      queueMicrotask(() => {
        if (isNothingFocused()) focusAt(place);
      });
    },
    [],
  );
};

/** A dialog, sheet, drawer or question on screen, what had the focus as it opened, and the one that was in. */
interface Surface {
  panelRef: RefObject<HTMLElement | null>;
  from: Element | null;
  place?: Place;
  under?: Surface;
}
const openSurfaces = new Set<Surface>();

/** What to go back to: one that has closed took its buttons along, so the focus goes to what that one was opened from. */
const openerOf = (surface: Surface) => {
  while (surface.under && !openSurfaces.has(surface.under)) {
    const { from, place, under } = surface.under;
    Object.assign(surface, { from, place, under });
  }
  return surface.from;
};

let lastFocused: Range | null = null;
const noteFocus = ({ target }: FocusEvent) => {
  if (target instanceof Element && target.parentNode) lastFocused = rangeBefore(target, lastFocused ?? undefined);
};

const isShown = (panel: HTMLElement | null) =>
  !!panel && (panel.checkVisibility?.({ visibilityProperty: true }) ?? true);

/**
 * Tab with nothing focused, as after the row it was on is removed: no key reaches `keepTabInside` then, and the browser's
 * own step from the panel's last control is out to the page under it.
 */
const keepLostTabInside = (event: globalThis.KeyboardEvent) => {
  if (event.key !== "Tab" || event.isComposing || event.defaultPrevented) return;
  if (!isNothingFocused()) return;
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
    const isOfPage = from && from !== document.body && !from.closest(OVERLAY);
    surface.current = open ? { panelRef, from, place: isOfPage ? placeOf(from) : undefined, under } : null;
  }
  useEffect(() => {
    const own = surface.current;
    if (!open || !own) return;
    watchPresses();
    addSurface(own);
    openerOf(own);
    const cancel = panelRef.current?.contains(document.activeElement) ? null : focusOnceShown(() => panelRef.current);
    return () => {
      cancel?.();
      dropSurface(own);
      const from = openerOf(own);
      const layer = panelRef.current?.closest(OVERLAY) ?? panelRef.current;
      const isLeftBehind = isNothingFocused() || !!layer?.contains(document.activeElement);
      if (!isLeftBehind) return;
      const back = from instanceof HTMLElement && document.contains(from) ? from : own.under?.panelRef.current;
      if (back) back.focus({ preventScroll: true });
      else if (own.place && isPressedHere()) focusAt(own.place);
    };
  }, [open]);
};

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
