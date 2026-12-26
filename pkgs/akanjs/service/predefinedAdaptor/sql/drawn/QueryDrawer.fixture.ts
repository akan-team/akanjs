import type { Dice } from "./Dice.fixture";
import type { DrawnChange, DrawnCondition, DrawnField, DrawnOperator, DrawnQuery, Plain } from "./drawnCase.fixture";
import type { DrawnValues } from "./DrawnValues.fixture";
import type { PathTo } from "./FieldDrawer.fixture";

const comparable = new Set(["String", "Int", "Float", "Date"]);
const ranges = ["gt", "gte", "lt", "lte"] as const;

export class QueryDrawer {
  readonly #dice: Dice;
  readonly #values: DrawnValues;
  readonly #paths: PathTo[];
  readonly #ids: readonly string[];
  readonly #hasText: boolean;
  /** The conditions of the indexes over some of the rows, which a query has to repeat for one to serve it. */
  readonly #covered: DrawnCondition[][];

  constructor(dice: Dice, values: DrawnValues, paths: PathTo[], ids: readonly string[], covered: DrawnCondition[][]) {
    this.#dice = dice;
    this.#values = values;
    this.#paths = paths;
    this.#ids = ids;
    this.#covered = covered;
    this.#hasText = paths.some(({ field }) => field.text);
  }

