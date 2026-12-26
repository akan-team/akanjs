interface ChimeStorage {
  getItem(key: string): Promise<string | null | undefined>;
  setItem(key: string, value: string): Promise<unknown>;
}

export class ChimeGap {
  static readonly ms = 1500;
  readonly #storage: ChimeStorage;
  readonly #rungAtKey: string;
  readonly #now: () => number;

  constructor(storage: ChimeStorage, rungAtKey: string, now: () => number = Date.now) {
    this.#storage = storage;
    this.#rungAtKey = rungAtKey;
    this.#now = now;
  }

  async claim() {
    const now = this.#now();
    const rungAt = Number((await this.#storage.getItem(this.#rungAtKey)) ?? 0);
    if (now >= rungAt && now - rungAt < ChimeGap.ms) return false;
    await this.#storage.setItem(this.#rungAtKey, String(now));
    return true;
  }

  async ringOnce(play: () => void) {
    const claimed = async () => {
      if (await this.claim()) play();
    };
    if ("locks" in navigator) await navigator.locks.request(this.#rungAtKey, claimed);
    else await claimed();
  }
}
