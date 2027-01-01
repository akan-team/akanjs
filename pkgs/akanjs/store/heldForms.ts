import { DraftStore } from "./draftStore";
import { FormPerson } from "./formPerson";
import type { OpenedForm } from "./openedForm";
import { markEmptiedIn } from "./openSeq";
import type { DraftState } from "./state";
import type { DraftMeta } from "./stateBuilder";
import type { SetGet } from "./types";

type StateRecord = Record<string, unknown>;
/** A form as it was before anybody typed into it. */
type HeldForm = Pick<OpenedForm, "form" | "person">;

interface FormsOfStore {
  readonly openedForms: Map<string, OpenedForm>;
  draftOf: (key: string) => DraftMeta | undefined;
}

type Recorded = { id?: string } | null | undefined;
//? An app may leave the slot with no form at all.
const isSameRecord = (a: Recorded, b: Recorded) => !a === !b && (a?.id || null) === (b?.id || null);

/** The forms of a store that somebody typed into, which lose those words once the page passes to another person. */
export class HeldForms {
  //? Under the visitors' key it would be offered to the next of them, although somebody signed in went on with it.
  static #dropVisitors({ refName, draftKey }: DraftMeta, state: StateRecord) {
    const draft = state[draftKey] as DraftState | null;
    if (draft?.key.startsWith(DraftStore.keyOf(refName, "", "anon"))) void DraftStore.removeOwn(draft);
  }

  /** By form key, of what was typed into a form, or set as one, that no action opened. */
  readonly #typed = new Map<string, HeldForm>();
  readonly #store: Pick<SetGet, "get" | "set">;
  readonly #forms: FormsOfStore;
  #heardOn: object | null = null;

  constructor(store: Pick<SetGet, "get" | "set">, forms: FormsOfStore) {
    this.#store = store;
    this.#forms = forms;
  }

  /**
   * Told of each key that a `set` writes; without the upload slot it replaces the whole form. Answers whether that form
   * was of somebody who has gone, as its draft slot is theirs as well.
   */
  write(key: string, prev: StateRecord, patch: StateRecord): boolean {
    const meta = this.#forms.draftOf(key);
    if (!meta) return false;
    this.#hear();
    const { formKey, draftKey, uploadingKey } = meta;
    const isWhole = key === formKey && !(uploadingKey in patch);
    const opened = this.#forms.openedForms.get(formKey);
    //? An app may empty its forms by itself as the account moves, before this hears of it.
    const isLeft = isWhole && !!opened?.isOfAnother;
    if (isLeft) {
      this.#forms.openedForms.delete(formKey);
      HeldForms.#dropVisitors(meta, prev);
    } else if (isWhole) opened?.setWhole(prev[key] as object, patch[key] as object);
    //? Opening, saving and resetting a form move its draft slot as well: nobody typed what it holds then.
    if (draftKey in patch && formKey in patch) this.#typed.delete(formKey);
    else this.#note(formKey, prev[formKey] as object, (patch[formKey] ?? prev[formKey]) as object, isWhole);
    return isLeft;
  }

  /** Told of each key that an updater function changed. */
  update(key: string, prev: StateRecord, next: StateRecord) {
    const formKey = this.#forms.draftOf(key)?.formKey;
    if (!formKey) return;
    this.#hear();
    this.#note(formKey, prev[formKey] as object, next[formKey] as object, false);
  }

  #note(formKey: string, prev: object, next: object, isWhole: boolean) {
    const held = this.#heldOf(formKey, next);
    if (held && !(isWhole && held.person.isGone)) return;
    this.#typed.set(formKey, { form: isSameRecord(prev, next) ? prev : next, person: new FormPerson() });
  }

  #heldOf(formKey: string, form = (this.#store.get() as StateRecord)[formKey] as object): HeldForm | undefined {
    const held = [this.#forms.openedForms.get(formKey), this.#typed.get(formKey)];
    return held.find((each) => each && isSameRecord(each.form, form));
  }

  #hear() {
    if (typeof window === "undefined" || this.#heardOn === window) return;
    this.#heardOn = window;
    window.addEventListener("akan:auth", this.#passOn);
  }

  readonly #passOn = () => {
    const forms = new Map([...this.#typed, ...this.#forms.openedForms]);
    const left = [...forms.keys()].filter((formKey) => this.#heldOf(formKey)?.person.isGone);
    for (const { person } of [...this.#typed.values(), ...this.#forms.openedForms.values()]) person.join();
    if (left.length)
      this.#store.set(Object.assign({}, ...left.map((formKey) => this.#emptied(formKey))) as StateRecord);
  };

  #emptied(formKey: string): StateRecord {
    const [meta, held] = [this.#forms.draftOf(formKey), this.#heldOf(formKey)];
    if (!meta || !held) return {};
    const { refName, draftKey, uploadingKey } = meta;
    const state = this.#store.get() as StateRecord;
    HeldForms.#dropVisitors(meta, state);
    const opened = this.#forms.openedForms.get(formKey);
    if (opened && opened === held) this.#forms.openedForms.set(formKey, opened.anew());
    else this.#forms.openedForms.delete(formKey);
    //? A record still on its way into the form was asked for by somebody, and who has gone by then finds it withheld.
    if (typeof state[`${formKey}Loading`] !== "string") markEmptiedIn(this.#store, refName, held.form);
    return { [formKey]: held.form, [draftKey]: null, [uploadingKey]: {} };
  }
}
