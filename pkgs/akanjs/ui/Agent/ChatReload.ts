import { isFailedScript, namedChunkOf, statusOf } from "../../client/goneChunk";
import { isNativeShell } from "../../client/nativeShell";
import { asksReload } from "../../client/pageNotices";
import { pageStorage } from "../../common/pageStorage";

/** A new document for a chat whose code this one can no longer load; the chat that was asked for opens there. */
export class ChatReload {
  static readonly #key = "akan.agent.reopen";
  /** This document is such a one, so only a person's own press may ask for the next. */
  static isResult = false;

  /** Whether the document before this one was left to open the chat; told once. */
  static take(): boolean {
    const storage = pageStorage("sessionStorage");
    if (!storage?.getItem(ChatReload.#key)) return false;
    storage.removeItem(ChatReload.#key);
    ChatReload.isResult = true;
    return true;
  }

  /** `false` where a new document would not help, or could not tell that it is one; what was typed is asked about. */
  static async start(error: unknown): Promise<boolean> {
    //? A shell's scripts lie beside its page, so none it cannot load comes back with a reload (`AppRestart`).
    if (isNativeShell() || !isFailedScript(error) || !(await ChatReload.#helps(error.message))) return false;
    return asksReload(() => void ChatReload.#reload(true)) || ChatReload.#reload();
  }

  static #reload(isWished = false): boolean {
    try {
      pageStorage("sessionStorage")?.setItem(ChatReload.#key, "1");
    } catch {}
    const isKept = !!pageStorage("sessionStorage")?.getItem(ChatReload.#key);
    if (isKept || isWished) window.location.reload();
    return isKept;
  }

  //? The page's own listener reports it, and loads a document for a script a deploy took.
  static tell(error: unknown) {
    void Promise.reject(error);
  }

  //? Chromium fetches a module that failed again, so only one that is gone needs a new document there. WebKit keeps the
  //? failure as long as the document lives, as the HTML standard has it.
  static async #helps(message: string): Promise<boolean> {
    const status = await statusOf(namedChunkOf(message) ?? window.location.href);
    if (message.startsWith("Failed to fetch ")) return status === 404;
    return status !== null && status < 500;
  }
}
