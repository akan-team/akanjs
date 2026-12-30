import type { SetGet } from "./types";

export interface OpenSeq {
  open: number;
  form: number;
  /** Counts the saves and resets that took an open form away. */
  taken: number;
}
type StateOf = Pick<SetGet, "get">;
type OpenSeqs = WeakMap<SetGet["get"], Map<string, OpenSeq>>;

// Interned: a route bundle inlines this file for `Load.View` and `EditModal`, apart from the `akanjs/store` vendor.
const openSeqsKey = Symbol.for("akanjs.store.openSeqs");
const openSeqsHolder = globalThis as Record<symbol, OpenSeqs | undefined>;
// Keyed by the state getter, not the action context a component cannot reach: `st` and the context share the getter.
const openSeqs: OpenSeqs = openSeqsHolder[openSeqsKey] ?? new WeakMap();
openSeqsHolder[openSeqsKey] = openSeqs;

export const openSeqIn = (store: StateOf, model: string): OpenSeq =>
  openSeqs.get(store.get)?.get(model) ?? { open: 0, form: 0, taken: 0 };

const noteIn = (store: StateOf, model: string, seq: OpenSeq) => {
  openSeqs.set(store.get, (openSeqs.get(store.get) ?? new Map<string, OpenSeq>()).set(model, seq));
  return seq;
};

export const markOpenedIn = (store: StateOf, model: string, { form }: { form: boolean }) => {
  const seen = openSeqIn(store, model);
  return noteIn(store, model, { ...seen, open: seen.open + 1, form: form ? seen.form + 1 : seen.form });
};

export const markTakenIn = (store: StateOf, model: string) => {
  const seen = openSeqIn(store, model);
  noteIn(store, model, { ...seen, taken: seen.taken + 1 });
};

export const seedOpen = (
  store: Pick<SetGet, "get" | "set">,
  model: string,
  opens: "view" | "form",
  seed: { [key: string]: unknown },
) => {
  markOpenedIn(store, model, { form: opens === "form" });
  store.set(seed);
};
