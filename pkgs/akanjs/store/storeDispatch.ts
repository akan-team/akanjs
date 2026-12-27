import { AbortSignals, hasErrKey, isRecord, Logger } from "akanjs/common";
import { markAnswered, markTold } from "../common/answeredFailure";
import { showActionErrorMessage } from "./actionErrorMessage";
import type { ActionOwner } from "./actionTag";

export type StoreAction = (...args: unknown[]) => unknown;

export class StoreDispatch {
  readonly #ctx: { readonly [key: string]: unknown };
  readonly #owners: ReadonlyMap<string, ActionOwner>;

  constructor(ctx: { readonly [key: string]: unknown }, owners: ReadonlyMap<string, ActionOwner>) {
    this.#ctx = ctx;
    this.#owners = owners;
  }

  run(actionKey: string, args: unknown[]): Promise<void> {
    const dispatched = new Promise<void>((resolve, reject) => {
      this.#call(actionKey, args).then(resolve, (error: unknown) => {
        if (this.#answer(actionKey, error, args)) {
          void dispatched.catch(() => undefined);
          markAnswered(error);
        }
        reject(error);
      });
    });
    return dispatched;
  }

  async #call(actionKey: string, args: unknown[]) {
    Logger.verbose(`${actionKey} action loading...`);
    const start = Date.now();
    await (this.#ctx[actionKey] as StoreAction)(...args);
    Logger.verbose(`=> ${actionKey} action dispatched (${Date.now() - start}ms)`);
  }

  //? True once the failure is dealt with, so a caller that drops the promise, or awaits it and catches nothing, leaves
  //? no uncaught error; an untyped error is a bug in the action, and the page's error reports hear of it only through one.
  #answer(actionKey: string, error: unknown, args: unknown[]) {
    const message = error instanceof Error ? error.message : String(error);
    if (this.#owners.get(actionKey)?.silent === true || AbortSignals.isAbortOf(error, args)) {
      Logger.verbose(`${actionKey} action failed silently: ${message}`);
      return true;
    }
    //? Nobody waits for what a page reads by itself, so nobody is told that it failed.
    if (args.some((arg) => isRecord(arg) && arg.untilAnswered === true)) markTold(error);
    else this.#showErrorMessage(actionKey, error);
    Logger.error(`${actionKey} action error return: ${message}`);
    return hasErrKey(error, []);
  }

  #showErrorMessage(actionKey: string, error: unknown) {
    const { showMessage } = this.#ctx;
    if (typeof showMessage !== "function") return;
    markTold(error);
    showActionErrorMessage(error, (content) => {
      try {
        showMessage({ type: "error", key: actionKey, content });
      } catch (messageError) {
        Logger.warn(
          `Failed to show ${actionKey} action error message: ${
            messageError instanceof Error ? messageError.message : String(messageError)
          }`,
        );
      }
    });
  }
}
