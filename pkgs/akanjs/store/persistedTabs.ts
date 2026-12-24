import { Logger } from "akanjs/common";
import type { StateDerivedMeta } from "./stateBuilder";

type StoreStateRecord = Record<string, unknown>;

/** What the browser keeps under `storageKey` now, or under every key for `null`, as `clear()` reports, where it differs. */
export const keptPatchOf = (
  { persistSession }: StateDerivedMeta,
  state: StoreStateRecord,
  storageKey: string | null,
): StoreStateRecord | null => {
  const patch: StoreStateRecord = {};
  for (const [key, meta] of Object.entries(persistSession)) {
    if (meta.kind !== "persist" || !(key in state)) continue;
    if (storageKey !== null && meta.storageKey !== storageKey) continue;
    try {
      const raw = window.localStorage.getItem(meta.storageKey);
      const kept = raw === null ? meta.getDefault() : meta.parse(JSON.parse(raw));
      const isSame = JSON.stringify(meta.serialize(kept)) === JSON.stringify(meta.serialize(state[key]));
      if (!isSame) patch[key] = kept;
    } catch (error) {
      Logger.warn(`Failed to follow persist state ${key} of another tab: ${String(error)}`);
    }
  }
  return Object.keys(patch).length ? patch : null;
};
