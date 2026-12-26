import { DateSpoiler } from "./DateSpoiler.fixture";
import { Dice } from "./Dice.fixture";
import type { DrawnCase, DrawnFields, DrawnRead, DrawnRecord, DrawnSort, DrawnStep } from "./drawnCase.fixture";
import { DrawnValues } from "./DrawnValues.fixture";
import { FieldDrawer, type PathTo } from "./FieldDrawer.fixture";
import { QueryDrawer } from "./QueryDrawer.fixture";

/** Draws a table, its rows and what is asked of it, from one number. */
export class CaseDrawer {
  readonly #dice: Dice;
  readonly #fields: DrawnFields;
  readonly #paths: PathTo[];
  readonly #sorts: DrawnSort[];
  readonly #indexes: DrawnCase["indexes"];
  readonly #drawer: FieldDrawer;
  readonly #values: DrawnValues;
  readonly #ids: string[];
  readonly #queries: QueryDrawer;
  readonly #free: string[];

  constructor(seed: number) {
    const dice = new Dice(seed);
    this.#dice = dice;
    this.#drawer = new FieldDrawer(dice);
    this.#fields = this.#drawer.fields();
    this.#paths = FieldDrawer.pathsOf(this.#fields);
    this.#indexes = this.#drawer.indexes(this.#fields, this.#paths);
    this.#sorts = Array.from({ length: dice.upTo(3) }, () => this.#drawer.sort(this.#paths));
    const unique = this.#indexes.filter((index) => index.unique).flatMap((index) => Object.keys(index.fields));
    this.#values = new DrawnValues(dice, new Set(unique));
    const hex = () => Array.from({ length: 24 }, () => dice.upTo(16).toString(16)).join("");
    this.#ids = Array.from({ length: dice.isIn(1, 25) ? 400 : 60 }, hex);
    this.#free = [...this.#ids];
    const covered = this.#indexes.flatMap(({ where }) => (where ? [where] : []));
    this.#queries = new QueryDrawer(dice, this.#values, this.#paths, this.#ids.slice(0, 40), covered);
  }

