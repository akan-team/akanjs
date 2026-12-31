import { AsyncLocalStorage } from "node:async_hooks";

type EndOf = () => AbortSignal | undefined;

// Pinned to `process`, as the trace ALS is: the app bundle and the framework runtime may each load this module.
const slot = process as { __akanCallEndAls?: AsyncLocalStorage<EndOf> };
slot.__akanCallEndAls ??= new AsyncLocalStorage<EndOf>();
const als = slot.__akanCallEndAls;

/** When nobody waits for a call's answer any more. Its work goes on past that; what only waits asks here. */
export class CallEnd {
  static within<T>(endOf: EndOf, fn: () => T): T {
    const outer = als.getStore();
    if (!outer) return als.run(endOf, fn);
    const either = () => AbortSignal.any([outer(), endOf()].filter((signal) => signal !== undefined));
    return als.run(either, fn);
  }

  /** Of work that is still wanted once the call has ended. */
  static past<T>(fn: () => T): T {
    return als.getStore() ? als.run(() => undefined, fn) : fn();
  }

  static signal(): AbortSignal | undefined {
    return als.getStore()?.();
  }
}
