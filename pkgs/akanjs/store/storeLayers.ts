import { ACTION_META, ACTION_OWNER_META, STATE_INIT_META, STATE_META } from "akanjs/base";
import { defineOnce } from "../common/defineOnce";
import type { ActionOwner } from "./actionTag";
import type { RootStoreCls } from "./rootStore";
import type { StateInitializerMap } from "./stateBuilder";
import type { StoreCls } from "./store";

export type MergedStore = StoreCls | RootStoreCls;

export interface StoreLayer {
  [STATE_META]: Record<string, unknown>;
  [STATE_INIT_META]: StateInitializerMap;
  [ACTION_META]: Record<string, (...args: any[]) => any>;
  [ACTION_OWNER_META]: Record<string, ActionOwner>;
}

const metas = [STATE_META, STATE_INIT_META, ACTION_META, ACTION_OWNER_META] as const;
const LAYERS = Symbol.for("akanjs.store.layers");
const PARTS = Symbol.for("akanjs.store.parts");

/**
 * What a store declares itself, and beside it, while nothing has asked for it, what is generated from its model: the
 * larger part of a store, and a page uses a few of an app's models.
 */
export class StoreLayers {
  readonly own: StoreLayer;
  readonly generated: (() => StoreLayer) | null;
  #settled: StoreLayers | null = null;

  constructor(own: StoreLayer, generated: (() => StoreLayer) | null = null) {
    this.own = own;
    this.generated = generated;
  }

  static empty(): StoreLayer {
    return { [STATE_META]: {}, [STATE_INIT_META]: {}, [ACTION_META]: {}, [ACTION_OWNER_META]: {} };
  }

  static merge(...layers: StoreLayer[]): StoreLayer {
    const merged = StoreLayers.empty();
    for (const layer of layers) for (const meta of metas) Object.assign(merged[meta], layer[meta]);
    return merged;
  }

  static of(store: object | null): StoreLayers {
    const layers = (store as { [LAYERS]?: StoreLayers } | null)?.[LAYERS];
    return layers ?? new StoreLayers(store ? StoreLayers.merge(store as StoreLayer) : StoreLayers.empty());
  }

  static has(value: object) {
    return LAYERS in value;
  }

  /** The stores a root was merged from; a store stands for itself. */
  static partsOf(store: MergedStore): readonly MergedStore[] {
    return (store as { [PARTS]?: readonly MergedStore[] })[PARTS] ?? [store];
  }

  static keepParts(root: object, parts: readonly MergedStore[]) {
    Object.assign(root, { [PARTS]: parts });
    for (const meta of metas) defineOnce(root, meta, () => Object.assign({}, ...parts.map((store) => store[meta])));
  }

  /** The same store with nothing left to generate. */
  settled() {
    if (!this.generated) return this;
    return (this.#settled ??= new StoreLayers(StoreLayers.merge(this.generated(), this.own)));
  }

  /** `store` answers its metas from these layers, generating what it must when one is read. */
  on<Store extends object>(store: Store): Store {
    Object.assign(store, { [LAYERS]: this });
    for (const meta of metas) defineOnce(store, meta, () => this.settled().own[meta]);
    return store;
  }
}
