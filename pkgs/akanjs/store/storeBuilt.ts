type StoreAction = (...args: unknown[]) => unknown;

interface BuiltSlice {
  serialized: object;
  rootKeys: string[];
}

//* What a store instance has built from the roots added so far. A lib's root is added once for itself and again inside
//* every root merged above it, so a root that brings the same thing again finds it here and builds nothing.
export class StoreBuilt {
  readonly #actions = new Map<string, StoreAction>();
  readonly #formUses = new Set<string>();
  readonly #slices = new Map<string, BuiltSlice>();

  /** False when `key` already runs this very method; true for a new action and for one a later root overrides. */
  takeAction(key: string, method: StoreAction) {
    if (this.#actions.get(key) === method) return false;
    this.#actions.set(key, method);
    return true;
  }

  hasFormUse(key: string) {
    return this.#formUses.has(key);
  }

  markFormUse(key: string) {
    this.#formUses.add(key);
  }

  //? A slice hands on the `use` and `do` of the root's keys as they were when it was built, so it stands until one of
  //? those is made again (`rebuilt`) or another store's slice takes its name.
  *staleSlices<Slice extends object>(
    slices: { [refName: string]: { [suffix: string]: Slice } },
    rebuilt: ReadonlySet<string>,
  ): Generator<[refName: string, suffix: string, slice: Slice]> {
    for (const [refName, sliceObj] of Object.entries(slices)) {
      for (const [suffix, serialized] of Object.entries(sliceObj)) {
        const built = this.#slices.get(`${refName} ${suffix}`);
        if (built?.serialized === serialized && !built.rootKeys.some((key) => rebuilt.has(key))) continue;
        yield [refName, suffix, serialized];
      }
    }
  }

  markSlice(refName: string, suffix: string, serialized: object, rootKeys: string[]) {
    this.#slices.set(`${refName} ${suffix}`, { serialized, rootKeys });
  }
}
