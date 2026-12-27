import type { Dice } from "./Dice.fixture";
import type { DrawnCondition, DrawnField, DrawnFields, DrawnIndex, DrawnKind, DrawnSort } from "./drawnCase.fixture";
import { DrawnValues, mapKeys } from "./DrawnValues.fixture";
import { ReferenceValues } from "./ReferenceValues.fixture";

//? Some of these are names the SQL uses for something else beside the document.
const names = [
  ...["title", "status", "kind", "value", "key", "type", "order", "group", "text", "rowid"],
  ...["name", "json", "path", "index", "op", "score", "day", "queries", "B", "x1"],
];
const insideNames = ["city", "floor", "value", "at", "id", "key"];

export interface PathTo {
  path: string;
  field: DrawnField;
  /** Below a list, where a filter reads and no write goes. */
  isPlace?: true;
}

export class FieldDrawer {
  readonly #dice: Dice;
  readonly #values: DrawnValues;

  constructor(dice: Dice) {
    this.#dice = dice;
    this.#values = new DrawnValues(dice, new Set());
  }

  fields(): DrawnFields {
    const dice = this.#dice;
    return Object.fromEntries(dice.pick(names, 2, 6).map((name) => [name, this.#field()]));
  }

  #field(): DrawnField {
    const dice = this.#dice;
    const kind = dice.weighed<DrawnKind>([
      ...([
        [6, "String"],
        [5, "Int"],
        [2, "Float"],
        [2, "Boolean"],
        [3, "Date"],
      ] as const),
      ...([
        [1, "ID"],
        [2, "Enum"],
        [1, "Relation"],
        [3, "Object"],
      ] as const),
    ]);
    const many = dice.weighed<DrawnField["many"]>([
      [6, undefined],
      [kind === "Object" ? 5 : kind === "Boolean" || kind === "Float" ? 0 : 2, "list"],
      [["String", "Int", "Date", "Object"].includes(kind) ? 1 : 0, "map"],
    ]);
    const field: DrawnField = {
      kind,
      ...(many ? { many } : {}),
      ...(kind === "Object" ? { fields: this.#inside(0) } : {}),
    };
    if (dice.isIn(1, 14)) return { ...field, secret: true };
    if (dice.isIn(4, 9)) field.optional = true;
    if (dice.isIn(1, 4) && kind !== "Relation" && many !== "map")
      field.default = ReferenceValues.written(this.#values.value(field), field);
    if (kind === "String" && many !== "map" && dice.isIn(1, 4))
      field.text = dice.of(["title", "desc", "tag", "filter"]);
    return field;
  }

  #inside(depth: number): DrawnFields {
    const dice = this.#dice;
    return Object.fromEntries(
      dice.pick(insideNames, 1, 3).map((name) => {
        const kind = dice.of<DrawnKind>([
          "String",
          "Int",
          "Date",
          "Boolean",
          "Float",
          ...(depth ? [] : ["Object" as const]),
        ]);
        const field: DrawnField = { kind, ...(kind === "Object" ? { fields: this.#inside(depth + 1) } : {}) };
        if (kind === "String" && dice.isIn(1, 3)) field.many = "list";
        const isOptional = dice.isIn(1, 2);
        if (isOptional) field.optional = true;
        else if (dice.isIn(1, 2) && kind !== "Object") field.default = this.#values.value(field);
        return [name, field];
      }),
    );
  }

  static pathsOf(fields: DrawnFields): PathTo[] {
    return Object.entries(fields).flatMap(([name, field]) => FieldDrawer.#pathsFrom(name, field));
  }

  static #pathsFrom(path: string, field: DrawnField): PathTo[] {
    const { many, secret: _secret, ...one } = field;
    const inside = (at: string) => (field.fields ? FieldDrawer.#pathsUnder(at, field.fields) : []);
    if (!many) return [{ path, field }, ...inside(path)];
    if (many === "list")
      return [
        { path, field },
        ...[0, 2].flatMap((place) =>
          [{ path: `${path}.${place}`, field: one }, ...inside(`${path}.${place}`)].map((to) => ({
            ...to,
            isPlace: true as const,
          })),
        ),
      ];
    const keys = field.kind === "Object" ? ["x", "0"] : mapKeys;
    return [
      { path, field },
      ...keys.flatMap((key) => [
        { path: `${path}.${key}`, field: { ...one, optional: true as const } },
        ...inside(`${path}.${key}`),
      ]),
    ];
  }

  static #pathsUnder(at: string, fields: DrawnFields): PathTo[] {
    return Object.entries(fields).flatMap(([name, field]) => FieldDrawer.#pathsFrom(`${at}.${name}`, field));
  }

  static sortable(paths: PathTo[]) {
    return paths
      .filter(({ field, isPlace }) => !field.many && field.kind !== "Object" && !isPlace)
      .map(({ path }) => path);
  }

  sort(paths: PathTo[]): DrawnSort {
    const dice = this.#dice;
    const keys = [...FieldDrawer.sortable(paths), "createdAt", "createdAt", "updatedAt", "id"];
    return [...new Set(dice.some(keys, 1, 3))].map((path) => [path, dice.of([1, -1] as const)]);
  }

  indexes(fields: DrawnFields, paths: PathTo[]): DrawnIndex[] {
    const dice = this.#dice;
    const lists = Object.entries(fields).filter(([, { many, kind }]) => many === "list" && kind !== "Object");
    return Array.from({ length: dice.upTo(4) }, () => {
      const where = this.#coveredRows(paths);
      const single = Object.keys(fields).filter((name) => FieldDrawer.#canBeUnique(fields[name]));
      if (single.length && dice.isIn(1, 6))
        return { fields: Object.fromEntries(dice.pick(single, 1, 2).map((name) => [name, 1])), unique: true, ...where };
      const keys = [
        ...(dice.isIn(1, 2) ? ["removedAt"] : []),
        ...dice.pick(FieldDrawer.sortable(paths), 0, 2),
        ...(lists.length && dice.isIn(1, 3) ? [dice.of(lists)[0]] : []),
        ...dice.pick(["createdAt", "updatedAt", "id"], 0, 1),
      ];
      if (!keys.some((key) => key !== "removedAt")) keys.push("createdAt");
      return { fields: Object.fromEntries(keys.map((key) => [key, dice.of([1, -1] as const)])), ...where };
    });
  }

  #coveredRows(paths: PathTo[]): Pick<DrawnIndex, "where"> {
    const dice = this.#dice;
    if (dice.isIn(2, 3)) return {};
    const live = { path: "removedAt", op: "is" as const, value: null };
    const single = paths.filter(({ field, isPlace }) => !field.many && field.kind !== "Object" && !isPlace);
    if (!single.length || dice.isIn(1, 3)) return { where: [live] };
    const { path, field } = dice.of(single);
    const value = this.#values.value(field);
    const condition = dice.of<DrawnCondition>([
      { path, op: "is", value },
      { path, op: "ne", value: null },
      { path, op: "oneOf", value: [value, this.#values.value(field)] },
      ...(["Int", "Float", "String", "Date"].includes(field.kind) ? [{ path, op: "gte" as const, value }] : []),
    ]);
    return { where: dice.isIn(1, 2) ? [live, condition] : [condition] };
  }

  static #canBeUnique({ kind, many, default: declared, text }: DrawnField) {
    return !many && !text && declared === undefined && ["String", "Int", "Date"].includes(kind);
  }
}
