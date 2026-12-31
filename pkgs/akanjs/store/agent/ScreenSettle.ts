import { LateCode } from "../../client/lateCode";

export interface ScreenSettleOptions {
  /** How long the DOM must hold still before the screen counts as settled. */
  quietMs?: number;
  /** How long to wait for a change that has not started yet — a navigation whose payload is still in flight. */
  appearMs?: number;
  timeoutMs?: number;
}

/** Resolves once the DOM stops mutating, always bounded; no single router or store signal says "settled". */
export class ScreenSettle {
  static wait({ quietMs = 120, appearMs = 0, timeoutMs = 3000 }: ScreenSettleOptions = {}): Promise<void> {
    const body = typeof document === "undefined" ? null : (document.body ?? document.documentElement);
    if (!body || typeof MutationObserver === "undefined") return Promise.resolve();
    return new Promise((resolve) => {
      let quiet: ReturnType<typeof setTimeout> | null = null;
      const done = () => {
        if (quiet) clearTimeout(quiet);
        clearTimeout(deadline);
        observer.disconnect();
        resolve();
      };
      const rearm = () => {
        if (quiet) clearTimeout(quiet);
        quiet = setTimeout(done, quietMs);
      };
      const observer = new MutationObserver(rearm);
      const deadline = setTimeout(done, timeoutMs);
      observer.observe(body, { attributes: true, characterData: true, childList: true, subtree: true });
      if (appearMs) quiet = setTimeout(done, appearMs);
      else rearm();
    });
  }

  /** Whether a load on a page in view is still pending, as `loaded()` reads it. */
  static isLoading(): boolean {
    const body = typeof document === "undefined" ? null : (document.body ?? document.documentElement);
    return !!body && ScreenSettle.#loading(body);
  }

  /**
   * Resolves once no load on a page in view is pending: a `Load.*` fallback marks itself, and a piece of `lazy()` counts
   * itself in. `false` when none was.
   */
  static loaded({ timeoutMs = 5000 }: { timeoutMs?: number } = {}): Promise<boolean> {
    const body = typeof document === "undefined" ? null : (document.body ?? document.documentElement);
    if (!body || typeof MutationObserver === "undefined" || !ScreenSettle.#loading(body)) return Promise.resolve(false);
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(deadline);
        observer.disconnect();
        leave();
        resolve(true);
      };
      const look = () => {
        if (!ScreenSettle.#loading(body)) done();
      };
      const observer = new MutationObserver(look);
      //? Once React is through, as one piece may leave for another that is late.
      const leave = LateCode.subscribe(() => queueMicrotask(look));
      const deadline = setTimeout(done, timeoutMs);
      observer.observe(body, { attributes: true, childList: true, subtree: true });
    });
  }

  //? A parked page keeps its pending loads mounted, hidden; a `<template>` itself never reads as visible, nor does a
  //? `display: contents` wrapper, which has no box of its own, so the first holder with one is asked.
  static #loading(body: HTMLElement) {
    if (LateCode.isAwaited) return true;
    for (const mark of body.querySelectorAll("template[data-akan-loading]")) {
      let holder = mark.parentElement;
      while (holder && holder !== body && getComputedStyle(holder).display === "contents")
        holder = holder.parentElement;
      if (!holder || holder.closest('[hidden], [aria-hidden="true"], [inert]')) continue;
      if (typeof holder.checkVisibility !== "function" || holder.checkVisibility()) return true;
    }
    return false;
  }
}
