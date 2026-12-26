"use client";
import { useLayoutEffect, useRef } from "react";
import { type LensSlot, LensTrack } from "../common/lensTrack";

type Timer = ReturnType<typeof setTimeout>;

interface Press {
  item: HTMLElement;
  x: number;
  y: number;
  canDrag: boolean;
  isDragged: boolean;
}

const activeSelector = ".is-active, [aria-selected='true'], [aria-current='page']";
//? A pick the page never confirms (a navigation that failed, a row that scrolled instead) goes back to the active item.
const confirmMs = 4000;

export const useLensTrack = () => {
  const pillRef = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const pill = pillRef.current;
    const track = pill?.parentElement;
    if (!pill || !track) return;
    let target: HTMLElement | null = null;
    let press: Press | null = null;
    let pending: HTMLElement | null = null;
    let blockedClickOf: HTMLElement | null = null;
    let isScrolling = false;
    let glideAt = 0;
    let glideMs = 0;
    let landTimer: Timer | null = null;
    let confirmTimer: Timer | null = null;
    const stop = (timer: Timer | null) => {
      if (timer) clearTimeout(timer);
    };
    const itemsOf = () =>
      Array.from(track.children).filter((el): el is HTMLElement => el instanceof HTMLElement && el !== pill);
    const slotOf = (item: HTMLElement): LensSlot => ({
      left: item.offsetLeft,
      top: item.offsetTop,
      width: item.offsetWidth,
      height: item.offsetHeight,
    });
    const scrollerOf = () => {
      for (let el: HTMLElement | null = track; el; el = el.parentElement) {
        const { overflowX } = getComputedStyle(el);
        if (overflowX === "auto" || overflowX === "scroll") return el;
      }
      return null;
    };
    const activeItem = () => itemsOf().find((item) => item.matches(activeSelector)) ?? null;
    const itemAt = (clientX: number, clientY: number) => {
      const items = itemsOf();
      const box = track.getBoundingClientRect();
      const idx = LensTrack.idxAt(
        items.map(slotOf),
        clientX - box.left - track.clientLeft + track.scrollLeft,
        clientY - box.top - track.clientTop + track.scrollTop,
      );
      return items[idx] ?? null;
    };
    const place = (item: HTMLElement | null, ms: number) => {
      target = item;
      if (!item) {
        pill.removeAttribute("data-placed");
        return;
      }
      const slot = slotOf(item);
      if (ms === 0) pill.setAttribute("data-instant", "");
      pill.style.setProperty("--lens-l", `${slot.left}px`);
      pill.style.setProperty("--lens-t", `${slot.top}px`);
      pill.style.setProperty("--lens-w", `${slot.width}px`);
      pill.style.setProperty("--lens-h", `${slot.height}px`);
      pill.style.setProperty("--lens-glide-ms", `${ms}ms`);
      pill.setAttribute("data-placed", "");
      if (ms === 0) {
        void pill.offsetWidth;
        pill.removeAttribute("data-instant");
      }
      glideAt = performance.now();
      glideMs = ms;
    };
    const land = () => {
      stop(landTimer);
      landTimer = setTimeout(
        () => pill.removeAttribute("data-lens"),
        LensTrack.landInMs(glideAt, glideMs, performance.now()),
      );
    };
    const glideTo = (item: HTMLElement | null) => {
      if (item) pill.setAttribute("data-lens", "");
      place(item, LensTrack.glideMs);
      land();
    };
    const sync = () => {
      if (press) return;
      const active = activeItem();
      if (pending && active !== pending) return;
      pending = null;
      stop(confirmTimer);
      if (active !== target) glideTo(active);
    };
    const measure = () => {
      const scroller = scrollerOf();
      isScrolling = !!scroller && scroller.scrollWidth > scroller.clientWidth + 1;
      track.style.touchAction = isScrolling ? "" : "pan-y";
      if (isScrolling) track.removeAttribute("data-akan-drag");
      else track.setAttribute("data-akan-drag", "x");
      if (press || performance.now() - glideAt < glideMs) return;
      place(target ?? activeItem(), 0);
    };
    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0) return;
      const item = itemsOf().find((it) => it.contains(event.target as Node));
      if (!item) return;
      const canDrag = event.pointerType === "mouse" || !isScrolling;
      press = { item, x: event.clientX, y: event.clientY, canDrag, isDragged: false };
      pending = null;
      stop(confirmTimer);
      blockedClickOf = null;
      stop(landTimer);
      pill.setAttribute("data-lens", "");
      place(item, LensTrack.glideMs);
    };
    const onPointerMove = (event: PointerEvent) => {
      if (!press?.canDrag) return;
      if (!press.isDragged && !LensTrack.isDrag(press.x, press.y, event.clientX, event.clientY)) return;
      press.isDragged = true;
      const item = itemAt(event.clientX, event.clientY);
      if (item && item !== target) place(item, LensTrack.dragMs);
    };
    const onPointerUp = (event: PointerEvent) => {
      if (!press) return;
      const { item: pressed, isDragged } = press;
      press = null;
      const picked = isDragged ? itemAt(event.clientX, event.clientY) : pressed;
      if (picked && picked !== target) place(picked, LensTrack.glideMs);
      land();
      if (picked && picked !== pressed) {
        //? Touch captures the start item, so its click must be swallowed even when dragging back to an active item.
        blockedClickOf = pressed;
        if (picked.matches(activeSelector)) return;
        pending = picked;
        stop(confirmTimer);
        confirmTimer = setTimeout(() => {
          pending = null;
          sync();
        }, confirmMs);
        setTimeout(() => picked.click(), 0);
        return;
      }
      if (!picked || picked.matches(activeSelector)) return;
      pending = picked;
      stop(confirmTimer);
      confirmTimer = setTimeout(() => {
        pending = null;
        sync();
      }, confirmMs);
    };
    const onPointerCancel = () => {
      if (!press) return;
      press = null;
      glideTo(activeItem());
    };
    const onClickCapture = (event: MouseEvent) => {
      if (!blockedClickOf || !event.isTrusted || !blockedClickOf.contains(event.target as Node)) return;
      event.preventDefault();
      event.stopPropagation();
      blockedClickOf = null;
    };
    const resizeObserver = new ResizeObserver(measure);
    const watch = () => {
      resizeObserver.disconnect();
      resizeObserver.observe(track);
      const scroller = scrollerOf();
      if (scroller && scroller !== track) resizeObserver.observe(scroller);
      for (const item of itemsOf()) resizeObserver.observe(item);
    };
    const mutationObserver = new MutationObserver((records) => {
      if (records.some((record) => record.type === "childList")) watch();
      sync();
    });
    track.setAttribute("data-lens-track", "");
    place(activeItem(), 0);
    watch();
    mutationObserver.observe(track, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["class", "aria-selected", "aria-current"],
    });
    track.addEventListener("pointerdown", onPointerDown);
    track.addEventListener("click", onClickCapture, true);
    //? A mouse let go outside the row still ends the press; capturing the pointer on the row instead would make the
    //? row, not the item, the target of the click that follows a plain tap.
    document.addEventListener("pointermove", onPointerMove);
    document.addEventListener("pointerup", onPointerUp);
    document.addEventListener("pointercancel", onPointerCancel);
    return () => {
      stop(landTimer);
      stop(confirmTimer);
      resizeObserver.disconnect();
      mutationObserver.disconnect();
      track.removeAttribute("data-lens-track");
      track.removeAttribute("data-akan-drag");
      track.style.touchAction = "";
      track.removeEventListener("pointerdown", onPointerDown);
      track.removeEventListener("click", onClickCapture, true);
      document.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("pointerup", onPointerUp);
      document.removeEventListener("pointercancel", onPointerCancel);
    };
  }, []);
  return { pillRef };
};
