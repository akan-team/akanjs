import { AsyncLocalStorage } from "node:async_hooks";
import { CallEnd } from "./callEnd";

// Pinned to `process`, as the end of a call is: the app bundle and the framework runtime may each load this module.
const slot = process as { __akanOutlivingAls?: AsyncLocalStorage<boolean> };
slot.__akanOutlivingAls ??= new AsyncLocalStorage<boolean>();
const als = slot.__akanOutlivingAls;

/**
 * Work that is owed whatever becomes of its caller, such as the bill of a turn. It joins the caller's transaction while
 * that is open, as on SQLite one of them would wait for the other, and goes on by itself once that is over or undone.
 */
export class OutlivingWork {
  static run<T>(fn: () => T): T {
    return CallEnd.past(() => als.run(true, fn));
  }

  /** `fn` is one transaction: undone on its way, the rest of it is not stored by itself. */
  static whole<T>(fn: () => T): T {
    return als.getStore() ? als.run(false, fn) : fn();
  }

  static get isRunning(): boolean {
    return als.getStore() === true;
  }
}
