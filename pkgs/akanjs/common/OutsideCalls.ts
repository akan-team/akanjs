type OutsideCallObserver = <T>(service: string, call: () => Promise<T>) => Promise<T>;

// Pinned to `process`, as the reader of TraceContext is: the app bundle and the framework may each load this module.
const slot: { __akanOutsideCallObserver?: OutsideCallObserver } =
  typeof process === "undefined" ? {} : (process as { __akanOutsideCallObserver?: OutsideCallObserver });

/** Lets code that also runs in a browser name an outside call, which the server's `outsideCall` then measures. */
export class OutsideCalls {
  static observe(observer: OutsideCallObserver) {
    slot.__akanOutsideCallObserver = observer;
  }

  static async observed<T>(service: string | undefined, call: () => Promise<T>): Promise<T> {
    const observer = service ? slot.__akanOutsideCallObserver : undefined;
    return service && observer ? await observer(service, call) : await call();
  }
}
