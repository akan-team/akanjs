import { isThenable } from "akanjs/common";

/** The reads a screen hands to its components unawaited, looked up in what it returned, which is never drawn for it. */
export class HandedReads {
  readonly #promises: PromiseLike<unknown>[] = [];
  readonly #seen = new WeakSet<object>();

  constructor(returned: unknown) {
    this.#collect(returned);
  }

  /** The first failure among them, once the calls they were made of are over: one the page caught is none. */
  async failure(): Promise<{ error: unknown } | null> {
    const over = new Promise<null>((resolve) => setTimeout(resolve, 0, null));
    const failures = await Promise.all(
      this.#promises.map((promise) => {
        const failed = Promise.resolve(promise).then(
          () => null,
          (error: unknown) => ({ error }),
        );
        return Promise.race([failed, over]);
      }),
    );
    return failures.find((failure) => failure !== null) ?? null;
  }

  #collect(value: unknown) {
    if (typeof value !== "object" || value === null || this.#seen.has(value)) return;
    this.#seen.add(value);
    if (isThenable(value)) {
      this.#promises.push(value);
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) this.#collect(item);
      return;
    }
    const prototype = Object.getPrototypeOf(value) as unknown;
    if (prototype !== Object.prototype && prototype !== null) return;
    const { $$typeof: isElement, props } = value as { $$typeof?: unknown; props?: unknown };
    if (isElement) {
      this.#collect(props);
      return;
    }
    //? Not by reading each key: React in development answers `props.key` with a warning.
    for (const descriptor of Object.values(Object.getOwnPropertyDescriptors(value))) this.#collect(descriptor.value);
  }
}
