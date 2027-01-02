import { askingPeople, askingToken } from "../client/sessionIdentity";
import { DraftStore } from "./draftStore";
import { draftMovedOn, keptOf, presentKeyOf } from "./formDrafts";
import { FormPerson } from "./formPerson";
import { asideOf, keepOlder } from "./olderDraft";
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
  flush: () => void;
}

type Recorded = { id?: string } | null | undefined;
//? An app may leave the slot with no form at all.
const isSameRecord = (a: Recorded, b: Recorded) => !a === !b && (a?.id || null) === (b?.id || null);

/** The forms of a store that somebody typed into, which lose those words once the page passes to another person. */
export class HeldForms {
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
    if (isLeft) this.#forms.openedForms.delete(formKey);
    else if (isWhole) opened?.setWhole(prev[key] as object, patch[key] as object);
    //? Opening, saving and resetting a form move its draft slot as well: nobody typed what it holds then.
    if (draftKey in patch && formKey in patch) this.#typed.delete(formKey);
    else {
      const next = (patch[formKey] ?? prev[formKey]) as object;
      this.#note(formKey, isLeft ? next : (prev[formKey] as object), next, isWhole);
    }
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
    //? One held by now is of somebody who has gone: the form from before this `set` has their words in it.
    const form = !held && isSameRecord(prev, next) ? prev : next;
    this.#typed.set(formKey, { form, person: new FormPerson() });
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
    if (askingToken()) this.#moveDrafts();
  };

  #moveDrafts() {
    //? A write still waiting would go under the key the form had until now.
    this.#forms.flush();
    const state = this.#store.get() as StateRecord;
    const slots = [...this.#forms.openedForms].flatMap(([formKey, opened]) => {
      const meta = this.#forms.draftOf(formKey);
      const draft = meta && (state[meta.draftKey] as DraftState | null);
      if (!draft || opened.isOfAnother) return [];
      //? A token that names nobody may be a guest's: it takes what a visitor began, and leaves what is somebody's.
      if (!askingPeople() && !draft.key.startsWith(DraftStore.keyOf(meta.refName, "", "anon"))) return [];
      if (presentKeyOf(meta.refName, draft, opened) !== draft.key) keepOlder(opened);
      const form = state[formKey] as object;
      const kept = keptOf(meta.refName, draft, form, opened);
      return [{ ...meta, draft, form, opened, kept, aside: asideOf(draft.key) }];
    });
    if (!slots.length) return;
    //? Before the move, as it clears what is under this person's key once they signed out; it names whom the next one clears.
    void DraftStore.reconcileIdentity();
    this.#store.set(Object.fromEntries(slots.map((slot) => [slot.draftKey, draftMovedOn(slot.refName, slot)])));
  }

  #emptied(formKey: string): StateRecord {
    const [meta, held] = [this.#forms.draftOf(formKey), this.#heldOf(formKey)];
    if (!meta || !held) return {};
    const { refName, draftKey, uploadingKey } = meta;
    const state = this.#store.get() as StateRecord;
    const opened = this.#forms.openedForms.get(formKey);
    if (opened && opened === held) this.#forms.openedForms.set(formKey, opened.anew());
    else this.#forms.openedForms.delete(formKey);
    //? A record still on its way into the form was asked for by somebody, and who has gone by then finds it withheld.
    if (typeof state[`${formKey}Loading`] !== "string") markEmptiedIn(this.#store, refName, held.form);
    return { [formKey]: held.form, [draftKey]: null, [uploadingKey]: {} };
  }
}
