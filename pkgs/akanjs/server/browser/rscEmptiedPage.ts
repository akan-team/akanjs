import { claimChunkReload } from "../../client/goneChunk";
import { RedirectCircle } from "../../client/redirectCircle";
import { TranslatorState } from "../../client/translatorState";
import { normalizeHref } from "./rscClientCache";
import { chunkServedAgain, claimEmptiedPageReload } from "./rscClientChunks";
import { RscDocumentLoad } from "./rscDocumentLoad";
import { redirectCircleAt } from "./rscMoveErrors";

const defaultTexts = { pageLoadFailed: "This page could not be loaded.", retry: "Try again" };

/** React takes the whole page away on an error no boundary caught, and draws nothing in that document again. */
export class RscEmptiedPage {
  //? React takes `<html lang>` away with the page, and a page whose first draw failed has set no active locale.
  static readonly #documentLang = document.documentElement.lang;

  static readonly onEmptied = (error: unknown): void => {
    //? What somebody typed went with the page, and so did the toast that would ask about it.
    globalThis.__AKAN_ASK_RELOAD__ = undefined;
    setTimeout(RscEmptiedPage.#showNotice, 0);
    //? A failed fetch that can pass is left alone on a page that still shows something; an emptied one loads itself
    //? again once the server is back.
    void chunkServedAgain(error).then((chunk) => {
      if (!chunk || RscDocumentLoad.isUnderWay || !claimEmptiedPageReload(chunk)) return;
      RscDocumentLoad.start(normalizeHref(window.location.href), true, error);
    });
  };

  /**
   * Counts a redirect to `target` and ends a round of pages that each redirect to the next. The browser, handed the page
   * as a document, ends the round of a server that redirects before it draws; one inside a stream would start over there.
   */
  static endsCircle(target: string, replace: boolean): boolean {
    RedirectCircle.sentOn();
    if (!RedirectCircle.ends()) return false;
    if (claimChunkReload(`circle ${target}`)) RscDocumentLoad.start(target, replace, redirectCircleAt(target));
    else RscEmptiedPage.#showNotice();
    return true;
  }

  //? `RenderFailure` without React, and with styles of its own: the page's stylesheets may have gone with it.
  static readonly #showNotice = () => {
    const notice = document.createElement("div");
    notice.setAttribute("role", "alert");
    notice.style.cssText =
      "min-height:60vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;padding:24px;text-align:center;font:14px system-ui,sans-serif";
    const message = document.createElement("p");
    message.textContent = RscEmptiedPage.#textOf("pageLoadFailed");
    const retry = document.createElement("button");
    retry.type = "button";
    retry.textContent = RscEmptiedPage.#textOf("retry");
    retry.style.cssText = "padding:8px 16px;font:inherit";
    retry.addEventListener("click", () => window.location.reload());
    notice.append(message, retry);
    document.body.replaceChildren(notice);
    //? Back and Forward move only the address of a document whose page is gone.
    window.addEventListener("popstate", () => window.location.reload());
  };

  static #textOf(key: keyof typeof defaultTexts): string {
    const { activeLocale, langDictionaryMap } = TranslatorState.get();
    const text = langDictionaryMap.get(activeLocale ?? RscEmptiedPage.#documentLang)?.base?.[key];
    return (text as { t?: string } | undefined)?.t ?? defaultTexts[key];
  }
}
