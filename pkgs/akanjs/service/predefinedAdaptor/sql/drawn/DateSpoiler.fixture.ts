import type { Dice } from "./Dice.fixture";
import type { DrawnField, DrawnFields, DrawnStep, Plain, PlainObject } from "./drawnCase.fixture";
import { DrawnPaths } from "./DrawnPaths.fixture";
import { isObject } from "./ReferenceValues.fixture";

type Place = { at: number; put: (value: Plain) => void };

/** Puts something else where a step writes a date, as an app may: the text of that date, or what names none. */
export class DateSpoiler {
  static readonly invalidDate = "Invalid Date";
  static readonly #unusable = ["someday", "", DateSpoiler.invalidDate];
  static readonly #dateless = new Set(["unset", "pull"]);
  readonly #dice: Dice;
  readonly #fields: DrawnFields;

  constructor(dice: Dice, fields: DrawnFields) {
    this.#dice = dice;
    this.#fields = fields;
  }

  text(step: DrawnStep): DrawnStep {
    return this.#spoiled(step, (at) => new Date(at).toISOString());
  }

  any(step: DrawnStep): DrawnStep {
    if (this.#dice.isIn(1, 2)) return this.text(step);
    return this.#spoiled(step, () => this.#dice.of(DateSpoiler.#unusable));
  }

  #spoiled(step: DrawnStep, valueOf: (at: number) => Plain): DrawnStep {
    const spoiled = structuredClone(step);
    const places = this.#places(spoiled);
    if (!places.length) return step;
    const { at, put } = this.#dice.of(places);
    put(valueOf(at));
    return spoiled;
  }

  #places(step: DrawnStep): Place[] {
    if (step.do === "transaction") return step.steps.flatMap((each) => this.#places(each));
    if (step.do === "create") return step.records.flatMap(({ doc }) => this.#inObject(doc, this.#fields));
    if (step.do === "upsertById") return this.#inObject(step.record.doc, this.#fields);
    if (step.do === "save") return this.#inObject(step.patch, this.#fields);
    const updates = step.do === "bulkWrite" ? step.operations.map(({ update }) => update) : [];
    if (step.do === "updateOne" || step.do === "updateMany") updates.push(step.update);
    return updates.flat().flatMap((change) => {
      if (DateSpoiler.#dateless.has(change.op) || change.value === undefined) return [];
      return this.#inValue(change.value, DrawnPaths.fieldOf(change.path, this.#fields), (value) => {
        change.value = value;
      });
    });
  }

  #inObject(object: PlainObject, fields: DrawnFields): Place[] {
    return Object.entries(object).flatMap(([key, each]) =>
      this.#inValue(each, fields[key], (value) => {
        object[key] = value;
      }),
    );
  }

  #inValue(value: Plain, field: DrawnField | undefined, put: Place["put"]): Place[] {
    if (!field || value === null) return [];
    const each = { ...field, many: undefined };
    if (Array.isArray(value))
      return value.flatMap((item, idx) =>
        this.#inValue(item, each, (put) => {
          value[idx] = put;
        }),
      );
    if (field.many === "map" && isObject(value))
      return this.#inObject(value, Object.fromEntries(Object.keys(value).map((key) => [key, each])));
    if (field.fields && isObject(value)) return this.#inObject(value, field.fields);
    return field.kind === "Date" && typeof value === "number" ? [{ at: value, put }] : [];
  }
}