  case(): DrawnCase {
    const dice = this.#dice;
    const [rows, unique] = [
      this.#ids.length > 60 ? 380 : 4 + dice.upTo(30),
      this.#indexes.some((index) => index.unique),
    ];
    const first = Array.from({ length: rows }, () => this.#record());
    const steps: DrawnStep[] = unique
      ? first.map((record) => ({ do: "create", records: [record] }))
      : [{ do: "create", records: first }];
    const reads: DrawnStep[] = [];
    const later = 8 + dice.upTo(18);
    for (let count = later; count; count--) {
      const step = reads.length && dice.isIn(1, 6) ? dice.of(reads) : this.#step();
      if (["read", "insight", "group", "latestPer"].includes(step.do)) reads.push(step);
      steps.push({ ...step, ...(dice.isIn(1, 2) ? { after: dice.of([1, 1000]) } : {}) });
    }
    const numbers = Object.keys(this.#fields).filter((name) => this.#isNumber(name));
    const insight = Array.from({ length: dice.upTo(3) }, () => {
      const query = this.#queries.query({}, 3);
      const where = "where" in query && dice.isIn(2, 3) ? query.where.filter(({ path }) => this.#fields[path]) : [];
      return { where, ...(numbers.length && dice.isIn(1, 2) ? { sum: dice.of(numbers) } : {}) };
    });
    const instances = dice.isIn(1, 3) ? { instances: true as const } : {};
    const dates = new DateSpoiler(dice, this.#fields);
    for (const [idx, step] of steps.entries())
      if (dice.isIn(1, 6)) steps[idx] = idx < steps.length - later ? dates.text(step) : dates.any(step);
    return { fields: this.#fields, indexes: this.#indexes, sorts: this.#sorts, insight, ...instances, steps };
  }

  #isNumber(name: string) {
    const { kind, many } = this.#fields[name] ?? {};
    return !many && (kind === "Int" || kind === "Float");
  }

  #record(): DrawnRecord {
    const dice = this.#dice;
    const id = dice.isIn(1, 60) ? dice.of(this.#ids) : (this.#free.shift() ?? dice.of(this.#ids));
    return {
      id,
      ...(dice.isIn(4, 5) ? { createdAt: 1.7e12 + dice.upTo(6) * 1000 } : {}),
      ...(dice.isIn(1, 3) ? { updatedAt: 1.7e12 + dice.upTo(6) * 1000 } : {}),
      doc: this.#values.document(this.#fields),
    };
  }

  #known() {
    return this.#dice.of(this.#ids.slice(0, 30));
  }

  #read(): DrawnRead {
    const dice = this.#dice;
    const search = dice.maybe(1, 4, () => this.#queries.search());
    const withRemoved = !search && dice.isIn(1, 6) ? ({ withRemoved: true } as const) : {};
    const sort =
      search || dice.isIn(4, 5)
        ? this.#sorts.length && dice.isIn(1, 2)
          ? dice.of(this.#sorts)
          : this.#drawer.sort(this.#paths)
        : undefined;
    return {
      do: "read",
      query: search ?? this.#queries.query(withRemoved),
      ...withRemoved,
      ...(sort ? { sort } : {}),
      ...(dice.isIn(1, 3) ? { skip: dice.of([0, 1, 3, 10, 120]) } : {}),
      ...(dice.isIn(1, 2) ? { limit: dice.of([0, 1, 2, 5, 20, 100]) } : {}),
      ...(dice.isIn(1, 4) ? { select: dice.pick(Object.keys(this.#fields), 1, 3) } : {}),
    };
  }

  #step(): DrawnStep {
    const dice = this.#dice;
    const query = () => this.#queries.query();
    const touch = () => (dice.isIn(1, 6) ? ({ touch: false } as const) : {});
    const makers: (readonly [number, () => DrawnStep])[] = [
      [12, () => this.#read()],
      [3, () => ({ do: "insight", query: query() })],
      [3, () => this.#group()],
      [2, () => this.#latestPer()],
      [2, () => ({ do: "create", records: Array.from({ length: 1 + dice.upTo(3) }, () => this.#record()) })],
      [3, () => ({ do: "save", id: this.#known(), patch: this.#patch(), ...touch() })],
      [2, () => ({ do: "remove", id: this.#known() })],
      [6, () => this.#update()],
      [1, () => ({ do: "removeOne", query: query() })],
      [1, () => ({ do: "removeMany", query: query(), ...(dice.isIn(1, 3) ? { batches: true as const } : {}) })],
      [
        1,
        () => ({
          do: "purge",
          query: this.#queries.query({ withRemoved: true }),
          ...(dice.isIn(1, 2) ? { limit: dice.of([1, 3]) } : {}),
        }),
      ],
      [3, () => this.#upsertById()],
      [1, () => ({ do: "bulkWrite", operations: Array.from({ length: 1 + dice.upTo(3) }, () => this.#operation()) })],
      [1, () => this.#transaction()],
    ];
    return dice.weighed(makers)();
  }

  #patch() {
    const whole = this.#values.document(this.#fields);
    const kept = this.#dice.pick(Object.keys(whole), 1, 2);
    return Object.fromEntries(Object.entries(whole).filter(([name]) => kept.includes(name)));
  }

  #operation() {
    const isUpsert = this.#dice.isIn(1, 2);
    const query = isUpsert ? this.#queries.key() : this.#queries.query();
    return { query, update: this.#queries.changes({ isUpsert }), ...(isUpsert ? { upsert: true as const } : {}) };
  }

  #update(): DrawnStep {
    const dice = this.#dice;
    const touch = dice.isIn(1, 6) ? ({ touch: false } as const) : {};
    if (dice.isIn(1, 3)) return { do: "updateOne", ...this.#operation(), ...touch };
    const withRemoved = dice.isIn(1, 5) ? ({ withRemoved: true } as const) : {};
    const [query, update] = [this.#queries.query(withRemoved), this.#queries.changes(withRemoved)];
    if (dice.isIn(1, 3)) return { do: "updateOne", query, update, ...withRemoved, ...touch };
    const batches = dice.isIn(1, 4) ? ({ batches: true } as const) : {};
    return { do: "updateMany", query, update, ...withRemoved, ...touch, ...batches };
  }

  #upsertById(): DrawnStep {
    const dice = this.#dice;
    const { doc, ...stamps } = this.#record();
    return {
      do: "upsertById",
      record: { ...stamps, id: dice.isIn(3, 4) ? this.#known() : stamps.id, doc },
      ...(dice.isIn(1, 2) ? { where: this.#queries.query() } : {}),
      ...(dice.isIn(1, 3) ? { withRemoved: true } : {}),
      ...(dice.isIn(1, 2) ? { preserveTimestamps: true } : {}),
    };
  }

  #group(): DrawnStep {
    const dice = this.#dice;
    const tops = Object.entries(this.#fields).filter(([, { many, kind }]) => !many && kind !== "Object");
    const named = (...kinds: string[]) => tops.filter(([, { kind }]) => kinds.includes(kind)).map(([name]) => name);
    const by = dice.pick(named("String", "Int", "Boolean", "Enum", "Relation", "ID"), 0, 2);
    const dates = ["createdAt", "updatedAt", ...named("Date")];
    return {
      do: "group",
      query: this.#queries.query(),
      ...(by.length ? { by } : {}),
      ...(!by.length || dice.isIn(1, 3) ? { day: dice.of(dates), utcOffset: dice.of([0, 540, -210]) } : {}),
      sum: dice.pick(named("Int", "Float"), 0, 2),
      min: dice.pick([...named("Int", "Float"), ...dates], 0, 2),
      max: dice.pick([...named("Int", "Float"), ...dates], 0, 2),
    };
  }

  #latestPer(): DrawnStep {
    const dice = this.#dice;
    const by = Object.entries(this.#fields).filter(
      ([, { many, kind }]) => !many && ["String", "Int", "Boolean", "Enum", "Relation", "ID"].includes(kind),
    );
    if (!by.length) return this.#read();
    const at = dice.maybe(1, 3, () => "updatedAt");
    return { do: "latestPer", query: this.#queries.query(), by: dice.of(by)[0], ...(at ? { at } : {}) };
  }

  #transaction(): DrawnStep {
    const dice = this.#dice;
    const steps: DrawnStep[] = [];
    while (steps.length < 3) {
      const step = this.#step();
      if (step.do === "transaction" || ("batches" in step && step.batches)) continue;
      steps.push(step);
    }
    return { do: "transaction", steps, ...(dice.isIn(1, 3) ? { fails: true } : {}) };
  }
}
