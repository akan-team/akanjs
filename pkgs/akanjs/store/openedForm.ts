import { type ChangedFields, deepObjectify, isRecord } from "akanjs/common";
import { type ConstantCls, FieldPlan } from "akanjs/constant";
import { stableStringify } from "../common/stableHash";
import type { DraftRecord } from "./draftStore";
import { emptiedAsNone } from "./emptiedAsNone";
import { FormPerson } from "./formPerson";
import type { DraftState } from "./state";

type Fields = Record<string, unknown>;

export const openedFormsKey = Symbol("akan.store.openedForms");

export interface OpenedFormsHolder {
  [openedFormsKey]: Map<string, OpenedForm>;
}

/** A form as it was opened, so a save or a draft can name the fields that changed since. */
export class OpenedForm {
  static #idOf(value: unknown): unknown {
    if (Array.isArray(value)) return value.map((item) => OpenedForm.#idOf(item));
    return isRecord(value) && "id" in value ? value.id : value;
  }

  readonly form: object;
  readonly #modelRef: ConstantCls;
  readonly #seedDates: readonly string[];
  //? Named even when a field is back at the value it opened with: what is stored by now, only the server knows.
  readonly #unanswered = new Set<string>();
  readonly #written = new Set<string>();
  readonly person = new FormPerson();
  /**
   * Where what is typed is kept: the key moves to who signs in, also for a save that began before. `older` is a draft
   * of theirs on offer that is other text, so it is not kept together with what is typed.
   */
  draft: { scope: string; key: string; older?: DraftRecord } | null = null;
  #isTold = false;

  constructor(form: object, modelRef: ConstantCls, seedDates: readonly string[] = []) {
    this.form = form;
    this.#modelRef = modelRef;
    this.#seedDates = seedDates;
  }

  get isOfAnother() {
    return this.person.isGone;
  }

  /** The same form as it opened, for whoever is there by now. */
  anew() {
    return new OpenedForm(this.form, this.#modelRef, this.#seedDates);
  }

  /** The app set the whole form at once, perhaps to a newer read of the record: what it moved is no longer as opened. */
  setWhole(prev: object, next: object) {
    if (next === this.form) this.#written.clear();
    else for (const field of this.#movedBetween(prev, next)) this.#written.add(field);
  }

  /** For a field no reader is given, whose empty value in the form does not say whether it is being cleared. */
  wrote(field: string) {
    this.#written.add(field);
  }

  /** The fields a new form's draft brings back: all but the dates its seed named and nobody moved; none for all. */
  keptIn(form: object, { draftedHash, drafted }: DraftState): string[] | undefined {
    if ((form as { id?: string }).id) return undefined;
    const fields = Object.keys(form);
    //? A restored draft goes on leaving out what it left out: a day it brought back may be the one this seed names.
    const named = draftedHash ? fields.filter((field) => drafted?.includes(field) === false) : this.#seedDates;
    const moved = this.#movedBetween(this.form, form);
    const untouched = named.filter((field) => !moved.includes(field));
    return untouched.length ? fields.filter((field) => !untouched.includes(field)) : undefined;
  }

  changedIn(form: object): string[] {
    return [...new Set([...this.#movedBetween(this.form, form), ...this.#written, ...this.#unanswered])];
  }

  /** `form` with the very value it opened with in each field that says the same, as an optional text cleared again does. */
  settled(form: object): object {
    const moved = this.#movedBetween(this.form, form);
    const same = Object.entries(this.form).filter(([field]) => field in form && !moved.includes(field));
    return { ...form, ...Object.fromEntries(same) };
  }

  /** The changed fields of a save; with `refuseOverwrite` each with the value it opened with, until one refusal. */
  namedIn(form: object, { refuseOverwrite }: { refuseOverwrite?: boolean }): ChangedFields {
    const changed = this.changedIn(form);
    if (!refuseOverwrite || this.#isTold) return changed;
    return Object.fromEntries(changed.map((field) => [field, (this.form as Fields)[field]]));
  }

  failed(sent: readonly string[], { isOverwrite }: { isOverwrite: boolean }) {
    if (isOverwrite) this.#isTold = true;
    else for (const field of sent) this.#unanswered.add(field);
  }

  #movedBetween(prev: object, next: object) {
    const [before, after] = [prev as Fields, next as Fields];
    return Object.keys(after).filter(
      (field) =>
        !Object.is(before[field], after[field]) &&
        this.#textOf(field, before[field]) !== this.#textOf(field, after[field]),
    );
  }

  //? A relation counts by its id, which is all an input carries: its record may have been read again meanwhile.
  #textOf(field: string, value: unknown) {
    const isRelation = FieldPlan.of(this.#modelRef).entryOf(field)?.isRelationRef;
    const plain: unknown = deepObjectify(isRelation ? OpenedForm.#idOf(value) : value, {
      serializable: true,
      convertDate: "string",
    });
    return stableStringify(emptiedAsNone(this.#modelRef, { [field]: plain ?? null }));
  }
}
