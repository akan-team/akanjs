import { Logger, plainFieldsOf } from "akanjs/common";
import { type ConstantCls, ConstantRegistry, immerify } from "akanjs/constant";

type Fields = Record<string, unknown>;
const notes = new WeakMap<object, { fields: ReadonlySet<string>; was: Fields }>();

/** The fields noted as given, and those an app changed in place since: they hold another value than they did then. */
const givenTo = (defaultModel: object, held = plainFieldsOf(defaultModel)): string[] | undefined => {
  const note = notes.get(defaultModel);
  return note && Object.keys(held).filter((key) => note.fields.has(key) || !Object.is(held[key], note.was[key]));
};

/** Notes the fields a `default<Model>` was given: a new form asks its model anew for the others. */
export const noteGiven = <Model extends object>(defaultModel: Model, fields: Iterable<string> = []): Model => {
  const was = Object.assign(Object.create(Object.getPrototypeOf(defaultModel) as object) as Fields, defaultModel);
  notes.set(defaultModel, { fields: new Set(fields), was });
  return defaultModel;
};

/** Notes a default made from another one as given the same fields and those of `added`. */
export const noteLike = <Model extends object>(from: object, defaultModel: Model, added: object = {}): Model => {
  const given = givenTo(from);
  return given ? noteGiven(defaultModel, [...given, ...Object.keys(added)]) : defaultModel;
};

/** The form a new record begins with. A default without a note was set by the app itself, so all of it counts. */
export const newFormOf = <Model extends object>(
  modelRef: ConstantCls,
  defaultModel: Model,
  partial: object = {},
): Model => {
  const held = plainFieldsOf(defaultModel) as Fields;
  const given = givenTo(defaultModel, held);
  const kept = given ? Object.fromEntries(given.map((key) => [key, held[key]])) : held;
  const own: Fields = { ...kept, ...partial };
  const fields = given ? { ...askedAnew(modelRef, own, held), ...own } : own;
  return immerify(modelRef, fields) as Model;
};

const askedAnew = (modelRef: ConstantCls, own: Fields, held: Fields): Fields => {
  try {
    // A `null` keeps the model from working out what the form does not need.
    const unasked = Object.fromEntries(Object.keys(own).map((key) => [key, null]));
    return plainFieldsOf(new modelRef(unasked));
  } catch (error) {
    const refName = ConstantRegistry.getRefName(modelRef);
    Logger.warn(`A default of ${refName} failed, so the new form keeps those worked out before: ${String(error)}`);
    return held;
  }
};
