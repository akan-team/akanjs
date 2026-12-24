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

/**
 * Before 4.0.1 each tab kept a `persist` value under a key of its own, with the tab's mark where `persist` stands now.
 * Moves what this tab kept to the key all tabs share, else the one value every other tab kept, and removes the rest.
 */
//? Storage tells no time, so among tabs that kept different values none can be called the newest.
export const carryTabKeys = ({ persistSession }: StateDerivedMeta): string[] => {
  const { localStorage, sessionStorage } = window;
  const carried: string[] = [];
  for (const { kind, storageKey } of Object.values(persistSession)) {
    if (kind !== "persist") continue;
    const head = storageKey.slice(0, storageKey.indexOf(".persist.") + 1);
    const tail = storageKey.slice(`${head}persist`.length);
    const markOf = (key: string) =>
      key !== storageKey && key.startsWith(head) && key.endsWith(tail) ? key.slice(head.length, -tail.length) : "";
    const kept = new Map(
      Object.keys(localStorage)
        .filter((key) => /^[0-9a-z]+$/.test(markOf(key)))
        .map((key) => [markOf(key), localStorage.getItem(key)]),
    );
    const values = [...new Set(kept.values())];
    const isUnset = localStorage.getItem(storageKey) === null;
    const value =
      kept.get(sessionStorage.getItem("akanjs.sessionKey") ?? "") ?? (isUnset && !values[1] ? values[0] : null);
    for (const mark of kept.keys()) localStorage.removeItem(`${head}${mark}${tail}`);
    if (!value) continue;
    localStorage.setItem(storageKey, value);
    carried.push(storageKey);
  }
  return carried;
};
