"use client";
import { fetch, isClientRuntimeRegistered } from "akanjs/client";
import { modelNames } from "akanjs/common";
import type { SliceMeta } from "akanjs/fetch";

interface LightRow {
  id: string;
}

interface Watch {
  keys: Set<string>;
  onRow: () => void;
}

// Rows a control holds but its option list lacks. Not the model's store: that singleton would overwrite the listing
// on screen, which is also why `Data/RefPicker` keeps its rows local.
export class LightRefCache {
  static readonly #keptRows = 500;
  static #rows = new Map<string, LightRow | null>();
  static #inflight = new Map<string, Promise<void>>();
  static #watches = new Set<Watch>();

  static get<Light extends LightRow>(refName: string, id: string) {
    return (LightRefCache.#rows.get(LightRefCache.#keyOf(refName, id)) ?? null) as Light | null;
  }
  /** Tells of each row read for `ids`, which all stay until the call it returns. */
  static watch(refName: string, ids: string[], onRow: () => void) {
    const watch = { keys: new Set(ids.map((id) => LightRefCache.#keyOf(refName, id))), onRow };
    LightRefCache.#watches.add(watch);
    return () => {
      LightRefCache.#watches.delete(watch);
    };
  }
  static load(slice: SliceMeta, ids: string[]) {
    for (const id of ids) LightRefCache.#read(slice, id);
  }
  static reset() {
    LightRefCache.#rows.clear();
    LightRefCache.#inflight.clear();
  }
  static #keyOf(refName: string, id: string) {
    return `${refName}:${id}`;
  }
  // An unreadable row is remembered as `null`, not retried: `light<Model>` guards can be narrower than the slice, and
  // a removed row answers the same every time. An unregistered runtime is no answer, so nothing is remembered.
  static #read(slice: SliceMeta, id: string) {
    const key = LightRefCache.#keyOf(slice.refName, id);
    if (LightRefCache.#rows.has(key) || LightRefCache.#inflight.has(key)) return;
    if (!isClientRuntimeRegistered()) return;
    const read = fetch[modelNames(slice.refName).lightModel];
    if (typeof read !== "function") {
      LightRefCache.#write(slice.refName, id, null);
      return;
    }
    LightRefCache.#inflight.set(
      key,
      (read as (id: string) => Promise<LightRow | null>)(id)
        .then((row) => {
          LightRefCache.#write(slice.refName, id, row?.id ? row : null);
        })
        .catch(() => {
          LightRefCache.#write(slice.refName, id, null);
        })
        .finally(() => {
          LightRefCache.#inflight.delete(key);
        }),
    );
  }
  static #write(refName: string, id: string, row: LightRow | null) {
    const read = LightRefCache.#keyOf(refName, id);
    LightRefCache.#rows.set(read, row);
    for (const key of LightRefCache.#rows.keys()) {
      if (LightRefCache.#rows.size <= LightRefCache.#keptRows) break;
      if (!LightRefCache.#watchesOf(key).length) LightRefCache.#rows.delete(key);
    }
    for (const { onRow } of LightRefCache.#watchesOf(read)) onRow();
  }
  static #watchesOf(key: string) {
    return [...LightRefCache.#watches].filter(({ keys }) => keys.has(key));
  }
}
