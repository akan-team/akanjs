import { msg } from "akanjs/client";
import { hasErrKey, isUnreachable } from "akanjs/common";
import { tellUnansweredScript, watchChunkFetches } from "../client/goneChunk";
import { serveLateFiles } from "../client/lateFiles";
import { shellPlatform } from "../client/nativeShell";
import { type PageErrorReport, pageErrorReporter } from "../client/pageErrorReporter";
import { AppRestart } from "./AppRestart";
import { CsrGoneScript } from "./CsrGoneScript";
import { CsrPendingNavigation } from "./csrPendingNavigation";

declare global {
  /** Set by the dev server's client: what a page still on screen last broke with, `null` once it is drawn again. */
  var __AKAN_DEV_RENDER_ERROR__: ((error: unknown) => void) | undefined;
}

/**
 * The errors of a page booted as CSR: a web page sends them to its server, and loads again for a script a deploy took.
 * An app asks to be restarted for one its package's upgrade took.
 */
export class CsrPageErrors {
  /** The route the router draws. */
  static routeId: string | null = null;
  static #report: PageErrorReport | null = null;

  static listen() {
    watchChunkFetches();
    serveLateFiles();
    CsrPageErrors.#report = CsrPageErrors.#shellReport() ?? pageErrorReporter(() => CsrPageErrors.routeId);
    window.addEventListener("error", ({ error }) => CsrPageErrors.#loadAgain(error));
    window.addEventListener("unhandledrejection", (event) => {
      CsrPageErrors.#loadAgain(event.reason);
      void tellUnansweredScript(event, CsrPageErrors.#tellUnanswered);
    });
  }

  /** The root's `onCaughtError`, which React's own log goes with. */
  static readonly caught = (error: unknown) => {
    console.error(error);
    CsrPageErrors.#report?.(error, "caught");
    CsrPageErrors.#loadAgain(error);
  };

  /** A page or layout that failed, which React never hears of; an `Err` is an answer its notice words. */
  static shown(error: unknown) {
    if (!hasErrKey(error, [])) CsrPageErrors.#report?.(error, "caught");
  }

  /** A page that broke as it was drawn again and stays on screen, where only the dev server's box can say so. */
  static kept(error: unknown) {
    if (isUnreachable(error)) return;
    CsrPageErrors.shown(error);
    if (process.env.NODE_ENV !== "production") globalThis.__AKAN_DEV_RENDER_ERROR__?.(error);
  }

  static renewed() {
    if (process.env.NODE_ENV !== "production") globalThis.__AKAN_DEV_RENDER_ERROR__?.(null);
  }

  static readonly #tellUnanswered = () => {
    msg.error("base.error.serverUnreachable", { key: "akan-page-unanswered" });
  };

  //? What nothing caught, `NativeErrorReport` hears of itself: both send to the server the shell shipped with.
  static #shellReport(): PageErrorReport | null {
    const shell = shellPlatform();
    if (!shell) return null;
    return (error, kind) =>
      void import("../client/nativeErrorReport").then(
        ({ NativeErrorReport }) => NativeErrorReport.report(error, kind, shell),
        () => null,
      );
  }

  //? A page on its way in is not in the address yet, and what loads again is the address.
  static #loadAgain(error: unknown) {
    void CsrGoneScript.reload(error, () => !CsrPendingNavigation.target());
    void AppRestart.offer(error);
  }
}
