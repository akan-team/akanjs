import type { SetGet } from "./types";

export interface OpenSeq {
  open: number;
  form: number;
  /** Whether the last that opened is a view, whose the modal is then. */
  isView?: boolean;
  /** The form as it was left, by its `form` count, when what its person typed went with them. */
  emptied?: { at: number; form: object };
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
  openSeqs.get(store.get)?.get(model) ?? { open: 0, form: 0 };

const keep = (store: StateOf, model: string, seq: OpenSeq) => {
  openSeqs.set(store.get, (openSeqs.get(store.get) ?? new Map<string, OpenSeq>()).set(model, seq));
  return seq;
};

export const markOpenedIn = (store: StateOf, model: string, { form }: { form: boolean }) => {
  const seen = openSeqIn(store, model);
  return keep(store, model, { ...seen, open: seen.open + 1, form: form ? seen.form + 1 : seen.form, isView: !form });
};

/** Ends what was under way for a form whose person has gone; a view opened since keeps its modal. */
export const markEmptiedIn = (store: StateOf, model: string, form: object) => {
  const seen = openSeqIn(store, model);
  const at = seen.form + 1;
  return keep(store, model, { ...seen, open: seen.open + Number(!seen.isView), form: at, emptied: { at, form } });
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
