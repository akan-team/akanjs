import { FIELD_META } from "akanjs/base";
import { Logger, plainFieldsOf } from "akanjs/common";
import { type ConstantModelRef, ConstantRegistry, HydrationPlan, immerify, workedOutFieldsOf } from "akanjs/constant";

type Fields = Record<string, unknown>;
/** `slice`: the `init` of a named slice, until one that gives none. `seed`: one button or page, not for another's. */
type Giver = "app" | "slice" | "seed";
type Given = ReadonlyMap<string, Giver>;

/** Which fields of a `default<Model>` were given; the others are the model's own, each function asked anew per form. */
export class FormDefaults {
  static readonly #given = new WeakMap<object, Given>();

  /** `default<Model>` as the root slice's `init` leaves it. */
  static ofRoot(modelRef: ConstantModelRef, given: object = {}): object {
    return FormDefaults.#filled(modelRef, given, FormDefaults.#givenIn(given, "app"));
  }

  /** `default<Model>` once the `init` of a named slice puts `given` in the place of what one gave before. */
  static ofSlice(modelRef: ConstantModelRef, defaultModel: object, given: object = {}): object {
    const held = plainFieldsOf(defaultModel);
    const givers = [...(FormDefaults.#given.get(defaultModel) ?? FormDefaults.#givenIn(held, "app"))];
    const kept = givers.filter(([, giver]) => giver !== "slice");
    const added = FormDefaults.#givenIn(given, "slice");
    if (!added.size && kept.length === givers.length) return defaultModel;
    const fields = { ...Object.fromEntries(kept.map(([key]) => [key, held[key]])), ...FormDefaults.#definedIn(given) };
    return FormDefaults.#filled(modelRef, fields, new Map([...kept, ...added]));
  }

  static note<Model extends object>(defaultModel: Model, given: Given = new Map()): Model {
    FormDefaults.#given.set(defaultModel, given);
    return defaultModel;
  }

  static copyNote<Model extends object>(from: object, to: Model): Model {
    const given = FormDefaults.#given.get(from);
    return given ? FormDefaults.note(to, given) : to;
  }

  /** The fields a new form begins with, and the note of what they would give as a default. */
  static begin(modelRef: ConstantModelRef, defaultModel: object, partial: object = {}, seeded?: readonly string[]) {
    const held = plainFieldsOf(defaultModel);
    const named = FormDefaults.#namedIn(partial);
    const fields: Fields = { ...held, ...named };
    const given = new Map<string, Giver>();
    const workedOut = new Set(workedOutFieldsOf(modelRef[FIELD_META]));
    for (const key of Object.keys(modelRef[FIELD_META])) {
      const giver = FormDefaults.#giverOf(defaultModel, key);
      if (named[key] !== undefined && (!seeded || seeded.includes(key))) given.set(key, seeded ? "seed" : "app");
      // A default the app set from a record holds its id, with which the form would edit that record.
      else if (giver && (!seeded || (giver !== "seed" && key !== "id"))) {
        fields[key] = held[key];
        given.set(key, giver);
      } else if (named[key] === undefined && workedOut.has(key))
        fields[key] = FormDefaults.#ask(modelRef, key, held[key]);
    }
    return { fields, given };
  }

  static formOf(modelRef: ConstantModelRef, defaultModel: object) {
    return immerify(modelRef, FormDefaults.begin(modelRef, defaultModel).fields);
  }

  static #filled(modelRef: ConstantModelRef, fields: object, given: Given): object {
    const defaultModel = new modelRef() as { set: (fields: object) => object };
    return FormDefaults.note(defaultModel.set(FormDefaults.#definedIn(fields)), given);
  }

  static #definedIn(partial: object): Fields {
    return Object.fromEntries(Object.entries(plainFieldsOf(partial)).filter(([, value]) => value !== undefined));
  }

  static #givenIn(partial: object, giver: Giver): Given {
    return new Map(Object.keys(FormDefaults.#definedIn(partial)).map((key) => [key, giver]));
  }

  //? One without a note was set by the app itself, so all of it counts as given.
  static #giverOf(defaultModel: object, key: string): Giver | undefined {
    const given = FormDefaults.#given.get(defaultModel);
    return given ? given.get(key) : "app";
  }

  //? An instance lists every Date field of its model, also one its caller left undefined.
  static #namedIn(partial: object): Fields {
    return Object.fromEntries(
      Object.entries(plainFieldsOf(partial)).filter(
        ([key, value]) => value !== undefined || Object.hasOwn(partial, key),
      ),
    );
  }

  static #ask(modelRef: ConstantModelRef, key: string, held: unknown) {
    try {
      const asked = Object.create(modelRef.prototype as object) as Fields;
      HydrationPlan.of(modelRef).refill(asked, key);
      return asked[key];
    } catch (error) {
      const field = `${ConstantRegistry.getRefName(modelRef)}.${key}`;
      Logger.warn(`The default of ${field} failed, so the new form keeps the one worked out before: ${String(error)}`);
      return held;
    }
  }
}
