import { FetchClientError } from "./fetchClientError";
import type { FetchHandler, FetchHandlerFactory } from "./fetchClientTypes";

/** A client's handlers by name, each built at its first use. */
export class ClientHandlers {
  readonly #store: Record<string, FetchHandler> = {};
  readonly #factory = new Map<string, FetchHandlerFactory>();
  /** The refName whose slice generated each handler, so its cleanup never takes another module's same-named endpoint. */
  readonly #generatedBy = new Map<string, string>();
  readonly proxy: Record<string, FetchHandler>;

  /** `sync` is asked before a name with no factory is given up on. */
  constructor(
    handler: Record<string, FetchHandler>,
    private readonly sync: () => void,
  ) {
    Object.assign(this.#store, handler);
    this.proxy = new Proxy(this.#store, {
      get: (target, prop) => {
        if (typeof prop !== "string") return undefined;
        return target[prop] ?? this.get(prop);
      },
      has: (target, prop) => {
        if (typeof prop !== "string") return prop in target;
        if (prop in target) return true;
        if (!this.#factory.has(prop)) this.sync();
        return this.#factory.has(prop);
      },
    });
  }

  get(key: string): FetchHandler | undefined {
    const current = this.#store[key];
    if (current) return current;
    if (!this.#factory.has(key)) this.sync();
    const factory = this.#factory.get(key);
    if (!factory) return undefined;
    const handler = factory();
    this.#store[key] = handler;
    return handler;
  }

  require<T extends FetchHandler = FetchHandler>(key: string, owner: string): T {
    const handler = this.get(key);
    if (!handler)
      throw new FetchClientError("notRegistered", `${owner} requires fetch handler "${key}", but it is not registered`);
    return handler as T;
  }

  set(key: string, factory: FetchHandlerFactory, generatedBy?: string) {
    this.#factory.set(key, factory);
    delete this.#store[key];
    if (generatedBy) this.#generatedBy.set(key, generatedBy);
    else this.#generatedBy.delete(key);
  }

  /** Takes back those of `keys` that `refName`'s slice generated. */
  dropGenerated(refName: string, keys: string[]) {
    for (const key of keys.filter((key) => this.#generatedBy.get(key) === refName)) {
      this.#factory.delete(key);
      this.#generatedBy.delete(key);
      delete this.#store[key];
    }
  }
}
