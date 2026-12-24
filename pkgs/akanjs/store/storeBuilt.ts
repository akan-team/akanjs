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
  readonly #overridden = new Map<string, Set<object>>();

  //? A page's piece and the whole runtime can both register a lib's store in one tab: coming again after the app store
  //? that extends it, it must not take back what that one overrode.
  #isOverridden(key: string, brought: object) {
    return this.#overridden.get(key)?.has(brought) ?? false;
  }

  #override(key: string, held: object | undefined, next: object) {
    if (!held || held === next) return;
    this.#overridden.set(key, (this.#overridden.get(key) ?? new Set()).add(held));
  }

  /** False when `key` already runs this very method, or did until a later root overrode it. */
  takeAction(key: string, method: StoreAction) {
    const held = this.#actions.get(key);
    if (held === method || this.#isOverridden(key, method)) return false;
    this.#override(key, held, method);
    this.#actions.set(key, method);
    return true;
  }

  runs(key: string, method: StoreAction | undefined) {
    return this.#actions.get(key) === method;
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
        const key = `${refName} ${suffix}`;
        const built = this.#slices.get(key);
        const held = built && this.#isOverridden(key, serialized) ? (built.serialized as Slice) : serialized;
        if (built?.serialized === held && !built.rootKeys.some((rootKey) => rebuilt.has(rootKey))) continue;
        yield [refName, suffix, held];
      }
    }
  }

  markSlice(refName: string, suffix: string, serialized: object, rootKeys: string[]) {
    const key = `${refName} ${suffix}`;
    this.#override(key, this.#slices.get(key)?.serialized, serialized);
    this.#slices.set(key, { serialized, rootKeys });
  }
}
