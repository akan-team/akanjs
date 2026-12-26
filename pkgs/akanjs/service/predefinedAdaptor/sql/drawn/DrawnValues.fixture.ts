import type { Dice } from "./Dice.fixture";
import type { DrawnField, DrawnFields, DrawnKind, Plain, PlainObject } from "./drawnCase.fixture";

const hexIds = ["0", "3", "a", "f"].map((digit) => digit.repeat(24));
const values: Record<Exclude<DrawnKind, "Object">, Plain[]> = {
  String: [
    "a",
    "A",
    "b",
    "red",
    "red blue",
    "é",
    "É",
    "100%",
    "a_b",
    "a\\b",
    "5",
    "10",
    "한글",
    "😀",
    "\uffee",
    "",
    "null",
    `a'b"`,
  ],
  Int: [0, 1, -1, 2, 5, 10, 1000, -5],
  Float: [0, 0.1, 0.1 + 0.2, 0.5, 1.5, -2.25, 1e-7, 1, 123456.789],
  Boolean: [true, false],
  Date: [0, 1000, 5000, -1000, 1.7e12, 1.7e12 + 1],
  ID: hexIds,
  Enum: ["low", "mid", "high"],
  Relation: hexIds,
};
const words = ["red", "blue", "green", "redder", "red blue", "Blue, green!", "x red", "bluefish"];
export const mapKeys = ["x", "y", "0", "a.b", "é", "x y", `q"t`, "$", "[0]"];

/** Draws values few enough that rows share them, and awkward enough that a database may tell them apart its own way. */
export class DrawnValues {
  readonly #dice: Dice;
  /** Fields of a unique index: values few rows share. */
  readonly #wide: ReadonlySet<string>;
  readonly #objects = new Map<DrawnFields, PlainObject[]>();

  constructor(dice: Dice, wide: ReadonlySet<string>) {
    this.#dice = dice;
    this.#wide = wide;
  }

  single(field: DrawnField, name = ""): Plain {
    const dice = this.#dice;
    if (field.kind === "Object") return this.object(field.fields ?? {});
    if (this.#wide.has(name) && field.kind !== "Boolean") {
      const number = dice.upTo(200);
      if (field.kind === "String") return `u${number}`;
      if (field.kind === "Int" || field.kind === "Date") return number;
    }
    return dice.of(field.text ? words : values[field.kind]);
  }

  value(field: DrawnField, name = ""): Plain {
    const dice = this.#dice;
    if (field.many === "list") return Array.from({ length: dice.upTo(4) }, () => this.single(field));
    if (field.many === "map")
      return Object.fromEntries(
        dice
          .pick(field.kind === "Object" ? mapKeys.filter((key) => !key.includes(".")) : mapKeys, 0, 3)
          .map((key) => [key, this.single(field)]),
      );
    return this.single(field, name);
  }

  /** An embedded value: often one drawn before, its keys in another order, or no two would be the same. */
  object(fields: DrawnFields): PlainObject {
    const known = this.#objects.get(fields) ?? [];
    if (known.length && this.#dice.isIn(1, 2)) {
      const entries = Object.entries(this.#dice.of(known));
      return structuredClone(Object.fromEntries(this.#dice.pick(entries, entries.length, entries.length)));
    }
    const drawn = this.#newObject(fields);
    if (known.length < 3) this.#objects.set(fields, [...known, drawn]);
    return drawn;
  }

  #newObject(fields: DrawnFields): PlainObject {
    const isWhole = this.#dice.isIn(4, 5);
    return Object.fromEntries(
      Object.entries(fields).flatMap(([name, field]) => {
        if (!isWhole && this.#dice.isIn(1, 2)) return [];
        return [[name, field.optional && this.#dice.isIn(1, 3) ? null : this.value(field)]];
      }),
    );
  }

  document(fields: DrawnFields): PlainObject {
    const doc: PlainObject = {};
    for (const [name, field] of Object.entries(fields)) {
      const isFilled = field.optional || field.secret || field.default !== undefined || field.many === "list";
      const roll = isFilled ? this.#dice.upTo(5) : 2;
      if (roll === 0) continue;
      doc[name] = roll === 1 && (field.optional || field.secret) ? null : this.value(field, name);
    }
    return doc;
  }
}
