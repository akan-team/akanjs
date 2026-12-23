import { getHomeServerOrigin } from "akanjs/base";
import { AnsweredFailure } from "../common/answeredFailure";
import type { BrowserErrorKind, BrowserErrorShell } from "../signal/browserError";
import { desktopPlatform, nativePlatform } from "./nativeHost";
import type { RscClientErrorSender } from "./rscClientErrorSender";

export class NativeErrorReport {
  static readonly path = "/_akan/client-report";
  //? The server takes an id for 30 to 60 minutes after signing it, and a shell's page outlives that, so it asks again.
  static readonly answerLifetimeMs = 30 * 60_000;
  //? A shell's first error is often the network going away, so an ask that never reached the server is retried sooner.
  static readonly retryMs = 60_000;
  static #answer: Promise<RscClientErrorSender | null> | null = null;
  static #askAgainAt = 0;

  static listen() {
    const shell = nativePlatform() ?? desktopPlatform();
    if (!shell || typeof window === "undefined") return;
    window.addEventListener("error", (event) => {
      if (event.error) NativeErrorReport.report(event.error, "error", shell);
    });
    window.addEventListener("unhandledrejection", (event) => {
      if (!AnsweredFailure.is(event.reason)) NativeErrorReport.report(event.reason, "rejection", shell);
    });
  }

  static report(error: unknown, kind: BrowserErrorKind, shell: BrowserErrorShell) {
    void NativeErrorReport.#sender(shell).then((sender) => sender?.send(error, kind, null));
  }

  static reset() {
    NativeErrorReport.#answer = null;
    NativeErrorReport.#askAgainAt = 0;
  }

  static #sender(shell: BrowserErrorShell): Promise<RscClientErrorSender | null> {
    const now = Date.now();
    if (!NativeErrorReport.#answer || now >= NativeErrorReport.#askAgainAt) {
      NativeErrorReport.#askAgainAt = now + NativeErrorReport.answerLifetimeMs;
      NativeErrorReport.#answer = NativeErrorReport.#ask(shell).catch(() => {
        NativeErrorReport.#askAgainAt = now + NativeErrorReport.retryMs;
        return null;
      });
    }
    return NativeErrorReport.#answer;
  }

  static async #ask(shell: BrowserErrorShell): Promise<RscClientErrorSender | null> {
    //? Security: a shell's crash reports go to the server it shipped with, never one the app switched to.
    const url = `${getHomeServerOrigin()}${NativeErrorReport.path}`;
    const res = await fetch(url, { credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer" });
    const requestId = res.status === 200 ? (await res.text()).trim() : "";
    if (!requestId) return null;
    const { RscClientErrorSender } = await import("./rscClientErrorSender");
    return new RscClientErrorSender(requestId, { url, shell });
  }
}
