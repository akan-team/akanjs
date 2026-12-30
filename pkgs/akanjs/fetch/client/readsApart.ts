//? Spelled out in `EarlyReadsSlot.forget` too: this file is loaded late, and every page holds that one.
const listKey = "akan:reads-apart";

//? Kept for the next start, whose first read of an answer cached under its own address would else come twice.
export class ReadsApart {
  static readonly #limit = 200;
  readonly #addresses = new Set(ReadsApart.#kept());

  //? On `globalThis`, where a sign-out drops it: an answer that comes after that is noted in the list that was dropped.
  static current(): ReadsApart {
    const scope = globalThis as { [listKey]?: ReadsApart };
    scope[listKey] ??= new ReadsApart();
    return scope[listKey];
  }

  has(url: string): boolean {
    return this.#addresses.has(ReadsApart.#addressOf(url));
  }

  add(url: string) {
    if (this.has(url)) return;
    this.#addresses.add(ReadsApart.#addressOf(url));
    const [oldest = ""] = this.#addresses;
    if (this.#addresses.size > ReadsApart.#limit) this.#addresses.delete(oldest);
    if (ReadsApart.current() !== this) return;
    try {
      globalThis.localStorage.setItem(listKey, JSON.stringify([...this.#addresses]));
    } catch {
      //? A WebView with storage off, or a full one: the next start hears it again.
    }
  }

  static #kept(): string[] {
    try {
      const kept: unknown = JSON.parse(globalThis.localStorage.getItem(listKey) ?? "[]");
      return Array.isArray(kept) ? kept.filter((address) => typeof address === "string") : [];
    } catch {
      return [];
    }
  }

  static #addressOf(url: string): string {
    return url.split("?", 1)[0] ?? "";
  }
}
