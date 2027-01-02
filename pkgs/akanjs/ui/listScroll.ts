"use client";
import type { RefObject } from "react";
import { sharedContext } from "../client/sharedContext";

export interface ListScroll {
  /** Whether the person has scrolled up in a list that loads its earlier rows above, and reads there. */
  readsBack: boolean;
  /** Whether new rows come in at the end of the scroll rather than at its start. */
  reverse: boolean;
  /** Whether further rows are on their way, or still being put in their place. */
  isFetching: RefObject<boolean>;
  /** The element the list was scrolled in last, which holds the rows where they have no box of their own. */
  around: RefObject<Element | null>;
}

/** How a list is scrolled, for the rows inside it; `null` where no scrolling loads any. */
export const listScrollContext = /* @__PURE__ */ sharedContext<ListScroll | null>("listScroll", null);

const scrollableOverflows = new Set(["auto", "scroll", "overlay"]);

// Overflow alone is not enough: an `auto` box that fits its content scrolls nothing.
export const isScroller = (el: Element) =>
  el.scrollHeight > el.clientHeight && scrollableOverflows.has(getComputedStyle(el).overflowY);

// Resolved per call, not once: which box scrolls is a layout outcome the caller cannot name.
export const scrollerOf = (inside: Element | null) => {
  if (typeof document === "undefined") return null;
  let el = inside?.parentElement ?? null;
  while (el && el !== document.body && el !== document.documentElement) {
    if (isScroller(el)) return el;
    el = el.parentElement;
  }
  return document.scrollingElement;
};

/** How many elements there are beside the sentinel, by whichever component. */
export const sizeAround = (sentinel: Element | null) => {
  const size = sentinel?.parentElement?.getElementsByTagName("*").length ?? 0;
  return size - (sentinel?.getElementsByTagName("*").length ?? 0);
};

/** How many of those have a box, which a row hidden by its class has not. Nothing is laid out to tell. */
export const drawnAround = (sentinel: Element | null) =>
  [...(sentinel?.parentElement?.getElementsByTagName("*") ?? [])].filter(
    (el) => (el.checkVisibility?.() ?? true) && !sentinel?.contains(el),
  ).length;

/** Where the rows that `scroller` shows begin on screen. */
export const topOf = (scroller: Element) =>
  scroller === document.scrollingElement ? 0 : scroller.getBoundingClientRect().top;

/** Whether `scroller` stands at its end, the padding below its last row left out, or bounces past it. */
export const isAtEnd = (scroller: Element) => {
  const padding = Number.parseFloat(getComputedStyle(scroller).paddingBottom) || 0;
  return scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= padding + 1;
};
