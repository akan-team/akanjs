import type { PromiseOrObject } from "akanjs/base";

export type WsCleanup = () => PromiseOrObject<void>;
export type WsCleanupEvent = "disconnect" | "unsubscribe";

/** What handlers registered to run when their socket leaves a room or closes. */
export class WsCleanups {
  //? A handler that names no key adds one per call, so a socket gets here only by that many calls of such a handler.
  static readonly max = 10_000;
  readonly disconnect = new Set<WsCleanup>();
  readonly unsubscribe = new Set<WsCleanup>();
  readonly #keyed = new Map<string, { event: WsCleanupEvent; handler: WsCleanup }>();

  get size() {
    return this.disconnect.size + this.unsubscribe.size;
  }

  add(event: WsCleanupEvent, handler: WsCleanup, key?: string) {
    if (key !== undefined) {
      const before = this.#keyed.get(key);
      this.#keyed.set(key, { event, handler });
      if (before && !this.#isKeyed(before.event, before.handler)) this[before.event].delete(before.handler);
    }
    this[event].add(handler);
  }

  delete(event: WsCleanupEvent, handler: WsCleanup) {
    if (!this[event].delete(handler)) return;
    for (const [key, kept] of this.#keyed)
      if (kept.event === event && kept.handler === handler) this.#keyed.delete(key);
  }

  /** Takes over what `later` holds, whose keys replace the same ones here. */
  adopt(later: WsCleanups) {
    for (const [key, { event, handler }] of later.#keyed) this.add(event, handler, key);
    for (const event of ["disconnect", "unsubscribe"] as const)
      for (const handler of later[event]) this[event].add(handler);
    return this;
  }

  #isKeyed(event: WsCleanupEvent, handler: WsCleanup) {
    for (const kept of this.#keyed.values()) if (kept.event === event && kept.handler === handler) return true;
    return false;
  }
}
