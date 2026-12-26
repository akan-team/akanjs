import { Logger } from "akanjs/common";
import type { StateDerivedMeta } from "./stateBuilder";
import { tabKeyOf } from "./tabKey";

type StoreStateRecord = Record<string, unknown>;

/**
 * What the browser keeps under `storageKey`, or under every key for `null`, as `clear()` reports, where it differs from
 * `state`. A changed value is every tab's; without a change, one this tab still keeps on its own goes first.
 */
export const keptPatchOf = (
  { persistSession }: StateDerivedMeta,
  state: StoreStateRecord,
  storageKey: string | null,
  isChanged?: boolean,
): StoreStateRecord | null => {
  const { localStorage } = window;
  const patch: StoreStateRecord = {};
  for (const [key, meta] of Object.entries(persistSession)) {
    if (meta.kind !== "persist" || !(key in state)) continue;
    if (storageKey !== null && meta.storageKey !== storageKey) continue;
    const tabKey = tabKeyOf(meta.storageKey);
    try {
      const raw = (isChanged ? null : localStorage.getItem(tabKey)) ?? localStorage.getItem(meta.storageKey);
      const kept = raw === null ? meta.getDefault() : meta.parse(JSON.parse(raw));
      if (isChanged) localStorage.removeItem(tabKey);
      const isSame = JSON.stringify(meta.serialize(kept)) === JSON.stringify(meta.serialize(state[key]));
      if (!isSame) patch[key] = kept;
    } catch (error) {
      Logger.warn(`Failed to follow persist state ${key} of another tab: ${String(error)}`);
    }
  }
  return Object.keys(patch).length ? patch : null;
};

//? Storage tells no time, so among tabs that kept different values none can be called the newest.
const agreedValueOf = (storageKey: string) => {
  const at = storageKey.indexOf(".persist.") + 1;
  const values = new Set<string | null>();
  for (const key of Object.keys(window.localStorage)) {
    const mark = key.slice(at).split(".")[0];
    if (/^[0-9a-z]+$/.test(mark) && key === tabKeyOf(storageKey, mark)) values.add(window.localStorage.getItem(key));
  }
  return values.size === 1 ? [...values][0] : null;
};

/**
 * Before 4.0.1 each tab kept a `persist` value under a key of its own. While the key all tabs share is unset, it takes
 * what this tab kept, else the one value every other tab kept. A tab that kept another value than the shared one goes on
 * with its own until the value changes.
 */
//? A tab removes no key but its own: another may be open on an older page still, which reads its key at the next reload.
export const carryTabKeys = ({ persistSession }: StateDerivedMeta): string[] => {
  const { localStorage } = window;
  const carried: string[] = [];
  for (const { kind, storageKey } of Object.values(persistSession)) {
    if (kind !== "persist") continue;
    const own = localStorage.getItem(tabKeyOf(storageKey));
    const shared = localStorage.getItem(storageKey);
    const value = shared ?? own ?? agreedValueOf(storageKey);
    if (value === null) continue;
    try {
      if (shared === null) {
        localStorage.setItem(storageKey, value);
        carried.push(storageKey);
      }
      if (own === value) localStorage.removeItem(tabKeyOf(storageKey));
    } catch (error) {
      Logger.warn(`Failed to share persist state ${storageKey} between tabs: ${String(error)}`);
    }
  }
  return carried;
};