  query(reach: { withRemoved?: true } = {}, depth = 0): DrawnQuery {
    const dice = this.#dice;
    if (!depth && dice.isIn(1, 12)) return { where: [] };
    if (!depth && this.#covered.length && dice.isIn(1, 5))
      return { all: [{ where: dice.of(this.#covered) }, this.query(reach, 1)] };
    const roll = depth > 2 ? 0 : dice.upTo(10);
    if (roll < 5) return { where: this.#conditions(reach) };
    if (roll < 9) {
      const parts = Array.from({ length: 1 + dice.upTo(3) }, () => this.query(reach, depth + 1));
      return dice.isIn(1, 2) ? { all: parts } : { any: parts };
    }
    return { not: this.query(reach, depth + 1) };
  }

  /** A query with a text search in it, which takes no place under `any` or `not`. */
  search(): DrawnQuery | undefined {
    const dice = this.#dice;
    if (!this.#hasText) return undefined;
    const search = dice.of(["red", "blue", "re", "Red blue", "green red", "bluef", " ", "nothing"]);
    const found = { search, ...(dice.isIn(1, 2) ? { prefix: true as const } : {}) };
    return dice.isIn(1, 2) ? found : { all: [found, this.query({}, 1)] };
  }

  #conditions(reach: { withRemoved?: true }): DrawnCondition[] {
    const dice = this.#dice;
    const drawn = Array.from(
      {
        length: dice.weighed([
          [5, 1],
          [3, 2],
          [1, 3],
        ] as const),
      },
      () => this.#condition(reach),
    );
    return drawn.filter(([{ path }], idx) => drawn.findIndex(([other]) => other.path === path) === idx).flat();
  }

  /** One condition, or two on one path that make one object: `{ gte: 1, lt: 5 }`. */
  #condition({ withRemoved }: { withRemoved?: true }): [DrawnCondition, ...DrawnCondition[]] {
    const dice = this.#dice;
    if (withRemoved && dice.isIn(1, 5))
      return [
        {
          path: "removedAt",
          ...dice.of([{ op: "exists" }, { op: "is", value: null }, { op: "gt", value: 0 }] as const),
        },
      ];
    if (dice.isIn(1, 8)) return [this.#identity()];
    if (dice.isIn(1, 8)) return [this.#stamped()];
    const { path, field } = dice.of(this.#paths);
    if (dice.isIn(1, 10)) return [this.#spelled(path, dice.of(["empty", "exists", "missing"]))];
    if (field.many === "list") return [this.#ofList(path, field)];
    const value = () => this.#values.value(field, path);
    if (!field.many && comparable.has(field.kind) && dice.isIn(1, 2)) return this.#range(path, field, value);
    return [
      dice.of([
        () => ({ path, op: "is" as const, value: dice.isIn(1, 8) ? null : value() }),
        () => this.#spelled(path, dice.of(["eq", "ne", "ne"]), dice.isIn(1, 8) ? null : value()),
        () => this.#spelled(path, "oneOf", this.#listed(value)),
        () => this.#spelled(path, "notOneOf", this.#barred(value)),
      ])(),
    ];
  }

  #identity(): DrawnCondition {
    const dice = this.#dice;
    const some = dice.some(this.#ids, 0, 4);
    return dice.of([
      { path: "id", op: "is" as const, value: dice.of(this.#ids) },
      this.#spelled("id", dice.of(["oneOf", "oneOf", "notOneOf"]), some),
    ]);
  }

  #stamped(): DrawnCondition {
    const dice = this.#dice;
    const path = dice.of(["createdAt", "createdAt", "updatedAt"]);
    return this.#spelled(path, dice.of([...ranges, "eq", "ne"]), 1.7e12 + dice.upTo(6) * 1000);
  }

  #range(path: string, field: DrawnField, value: () => Plain): [DrawnCondition, ...DrawnCondition[]] {
    const dice = this.#dice;
    if (field.kind === "String" && dice.isIn(1, 3))
      return [this.#spelled(path, "contains", dice.of(["a", "A", "B", "%", "_", "\\", "é", "글", "", "D B", '"']))];
    if (dice.isIn(1, 4)) return [this.#spelled(path, "between", [value(), value()])];
    if (dice.isIn(1, 4))
      return [
        { path, op: dice.of(["gt", "gte"]), value: value(), short: true },
        { path, op: dice.of(["lt", "lte"]), value: value(), short: true },
      ];
    return [this.#spelled(path, dice.of(ranges), value())];
  }

  #ofList(path: string, field: DrawnField): DrawnCondition {
    const dice = this.#dice;
    const one = () => this.#values.single(field);
    const whole = () => Array.from({ length: dice.upTo(3) }, one);
    //? A single value is refused for a list inside an object, which only `q.has` looks into.
    if (path.includes("."))
      return dice.of([
        () => this.#spelled(path, "has", dice.isIn(1, 2) ? one() : [one(), one()]),
        () => this.#spelled(path, dice.of(["eq", "ne"]), dice.isIn(1, 5) ? null : whole()),
      ])();
    return dice.of([
      () => ({ path, op: "is" as const, value: one() }),
      () => ({ path, op: "is" as const, value: whole() }),
      () => this.#spelled(path, "has", one()),
      () => this.#spelled(path, "has", [one(), one()]),
      () => this.#spelled(path, "oneOf", this.#listed(one)),
      () => this.#spelled(path, "notOneOf", this.#barred(one)),
      () => this.#spelled(path, dice.of(["eq", "ne"]), dice.isIn(1, 2) ? one() : whole()),
      () => this.#spelled(path, dice.of(["eq", "ne"]), null),
    ])();
  }

  /** Now and then as long as a list that is given to the database in another way. */
  #listed(value: () => Plain): Plain[] {
    if (this.#dice.isIn(1, 20)) return Array.from({ length: this.#dice.of([17, 25, 210]) }, value);
    return Array.from({ length: this.#dice.upTo(4) }, () => (this.#dice.isIn(1, 6) ? null : value()));
  }

  /** One that holds nothing but nulls is refused. */
  #barred(value: () => Plain): Plain[] {
    const listed = this.#listed(value);
    return listed.every((each) => each === null) ? [] : listed;
  }

  #spelled(path: string, op: DrawnOperator, value?: Plain): DrawnCondition {
    return {
      path,
      op,
      ...(value === undefined ? {} : { value }),
      ...(this.#dice.isIn(1, 4) ? { short: true as const } : {}),
    };
  }

  key(): DrawnQuery {
    const dice = this.#dice;
    const single = this.#paths.filter(({ path, field, isPlace }) => !isPlace && !field.many && !path.includes("."));
    const conditions = dice.pick(single, 1, 2).map(({ path, field }) => {
      const op = dice.of(["is", "eq"] as const);
      return { path, op, value: this.#values.value(field, path) };
    });
    if (dice.isIn(1, 6)) conditions.push({ path: "id", op: "is", value: dice.of(this.#ids) });
    return dice.isIn(1, 3) ? { all: conditions.map((condition) => ({ where: [condition] })) } : { where: conditions };
  }

  /** Changes of different fields, so that no two of them write one value. */
  changes({ withRemoved, isUpsert }: { withRemoved?: true; isUpsert?: boolean } = {}): DrawnChange[] {
    const dice = this.#dice;
    const writable = this.#paths.filter(({ isPlace }) => !isPlace);
    const tops = [...new Set(writable.map(({ path }) => path.split(".")[0] ?? path))];
    const changes = dice.pick(tops, 1, 3).map((top) => {
      const to = dice.of(writable.filter(({ path }) => path === top || path.startsWith(`${top}.`)));
      const change = this.#change(to);
      return isUpsert && change.value !== undefined && dice.isIn(1, 4)
        ? { ...change, op: "setOnInsert" as const, value: this.#values.value(to.field, to.path) }
        : change;
    });
    if (withRemoved && dice.isIn(1, 3)) changes.push({ path: "removedAt", op: "is", value: null });
    return changes;
  }

  #change({ path, field }: PathTo): DrawnChange {
    const dice = this.#dice;
    const [isNumber, isDate] = [field.kind === "Int" || field.kind === "Float", field.kind === "Date"];
    const mayBeEmpty = field.optional || field.secret;
    //? Neither a relation nor a Map has a value to stand in for it, so a required one is never taken away.
    const isKept = (field.many === "map" || (field.kind === "Relation" && !field.many)) && !mayBeEmpty;
    if (dice.isIn(1, 7) && !isKept) return { path, op: "unset" };
    if (dice.isIn(1, 10)) return { path, op: dice.of(["is", "set"]), value: null };
    if (field.many === "list" && dice.isIn(2, 3)) {
      return { path, op: dice.of(["push", "pull", "addToSet"]), value: this.#values.single(field) };
    }
    if (!field.many && isNumber && dice.isIn(1, 2))
      return dice.of([
        { path, op: "inc" as const, value: field.kind === "Int" ? dice.of([1, 5, -3]) : dice.of([0.1, 1, -0.5]) },
        { path, op: "mul" as const, value: field.kind === "Int" ? dice.of([2, -1, 0]) : dice.of([0.5, 3, -1.1]) },
      ]);
    if (!field.many && (isNumber || isDate) && dice.isIn(1, 2))
      return { path, op: dice.of(["min", "max"]), value: this.#values.value(field, path) };
    return { path, op: dice.of(["is", "set"]), value: this.#values.value(field, path) };
  }
}
