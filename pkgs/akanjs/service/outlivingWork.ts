import { AsyncLocalStorage } from "node:async_hooks";
import { CallEnd } from "./callEnd";

// Pinned to `process`, as the end of a call is: the app bundle and the framework runtime may each load this module.
const slot = process as { __akanOutlivingAls?: AsyncLocalStorage<OutlivingRun | null> };
slot.__akanOutlivingAls ??= new AsyncLocalStorage<OutlivingRun | null>();
const als = slot.__akanOutlivingAls;

interface OutlivingRun {
  isWhole: boolean;
  hasJoined?: boolean;
}

/**
 * Work that is owed whatever becomes of its caller, such as the bill of a turn. It joins the caller's transaction while
 * that is open, as on SQLite one of them would wait for the other, and goes on by itself once that is over or undone.
 */
export class OutlivingWork {
  /** With `isWhole` what began in a transaction that is then undone is undone with it, and none of it stored alone. */
  static run<T>(fn: () => T, { isWhole = false } = {}): T {
    return CallEnd.past(() => als.run({ isWhole }, fn));
  }

  /** `fn` is one transaction: undone on its way, the rest of it is not stored by itself. */
  static whole<T>(fn: () => T): T {
    return als.getStore() ? als.run(null, fn) : fn();
  }

  static join() {
    const run = als.getStore();
    if (run) run.hasJoined = true;
  }

  static goesOnPast({ isUndone }: { isUndone: boolean }): boolean {
    const run = als.getStore();
    return !!run && !(isUndone && run.isWhole && run.hasJoined);
  }
}
