/** The way one list was read: an index of its sort or one that narrows its filter, and the look that settled it. */
export interface ListWay {
  isWalk: boolean;
  /** Tells its index from the others by the conditions it answers: a partial one leads to some values alone. */
  held: number | bigint;
  /** What the look found: the way ends within `reach` rows, fills the page there, or is one of few rows. */
  by: "ends" | "fills" | "small";
  reach: number;
}

export interface ListKeys {
  /** The list with the values it asks for. */
  list: number | bigint;
  /** Every list that differs in its values alone. */
  shape: number | bigint;
}

interface KeptWay {
  way: ListWay;
  reads: number;
  /** Whether a read takes it: two lists of one shape have to agree before a third is read their way. */
  isSure: boolean;
}

/**
 * The way each list was read last. The next read of it asks again only what settled that one, so a way is never kept
 * past the rows it was the shorter for; one that became the shorter since is found by the whole race of every n-th read.
 */
export class ListWays {
  static readonly #lists = 2_000;
  static readonly #readsPerRace = 32;
  readonly #kept = new Map<number | bigint, KeptWay>();

  static keysOf(shape: readonly unknown[], values: readonly unknown[]): ListKeys {
    const hashOf = (parts: readonly unknown[]) =>
      Bun.hash(parts.map((part) => `${typeof part} ${String(part)}`).join("\0"));
    return { list: hashOf([...shape, ...values]), shape: hashOf(shape) };
  }

  of(keys: ListKeys): ListWay | null {
    const key = this.#kept.has(keys.list) ? keys.list : keys.shape;
    const kept = this.#kept.get(key);
    if (!kept?.isSure) return null;
    kept.reads += 1;
    if (kept.reads >= ListWays.#readsPerRace) {
      this.forget(keys);
      return null;
    }
    this.#put(key, kept);
    return kept.way;
  }

  keep({ list, shape }: ListKeys, way: ListWay, isOfShape: boolean) {
    const { way: before } = this.#kept.get(shape) ?? {};
    const isAgreed = before?.isWalk === way.isWalk && before.held === way.held && before.by === way.by;
    if (isOfShape) this.#put(shape, { way, reads: 0, isSure: isAgreed });
    this.#put(list, { way, reads: 0, isSure: true });
  }

  forget({ list, shape }: ListKeys) {
    this.#kept.delete(list);
    this.#kept.delete(shape);
  }

  //? Of lists that each ask for a value of their own, as a sign-in does, most are never read again: they push out one
  //? another, and none that is read time and again.
  #put(key: number | bigint, kept: KeptWay) {
    this.#kept.delete(key);
    this.#kept.set(key, kept);
    if (this.#kept.size > ListWays.#lists) this.#kept.delete(this.#kept.keys().next().value as number | bigint);
  }
}
