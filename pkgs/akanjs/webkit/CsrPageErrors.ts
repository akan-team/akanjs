import { hasErrKey } from "akanjs/common";
import { watchChunkFetches } from "../client/goneChunk";
import { isNativeShell } from "../client/nativeShell";
import { type PageErrorReport, pageErrorReporter } from "../client/pageErrorReporter";
import { AppRestart } from "./AppRestart";
import { CsrGoneScript } from "./CsrGoneScript";
import { CsrPendingNavigation } from "./csrPendingNavigation";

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
    //? A shell sends its page's errors itself, to the server it shipped with (`NativeErrorReport`).
    CsrPageErrors.#report = isNativeShell() ? null : pageErrorReporter(() => CsrPageErrors.routeId);
    window.addEventListener("error", ({ error }) => CsrPageErrors.#loadAgain(error));
    window.addEventListener("unhandledrejection", ({ reason }) => CsrPageErrors.#loadAgain(reason));
  }

  /** The root's `onCaughtError`, which React's own log goes with. */
  static readonly caught = (error: unknown) => {
    console.error(error);
    CsrPageErrors.#report?.(error, "caught");
    CsrPageErrors.#loadAgain(error);
  };

  /** A page or layout that failed and shows its notice, which React never hears of; an `Err` is an answer it words. */
  static shown(error: unknown) {
    if (!hasErrKey(error, [])) CsrPageErrors.#report?.(error, "caught");
  }

  //? A page on its way in is not in the address yet, and what loads again is the address.
  static #loadAgain(error: unknown) {
    void CsrGoneScript.reload(error, () => !CsrPendingNavigation.target());
    void AppRestart.offer(error);
  }
}
