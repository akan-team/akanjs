import type { SetGet } from "./types";

/** A form that a page brought by itself, which no dialog was asked for. */
interface BroughtForm {
  /** Its `form` count. */
  at: number;
  /** The editor of the page that brought it. */
  from: object;
  /** The one that shows it: that editor, or the next step of the same form. */
  by: object;
  modal: string;
  /** The page it is on, where an app keeps pages under the one in front. */
  page?: string;
  /** Whether that editor closed it as its page was left. */
  isLeft?: boolean;
  isAhead?: boolean;
}
/** The next step of a form on a page in front, which has none of its own to open. */
type FormStep = Pick<BroughtForm, "by" | "modal" | "page">;
interface DetailInFront {
  /** Opens its own record again. */
  reopen: () => void;
}
export interface OpenSeq {
  open: number;
  form: number;
  /** Whether the last that opened is a view, whose the modal is then. */
  isView?: boolean;
  /** Whether a page opened it on its way in, with the one it goes over still in front. */
  isAhead?: boolean;
  /** The form as it was left, by its `form` count, when what its person typed went with them. */
  emptied?: { at: number; form: object };
  brought?: BroughtForm;
  step?: FormStep;
  front?: DetailInFront;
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

export const markOpenedIn = (
  store: StateOf,
  model: string,
  { form, isAhead = false }: { form: boolean; isAhead?: boolean },
) => {
  const seen = openSeqIn(store, model);
  const count = { open: seen.open + 1, form: form ? seen.form + 1 : seen.form };
  return keep(store, model, { ...seen, ...count, isView: !form, isAhead });
};

export const markBroughtIn = (store: StateOf, model: string, brought: Omit<BroughtForm, "at">) => {
  const seen = openSeqIn(store, model);
  return keep(store, model, { ...seen, brought: { ...brought, at: seen.form } });
};

export const endBroughtIn = (store: StateOf, model: string) =>
  keep(store, model, { ...openSeqIn(store, model), brought: undefined });

/** What a page brought, while nobody has opened another form of the model since. */
export const broughtIn = (store: StateOf, model: string) => {
  const { brought, form } = openSeqIn(store, model);
  return brought?.at === form ? brought : undefined;
};

/** Whether what is open is of a page on its way in, until `endAheadIn` says that it is in front. */
export const isAheadIn = (store: StateOf, model: string) => {
  const { isView, isAhead } = openSeqIn(store, model);
  return !!(isView ? isAhead : broughtIn(store, model)?.isAhead);
};

export const endAheadIn = (store: StateOf, model: string) => {
  const seen = openSeqIn(store, model);
  const brought = seen.brought && { ...seen.brought, isAhead: false };
  if (isAheadIn(store, model)) keep(store, model, { ...seen, isAhead: false, brought });
};

/** Keeps word of the detail page in front until the returned function runs. */
export const markFrontIn = (store: StateOf, model: string, front: DetailInFront) => {
  keep(store, model, { ...openSeqIn(store, model), front });
  return () => {
    const seen = openSeqIn(store, model);
    if (seen.front === front) keep(store, model, { ...seen, front: undefined });
  };
};

/** A page is given up on its way in, and what it opened makes way for the record of the page still in front. */
export const giveUpAheadIn = (store: StateOf, model: string) => {
  if (isAheadIn(store, model)) openSeqIn(store, model).front?.reopen();
};

/** Whether the form open under `modal` is there because a page brought it. */
export const isBroughtAs = (brought: BroughtForm | undefined, modal: string) =>
  brought?.modal === modal && !brought.isLeft;

/** Whether it is open on a page that an app keeps under `page`. */
export const isBroughtElsewhere = (brought: BroughtForm | undefined, page: string | undefined) =>
  !!page && !!brought?.page && !brought.isLeft && brought.page !== page;

/** Keeps word of that step until the returned function runs. */
export const markStepIn = (store: StateOf, model: string, step: FormStep) => {
  keep(store, model, { ...openSeqIn(store, model), step });
  return () => {
    const seen = openSeqIn(store, model);
    if (seen.step === step) keep(store, model, { ...seen, step: undefined });
  };
};

/** The page of a new form was left with it open, and comes back to it. */
export const markLeftIn = (store: StateOf, model: string) => {
  const brought = broughtIn(store, model);
  if (brought) markBroughtIn(store, model, { ...brought, isLeft: true });
};

/** A form that is saved or reset after its page was left is no longer what the page comes back to. */
export const forgetLeftIn = (store: StateOf, model: string) => {
  if (broughtIn(store, model)?.isLeft) endBroughtIn(store, model);
};

/** Ends what was under way for a form whose person has gone; a view opened since keeps its modal. */
export const markEmptiedIn = (store: StateOf, model: string, form: object) => {
  const seen = openSeqIn(store, model);
  const at = seen.form + 1;
  const held = broughtIn(store, model);
  const brought = held ? { ...held, at } : seen.brought;
  return keep(store, model, {
    ...seen,
    open: seen.open + Number(!seen.isView),
    form: at,
    emptied: { at, form },
    brought,
  });
};

export const seedOpen = (
  store: Pick<SetGet, "get" | "set">,
  model: string,
  opens: "view" | "form",
  seed: { [key: string]: unknown },
  { isAhead }: { isAhead?: boolean } = {},
) => {
  markOpenedIn(store, model, { form: opens === "form", isAhead });
  store.set(seed);
};
