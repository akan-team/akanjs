import { FIELD_META } from "akanjs/base";
import { isRecord, Logger, plainFieldsOf } from "akanjs/common";
import { type ConstantCls, type ConstantField, ConstantRegistry, immerify } from "akanjs/constant";

type Fields = Record<string, unknown>;
type Notes = WeakMap<object, { given: Fields; was: Fields }>;

// Interned: a route bundle inlines this file for `Load.Edit` and `Model.New`, apart from the `akanjs/store` vendor.
const notesKey = Symbol.for("akanjs.store.newFormNotes");
const notesHolder = globalThis as Record<symbol, Notes | undefined>;
const notes: Notes = (notesHolder[notesKey] ??= new WeakMap());

//? `undefined` stands for a value that counts whole, as one an app changed in place since does.
const givenTo = (defaultModel: object, held = plainFieldsOf(defaultModel)): Fields | undefined => {
  const note = notes.get(defaultModel);
  if (!note) return undefined;
  const given: Fields = {};
  for (const [key, value] of Object.entries(held)) {
    const isChanged = !Object.is(value, note.was[key]);
    if (isChanged || key in note.given) given[key] = isChanged ? undefined : note.given[key];
  }
  return given;
};

/** Notes the fields a `default<Model>` was given: a new form asks its model anew for the others. */
export const noteGiven = <Model extends object>(defaultModel: Model, given: object = {}): Model => {
  const was = Object.assign(Object.create(Object.getPrototypeOf(defaultModel) as object) as Fields, defaultModel);
  notes.set(defaultModel, { given: plainFieldsOf(given), was });
  return defaultModel;
};

/** Notes a default made from another one as given the same fields and those of `added`. */
export const noteLike = <Model extends object>(from: object, defaultModel: Model, added: object = {}): Model => {
  const given = givenTo(from);
  if (!given) return defaultModel;
  const seed = notes.get(added)?.given;
  for (const key of Object.keys(added)) {
    if (seed && !(key in seed)) delete given[key];
    else given[key] = seed?.[key];
  }
  return noteGiven(defaultModel, given);
};

export const isNoted = (value: unknown) => notes.has(value as object);

/** Notes the copy an updater made of a default as given what the default was. */
export const noteCopy = (from: unknown, copy: unknown) => {
  const note = notes.get(from as object);
  if (note && isRecord(copy) && !notes.has(copy)) notes.set(copy, note);
};

/** The form a new record begins with. A default without a note was set by the app itself, so all of it counts. */
export const newFormOf = <Model extends object>(
  modelRef: ConstantCls,
  defaultModel: Model,
  partial: object = {},
): Model => {
  const held = plainFieldsOf(defaultModel) as Fields;
  const given = givenTo(defaultModel, held);
  if (!given) return immerify(modelRef, { ...held, ...partial }) as Model;
  const [own, parts]: [Fields, Fields] = [{}, {}];
  for (const [key, value] of Object.entries(given)) {
    const part = givenPartOf(modelRef[FIELD_META][key], value, held[key]);
    (Object.is(part, held[key]) ? own : parts)[key] = part;
  }
  Object.assign(own, partial);
  return immerify(modelRef, { ...askedAnew(modelRef, own, parts, held), ...own }) as Model;
};

const givenPartOf = (field: ConstantField | undefined, given: unknown, held: unknown): unknown => {
  if (!field?.isClass || !field.isScalar || given === held) return held;
  if (Array.isArray(held) && Array.isArray(given)) return held.map((item, idx) => givenPartOf(field, given[idx], item));
  if (!isRecord(given) || !isRecord(held)) return held;
  const named = Object.entries(plainFieldsOf(given)).filter(([, value]) => value !== undefined);
  const fields = field.modelRef[FIELD_META];
  return Object.fromEntries(named.map(([key, value]) => [key, givenPartOf(fields[key], value, held[key])]));
};

const askedAnew = (modelRef: ConstantCls, own: Fields, parts: Fields, held: Fields): Fields => {
  try {
    // A `null` keeps the model from working out what the form does not need.
    const unasked = Object.fromEntries(Object.keys(own).map((key) => [key, null]));
    return plainFieldsOf(new modelRef({ ...parts, ...unasked }));
  } catch (error) {
    const refName = ConstantRegistry.getRefName(modelRef);
    Logger.warn(`A default of ${refName} failed, so the new form keeps those worked out before: ${String(error)}`);
    return held;
  }
};
