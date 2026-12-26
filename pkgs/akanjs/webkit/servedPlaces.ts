import type { Component } from "react";
import { lostChunkOf } from "../client/goneChunk";
import type { LazyCode } from "./lazyCode";
import { fiberOf } from "./partBoundary";

/** Where the server's HTML of a late part waits for it to hydrate: React mounts nothing there meanwhile, nor unmounts. */
export class ServedPlaces {
  readonly #code: LazyCode<unknown>;
  readonly #places = new Set<Node>();
  #loaded: Promise<void> | null = null;

  constructor(code: LazyCode<unknown>) {
    this.#code = code;
  }

  /** For `component` to wait with, until the part is there or fails with more than a lost file. */
  loadedIn(component: Component): Promise<void> {
    this.#places.add(ServedPlaces.#of(component));
    this.#loaded ??= new Promise((resolve) => {
      const leave = this.#code.subscribe(() => {
        if (!this.#code.module && lostChunkOf(this.#code.failure?.error)) return;
        leave();
        this.#loaded = null;
        resolve();
      });
    });
    return this.#loaded;
  }

  /** How many listeners of the code nobody waits behind any more. */
  get idleListeners(): number {
    return this.#loaded && ![...this.#places].some(({ isConnected }) => isConnected) ? 1 : 0;
  }

  //? The comment the boundary's HTML begins with, which leaves the page with it; the document where React shows none.
  static #of(component: Component): Node {
    for (let at = fiberOf(component)?.return; at; at = at.return) {
      const place = at.memoizedState?.dehydrated;
      if (place instanceof Node) return place;
    }
    return document;
  }
}
