import { ACTION_META, ACTION_OWNER_META, STATE_INIT_META } from "akanjs/base";
import { isPostSetHook } from "./postSetHook";
import type { RootStoreCls } from "./rootStore";
import type { StoreCls } from "./store";

type MergedStore = StoreCls | RootStoreCls;
interface Declared {
  refName: string;
  value: unknown;
}

//* Stores merge into one set of names, so of two that declare one the store merged last takes it, a private helper's too.
export class StoreNameClash {
  static readonly #warned = new Set<string>();

  static warn(stores: readonly MergedStore[]) {
    const actions = new Map<string, Declared>();
    const states = new Map<string, Declared>();
    for (const store of stores) {
      for (const [name, value] of Object.entries(store[ACTION_META]))
        if (!isPostSetHook(name))
          StoreNameClash.#declare("an action", actions, name, {
            refName: store[ACTION_OWNER_META]?.[name]?.refName ?? store.refName,
            value,
          });
      for (const [name, value] of Object.entries(store[STATE_INIT_META] ?? {}))
        StoreNameClash.#declare("a state", states, name, { refName: store.refName, value });
    }
  }

  //? The same function under two stores is one declaration: a store carries what it extends.
  static #declare(kind: "an action" | "a state", seen: Map<string, Declared>, name: string, declared: Declared) {
    const earlier = seen.get(name);
    seen.set(name, declared);
    if (!earlier || earlier.refName === declared.refName || earlier.value === declared.value) return;
    const message = `${name} is ${kind} of both ${earlier.refName}Store and ${declared.refName}Store, and only ${declared.refName}Store's is used. Stores share one set of names: rename one of the two.`;
    if (StoreNameClash.#warned.has(message)) return;
    StoreNameClash.#warned.add(message);
    console.warn(message);
  }
}
