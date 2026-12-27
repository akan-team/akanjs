import { FIELD_META } from "akanjs/base";
import { Logger, plainFieldsOf } from "akanjs/common";
import { type ConstantModelRef, ConstantRegistry, HydrationPlan, immerify, workedOutFieldsOf } from "akanjs/constant";

type Fields = Record<string, unknown>;
/** The app's own default, or the seed of one button or page, which does not reach the form of another. */
type Giver = "app" | "seed";
type Given = ReadonlyMap<string, Giver>;

/** Which fields of a `default<Model>` were given; the others are the model's own, a function asked anew for each form. */
export class FormDefaults {
  static readonly #given = new WeakMap<object, Given>();

  static note<Model extends object>(defaultModel: Model, given: Given = new Map()): Model {
    FormDefaults.#given.set(defaultModel, given);
    return defaultModel;
  }

  static givenIn(partial: object): Given {
    const named = Object.entries(plainFieldsOf(partial)).filter(([, value]) => value !== undefined);
    return new Map(named.map(([key]) => [key, "app"]));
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
