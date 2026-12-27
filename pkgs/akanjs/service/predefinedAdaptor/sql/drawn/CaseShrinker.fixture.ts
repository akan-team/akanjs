import type { DrawnCase, DrawnCondition, DrawnQuery, DrawnStep } from "./drawnCase.fixture";
import { DrawnPaths } from "./DrawnPaths.fixture";

const listTakers = new Set(["oneOf", "notOneOf", "has"]);
const spare = [
  ...["after", "skip", "limit", "select", "withRemoved", "touch", "batches", "upsert", "preserveTimestamps", "fails"],
  ...["sort", "at", "by", "day", "utcOffset", "sum", "min", "max", "createdAt", "updatedAt", "short", "prefix"],
  ...["unique", "default", "optional", "text", "secret"],
];

const without = <Item>(items: readonly Item[]): Item[][] => {
  const shorter: Item[][] = [];
  for (let size = items.length; size >= 1; size = Math.floor(size / 2))
    for (let at = 0; at < items.length; at += size) shorter.push(items.toSpliced(at, size));
  return shorter;
};
const eachOf = <Item>(items: readonly Item[], smaller: (item: Item) => Item[]): Item[][] =>
  items.flatMap((item, idx) => smaller(item).map((less) => items.with(idx, less)));
const withoutKeys = <Held extends object>(held: Held, keys: readonly string[] = Object.keys(held)): Held[] =>
  keys
    .filter((key) => Object.hasOwn(held, key))
    .map((key) => Object.fromEntries(Object.entries(held).filter(([name]) => name !== key)) as Held);

/** Takes one thing after another away from a case that fails, for as long as it goes on failing. */
export class CaseShrinker {
  readonly #fails: (drawn: DrawnCase) => Promise<boolean>;
  readonly #isOver: () => boolean;

  constructor(fails: (drawn: DrawnCase) => Promise<boolean>, isOver: () => boolean) {
    this.#fails = fails;
    this.#isOver = isOver;
  }

  async smallest(drawn: DrawnCase): Promise<DrawnCase> {
    for (const smaller of CaseShrinker.#cases(drawn)) {
      if (this.#isOver()) return drawn;
      if (CaseShrinker.#isWhole(smaller) && (await this.#fails(smaller))) return await this.smallest(smaller);
    }
    return drawn;
  }

  static #isWhole({ fields, ...rest }: DrawnCase) {
    let isWhole = true;
    const see = (path: string) => {
      isWhole &&= !!DrawnPaths.fieldOf(path, fields);
    };
    JSON.stringify(rest, (key, value) => {
      if (["path", "day", "at"].includes(key) && typeof value === "string") see(value);
      if (key === "sort") for (const [path] of value) see(path);
      if (key === "sorts") for (const [path] of value.flat()) see(path);
      if (["by", "sum", "min", "max", "select"].includes(key) && typeof value === "object")
        for (const path of value) see(path);
      if (["by", "sum"].includes(key) && typeof value === "string") see(value);
      if (key === "where" && Array.isArray(value)) isWhole &&= CaseShrinker.#isOneObject(value);
      if (key === "indexes") for (const index of value) for (const path of Object.keys(index.fields)) see(path);
      if (key === "doc" || key === "patch") {
        for (const path of Object.keys(value)) see(path);
        return undefined;
      }
      return key === "value" ? undefined : value;
    });
    return isWhole;
  }

  /** Two conditions on one path make one object only as `{ gte: 1, lt: 5 }`. */
  static #isOneObject(where: DrawnCondition[]) {
    return where.every(({ path, short }) => short || where.filter((other) => other.path === path).length === 1);
  }

