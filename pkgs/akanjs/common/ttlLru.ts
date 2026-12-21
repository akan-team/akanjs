interface TtlLruEntry<V> {
  value: V;
  expireAt: number;
}

export class TtlLru<V> {
  readonly #entries = new Map<string, TtlLruEntry<V>>();
  readonly #maxNum: number;

  constructor(maxNum: number) {
    this.#maxNum = Math.max(1, maxNum);
  }

  get size() {
    return this.#entries.size;
  }

  get(key: string, now = Date.now()): V | undefined {
    const entry = this.#entries.get(key);
    if (!entry) return undefined;
    this.#entries.delete(key);
    if (entry.expireAt <= now) return undefined;
    this.#entries.set(key, entry);
    return entry.value;
  }

  set(key: string, value: V, expireAt: number) {
    this.#entries.delete(key);
    this.#entries.set(key, { value, expireAt });
    for (const oldest of this.#entries.keys()) {
      if (this.#entries.size <= this.#maxNum) break;
      this.#entries.delete(oldest);
    }
  }

  forget(key: string) {
    return this.#entries.delete(key);
  }

  forgetWhere(match: (value: V, key: string) => boolean) {
    for (const [key, entry] of this.#entries) if (match(entry.value, key)) this.#entries.delete(key);
  }

  clear() {
    this.#entries.clear();
  }
}
