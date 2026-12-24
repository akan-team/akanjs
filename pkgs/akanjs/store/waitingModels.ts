import { ACTION_META, STATE_META } from "akanjs/base";
import { capitalize, stateSetterName } from "akanjs/common";
import { generatorsOf } from "./generatedNames";
import type { StoreCls } from "./store";
import { type MergedStore, StoreLayers } from "./storeLayers";

/** The stores of an instance that have generated nothing yet: each waits until a key of its model is first asked for. */
export class WaitingModels {
  readonly #stores = new Map<string, StoreCls>();
  readonly #suffixesOf = new Map<string, string[]>();
  readonly #known = new Map<string, Set<MergedStore>>();
  readonly #generate: (stores: StoreCls[]) => void;

  constructor(generate: (stores: StoreCls[]) => void) {
    this.#generate = generate;
  }

  get size() {
    return this.#stores.size;
  }

  has(refName: string) {
    return this.#stores.has(refName);
  }

  /** Generates every store that `key` was waiting in, and says whether there was one. */
  reach(key: PropertyKey) {
    if (typeof key !== "string" || !this.size) return false;
    const stores = generatorsOf(key, this.#suffixesOf).flatMap((refName) => this.#release(refName));
    this.#generate(stores);
    return stores.length > 0;
  }

  reachAll() {
    this.#generate([...this.#stores.keys()].flatMap((refName) => this.#release(refName)));
  }

  /**
   * Takes in a root's stores, and answers those of them that cannot wait. Of two stores that bring one name the one
   * merged last has it, so a store generates at once beside another store of its model, beside a model whose names run
   * into its own (`order` with a slice `Item`, and `orderItem`), and where an earlier store has one of its names.
   */
  admit(parts: readonly MergedStore[], heldKeys: () => string[]): ReadonlySet<MergedStore> {
    //? A slice's own name stands for all it generates.
    const slicesOf = (refName: string) =>
      (this.#suffixesOf.get(refName) ?? []).map((suffix) => `${refName}${capitalize(suffix)}`);
    const earlier = [...this.#stores.keys()].flatMap(slicesOf);
    const now = new Set<MergedStore>();
    const placeOf = new Map<string, number>();
    const settle = (refName: string) => {
      const stores = this.#release(refName);
      if (!placeOf.has(refName)) this.#generate(stores);
      else for (const store of stores) now.add(store);
    };
    for (const [idx, part] of parts.entries()) {
      const { refName } = part;
      const known = this.#known.get(refName) ?? new Set();
      if (known.has(part)) continue;
      this.#known.set(refName, known.add(part));
      if (known.size > 1) settle(refName);
      if (!StoreLayers.of(part).generated) continue;
      if (known.size > 1) now.add(part);
      else {
        placeOf.set(refName, idx);
        this.#stores.set(refName, part as StoreCls);
        this.#suffixesOf.set(refName, Object.keys(part.slice));
      }
    }
    if (!placeOf.size) return now;
    const claim = (keys: string[], place: number) => {
      for (const key of keys)
        for (const refName of generatorsOf(key, this.#suffixesOf))
          if ((placeOf.get(refName) ?? place) > place) settle(refName);
    };
    claim([...heldKeys(), ...earlier], -1);
    for (const [idx, part] of parts.entries()) {
      const { own } = StoreLayers.of(part);
      const states = Object.keys(own[STATE_META]);
      const slices = placeOf.get(part.refName) === idx ? slicesOf(part.refName) : [];
      claim([...states, ...states.map(stateSetterName), ...Object.keys(own[ACTION_META]), ...slices], idx);
    }
    return now;
  }

  #release(refName: string): StoreCls[] {
    const store = this.#stores.get(refName);
    this.#stores.delete(refName);
    this.#suffixesOf.delete(refName);
    return store ? [store] : [];
  }
}
