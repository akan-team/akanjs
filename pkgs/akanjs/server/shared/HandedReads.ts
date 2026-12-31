import { isThenable } from "akanjs/common";

/** The promises a screen hands to its components unawaited, looked up in what it returned, which is never drawn for it. */
export class HandedReads {
  readonly #promises: PromiseLike<unknown>[] = [];
  readonly #seen = new WeakSet<object>();

  constructor(returned: unknown) {
    const waiting = [returned];
    while (waiting.length) {
      try {
        for (const inner of this.#partsOf(waiting.pop())) waiting.push(inner);
      } catch {
        //? A prop that throws as it is read, such as a proxy's, holds no read to find.
      }
    }
  }

  /** Whether one of `failures` is among them, once the calls they were made of are over: one the page caught is not. */
  async findFailure(failures: Set<unknown>): Promise<{ error: unknown } | null> {
    const over = new Promise<null>((resolve) => setTimeout(resolve, 0, null));
    const failed = await Promise.all(
      this.#promises.map((promise) => {
        const failure = Promise.resolve(promise).then(
          () => null,
          (error: unknown) => (failures.has(error) ? { error } : null),
        );
        return Promise.race([failure, over]);
      }),
    );
    return failed.find((failure) => failure !== null) ?? null;
  }

  #partsOf(value: unknown): unknown[] {
    if (typeof value !== "object" || value === null || this.#seen.has(value)) return [];
    this.#seen.add(value);
    if (isThenable(value)) {
      this.#promises.push(value);
      return [];
    }
    if (Array.isArray(value)) return value;
    const prototype = Object.getPrototypeOf(value) as unknown;
    if (prototype !== Object.prototype && prototype !== null) return [];
    const { $$typeof: isElement, props } = value as { $$typeof?: unknown; props?: { error?: unknown } };
    //? With an `error` of its own, as every `Load.*` takes one, the page says what is drawn where the read beside it fails.
    if (isElement)
      return props?.error === undefined ? [props] : HandedReads.#valuesOf(props).filter((prop) => !isThenable(prop));
    return HandedReads.#valuesOf(value);
  }

  //? Not by reading each key: React in development answers `props.key` with a warning.
  static #valuesOf(value: object): unknown[] {
    return Object.values(Object.getOwnPropertyDescriptors(value)).map((descriptor) => descriptor.value as unknown);
  }
}
