import { isNativeApp } from "akanjs/client";

export class PageLeave {
  static readonly #writes = new Set<() => void>();
  static #heardOn: object | null = null;

  /** No timer or request is waited for once a page is left, so `write` has to be done with neither. */
  static readonly on = (write: () => void): (() => void) => {
    if (typeof window === "undefined") return () => undefined;
    PageLeave.#hear();
    PageLeave.#writes.add(write);
    return () => {
      PageLeave.#writes.delete(write);
    };
  };

  static readonly #writeAll = () => {
    for (const write of [...PageLeave.#writes]) write();
  };

  static #hear() {
    if (PageLeave.#heardOn === window) return;
    PageLeave.#heardOn = window;
    //? `pagehide` is the one a bfcache navigation and an iOS tab teardown both fire; `beforeunload` is not.
    window.addEventListener("pagehide", PageLeave.#writeAll);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") PageLeave.#writeAll();
    });
    //? iOS can suspend a webview without ever firing a page event, so the native lifecycle is the only warning.
    if (isNativeApp())
      void import("akanjs/client/native/app-state").then(({ appState }) =>
        appState.listen("change", ({ state }) => {
          if (state === "background") PageLeave.#writeAll();
        }),
      );
  }
}