  static *#cases(drawn: DrawnCase): Generator<DrawnCase> {
    const { fields, indexes, sorts, insight, steps } = drawn;
    for (const less of without(steps)) yield { ...drawn, steps: less };
    if (drawn.instances) yield { ...drawn, instances: undefined };
    for (const less of without(indexes)) yield { ...drawn, indexes: less };
    for (const less of without(sorts)) yield { ...drawn, sorts: less };
    for (const less of without(insight)) yield { ...drawn, insight: less };
    for (const less of withoutKeys(fields))
      yield { ...drawn, fields: less, steps: CaseShrinker.#inFields(steps, less) };
    for (const less of eachOf(steps, CaseShrinker.#steps)) yield { ...drawn, steps: less };
    for (const less of eachOf(indexes, (index) => [
      ...withoutKeys(index, [...spare, "where"]),
      ...(Object.keys(index.fields).length > 1
        ? withoutKeys(index.fields).map((left) => ({ ...index, fields: left }))
        : []),
    ]))
      yield { ...drawn, indexes: less };
    for (const less of eachOf(insight, (each) => [
      ...withoutKeys(each, spare),
      ...without(each.where).map((where) => ({ ...each, where })),
    ]))
      yield { ...drawn, insight: less };
    for (const [name, field] of Object.entries(fields))
      for (const less of withoutKeys(field, spare)) yield { ...drawn, fields: { ...fields, [name]: less } };
  }

  static #inFields(steps: DrawnStep[], fields: DrawnCase["fields"]): DrawnStep[] {
    return JSON.parse(
      JSON.stringify(steps, (key, value) =>
        key === "doc" || key === "patch"
          ? Object.fromEntries(Object.entries(value).filter(([name]) => Object.hasOwn(fields, name)))
          : value,
      ),
    );
  }

  static #steps(step: DrawnStep): DrawnStep[] {
    const less: DrawnStep[] = withoutKeys(step, spare);
    if ("query" in step) less.push(...CaseShrinker.#queries(step.query).map((query) => ({ ...step, query })));
    if ("sort" in step && step.sort) less.push(...without(step.sort).map((sort) => ({ ...step, sort })));
    if ("update" in step) less.push(...without(step.update).map((update) => ({ ...step, update })));
    if (step.do === "create") {
      less.push(...without(step.records).map((records) => ({ ...step, records })));
      const smaller = eachOf(step.records, (record) => [
        ...withoutKeys(record, spare),
        ...withoutKeys(record.doc).map((doc) => ({ ...record, doc })),
      ]);
      less.push(...smaller.map((records) => ({ ...step, records })));
    }
    if (step.do === "save") less.push(...withoutKeys(step.patch).map((patch) => ({ ...step, patch })));
    if (step.do === "upsertById") {
      const { record, where } = step;
      less.push(...withoutKeys(record, spare).map((smaller) => ({ ...step, record: smaller })));
      less.push(...withoutKeys(record.doc).map((doc) => ({ ...step, record: { ...record, doc } })));
      if (where) less.push(...CaseShrinker.#queries(where).map((smaller) => ({ ...step, where: smaller })));
    }
    if (step.do === "transaction") {
      less.push(...step.steps, ...without(step.steps).map((steps) => ({ ...step, steps })));
      less.push(...eachOf(step.steps, CaseShrinker.#steps).map((steps) => ({ ...step, steps })));
    }
    if (step.do === "bulkWrite") {
      less.push(...step.operations.map((operation) => ({ do: "updateOne" as const, ...operation })));
      less.push(...without(step.operations).map((operations) => ({ ...step, operations })));
      const smaller = eachOf(step.operations, (operation) => [
        ...CaseShrinker.#queries(operation.query).map((query) => ({ ...operation, query })),
        ...without(operation.update).map((update) => ({ ...operation, update })),
      ]);
      less.push(...smaller.map((operations) => ({ ...step, operations })));
    }
    return less;
  }

  static #queries(query: DrawnQuery): DrawnQuery[] {
    if ("not" in query) return [query.not, ...CaseShrinker.#queries(query.not).map((not) => ({ not }))];
    if ("search" in query) return withoutKeys(query, spare);
    if ("where" in query) {
      const smaller = eachOf(query.where, CaseShrinker.#conditions);
      return [...without(query.where), ...smaller].map((where) => ({ where }));
    }
    const isAll = "all" in query;
    const parts = isAll ? query.all : query.any;
    const less = [...without(parts), ...eachOf(parts, CaseShrinker.#queries)].filter((each) => each.length);
    return [...parts, ...less.map((each) => (isAll ? { all: each } : { any: each }))];
  }

  static #conditions(condition: DrawnCondition): DrawnCondition[] {
    const { op, value } = condition;
    const lists =
      listTakers.has(op) && Array.isArray(value) ? without(value).map((less) => ({ ...condition, value: less })) : [];
    return [...withoutKeys(condition, ["short"]), ...lists];
  }
}
