import { FIELD_META } from "akanjs/base";
import { Logger, plainFieldsOf } from "akanjs/common";
import { type ConstantModelRef, ConstantRegistry, HydrationPlan, immerify, workedOutFieldsOf } from "akanjs/constant";

type Fields = Record<string, unknown>;
/**
 * `slice`: the `init` of a named slice, until one that gives none. `guest`: the same in the root's default, for a form
 * opened with no slice name, not for a button or page of the root. `seed`: one button or page, not for another's.
 */
type Giver = "app" | "slice" | "guest" | "seed";
interface Gift {
  giver: Giver;
  value: unknown;
  /** What the `init` of a named slice wrote over, which comes back once its value is taken away. */
  covered?: Gift;
}
type Given = ReadonlyMap<string, Gift>;

/** Which fields of a `default<Model>` were given; the others are the model's own, each function asked anew per form. */
export class FormDefaults {
  static readonly #given = new WeakMap<object, Given>();

  /** `default<Model>` as the root slice's `init` leaves it. */
  static ofRoot(modelRef: ConstantModelRef, given: object = {}): object {
    return FormDefaults.#filled(modelRef, FormDefaults.#givenIn(given, "app"));
  }

  /** `default<Model>` once the `init` of a named slice puts `given` in the place of what one gave before. */
  static ofSlice(modelRef: ConstantModelRef, giver: "slice" | "guest", defaultModel: object, given: object = {}) {
    const gifts = FormDefaults.#given.get(defaultModel) ?? FormDefaults.#givenIn(defaultModel, "app");
    const own = new Map<string, Gift>();
    for (const [key, gift] of gifts) {
      const kept = gift.giver === giver ? gift.covered : gift;
      if (kept) own.set(key, kept);
    }
    const added = [...FormDefaults.#givenIn(given, giver)];
    if (!added.length && [...gifts.values()].every((gift) => gift.giver !== giver)) return defaultModel;
    const covering = added.map(([key, gift]) => [key, { ...gift, covered: own.get(key) }] as const);
    return FormDefaults.#filled(modelRef, new Map([...own, ...covering]));
  }

  static note<Model extends object>(defaultModel: Model, given: Given = new Map()): Model {
    const held = given.size ? plainFieldsOf(defaultModel) : {};
    FormDefaults.#given.set(
      defaultModel,
      new Map([...given].map(([key, gift]) => [key, { ...gift, value: held[key] }] as const)),
    );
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
    const given = new Map<string, Gift>();
    const workedOut = new Set(workedOutFieldsOf(modelRef[FIELD_META]));
    for (const key of Object.keys(modelRef[FIELD_META])) {
      const gift = FormDefaults.#giftOf(defaultModel, key, held[key]);
      const taken = seeded ? FormDefaults.#takenByShell(key, gift) : gift;
      const isNamed = named[key] !== undefined;
      if (isNamed && (!seeded || seeded.includes(key)))
        given.set(key, { giver: seeded ? "seed" : "app", value: named[key] });
      else if (taken) {
        fields[key] = taken.value;
        given.set(key, taken);
      } else if (!isNamed && (gift || workedOut.has(key))) fields[key] = FormDefaults.#ask(modelRef, key, held[key]);
    }
    return { fields, given };
  }

  static formOf(modelRef: ConstantModelRef, defaultModel: object) {
    return immerify(modelRef, FormDefaults.begin(modelRef, defaultModel).fields);
  }

  static #filled(modelRef: ConstantModelRef, given: Given): object {
    const defaultModel = new modelRef() as { set: (fields: object) => object };
    const fields = Object.fromEntries([...given].map(([key, gift]) => [key, gift.value]));
    return FormDefaults.note(defaultModel.set(fields), given);
  }

  static #definedIn(partial: object): Fields {
    return Object.fromEntries(Object.entries(plainFieldsOf(partial)).filter(([, value]) => value !== undefined));
  }

  static #givenIn(partial: object, giver: Giver): Given {
    return new Map(Object.entries(FormDefaults.#definedIn(partial)).map(([key, value]) => [key, { giver, value }]));
  }

  //? One without a note was set by the app itself, so all that it holds counts as given.
  static #giftOf(defaultModel: object, key: string, value: unknown): Gift | undefined {
    const given = FormDefaults.#given.get(defaultModel);
    if (given) return given.get(key);
    return value === undefined ? undefined : { giver: "app", value };
  }

  static #takenByShell(key: string, gift?: Gift): Gift | undefined {
    // A default the app set from a record holds its id, with which the form would edit that record.
    if (key === "id") return undefined;
    const own = gift?.giver === "guest" ? gift.covered : gift;
    return own?.giver === "seed" ? undefined : own;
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
