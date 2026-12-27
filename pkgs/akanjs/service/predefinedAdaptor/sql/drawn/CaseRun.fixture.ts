import { setSystemTime } from "bun:test";
import { dayjs } from "akanjs/base";
import { plainFieldsOf } from "akanjs/common";
import { type DocumentQuery, DocumentQueryEvaluator } from "akanjs/document";
import type { SqlDriver } from "../../../../test/conformance";
import type { SqlDocumentStore } from "../SqlDocumentStore";
import type { FindManyOptions } from "../types";
import type { DrawnCase, DrawnGroup, DrawnQuery, DrawnRead, DrawnRecord, DrawnStep, Plain } from "./drawnCase.fixture";
import { DrawnModel } from "./DrawnModel.fixture";
import { DrawnQueries } from "./DrawnQueries.fixture";
import { NamedDifferences } from "./NamedDifferences.fixture";
import { ReferenceTable, Refusal, type WriteCounts } from "./ReferenceTable.fixture";
import { ReferenceUpdate } from "./ReferenceUpdate.fixture";
import { isObject, type ReferenceRow, ReferenceValues } from "./ReferenceValues.fixture";

export interface Difference {
  step: DrawnStep | null;
  what: string;
  reference: unknown;
  database: unknown;
}

class Parted extends Error {
  readonly difference: Difference;

  constructor(difference: Difference) {
    super(difference.what);
    this.difference = difference;
  }
}

type Outcome = { answer: unknown } | { refused: string; because?: string };
type RecordData = Parameters<SqlDocumentStore["upsertById"]>[0];

const outcomeOf = async (act: () => unknown): Promise<Outcome> => {
  try {
    return { answer: await act() };
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    if (error.message === "base.error.invalidField" && "data" in error)
      return { refused: `invalidField ${(error.data as { field: string }).field}`, because: error.message };
    const code = "code" in error && typeof error.code === "string" ? error.code : "";
    return {
      refused: code && !/^\d|^SQLITE|^ERR/.test(code) ? code : `${code} ${error.message}`,
      because: error.message,
    };
  }
};

/** Runs a case on one database, step by step, and stops at the first answer the reference does not give. */
export class CaseRun {
  static readonly #start = 1_790_000_000_000;
  readonly #driver: SqlDriver;
  readonly #case: DrawnCase;
  readonly #reference: ReferenceTable;
  readonly #model: DrawnModel;
  #opened: Awaited<ReturnType<DrawnModel["open"]>> | null = null;
  #now = CaseRun.#start;

  constructor(driver: SqlDriver, drawn: DrawnCase) {
    this.#driver = driver;
    this.#case = drawn;
    this.#model = new DrawnModel(drawn);
    this.#reference = new ReferenceTable(drawn);
  }

  async run(): Promise<Difference | null> {
    setSystemTime(new Date(this.#now));
    try {
      this.#opened = await this.#model.open(this.#driver);
      const { store } = this.#opened;
      for (const step of this.#case.steps) await this.#take(store, step);
      await store.close();
      return null;
    } catch (error) {
      if (error instanceof Parted) return error.difference;
      throw error;
    } finally {
      setSystemTime();
    }
  }

  async #take(store: SqlDocumentStore, step: DrawnStep, isInside = false): Promise<void> {
    this.#now += step.after ?? 0;
    setSystemTime(new Date(this.#now));
    if (step.do === "read") return await this.#read(store, step);
    if (step.do === "insight") return await this.#insight(store, step.query, step);
    if (step.do === "group") return await this.#group(store, step);
    if (step.do === "latestPer") {
      const { query, by, at } = step;
      const docs = await this.#answered(step, () => store.latestPer(this.#of(query), { by, ...(at ? { at } : {}) }));
      const names = Object.keys(this.#case.fields).filter((name) => !this.#case.fields[name]?.secret);
      const held = docs.map((doc: object) =>
        Object.fromEntries(Object.entries(doc).filter(([name]) => !this.#case.fields[name]?.secret)),
      );
      return this.#compareDocs(step, "latestPer", held, this.#reference.latestPer(query, by, at), names);
    }
    if (step.do === "transaction") return await this.#transaction(store, step);
    const actual = await outcomeOf(() => this.#write(store, step));
    const isEnded = isInside && "refused" in actual && NamedDifferences.endsTransaction(this.#driver.kind);
    const rows = isEnded ? [] : await this.#storedRows(store);
    const expected = await outcomeOf(() => this.#expected(step, actual, new Set(rows.map(({ id }) => id))));
    this.#same(step, "the answer", expected, actual);
    if (isInside && "refused" in actual) throw new Refusal(actual.refused);
    this.#compareRows(step, rows);
  }

  #of(query: DrawnQuery): DocumentQuery {
    return DrawnQueries.of(query, this.#case.fields);
  }

  #data({ id, createdAt, updatedAt, removedAt, doc }: DrawnRecord): RecordData {
    const stamps = Object.entries({ createdAt, updatedAt, removedAt }).filter(([, at]) => at !== undefined);
    return {
      id,
      ...Object.fromEntries(stamps.map(([name, at]) => [name, dayjs(at)])),
      ...DrawnModel.givenAll(doc, this.#case.fields),
    };
  }

  /** The counts a write answers, or nothing for one that answers a document, which is read back from the table. */
  async #write(store: SqlDocumentStore, step: DrawnStep): Promise<unknown> {
    const { fields } = this.#case;
    const counts = ({ matchedCount, modifiedCount, upsertedId = null }: Partial<WriteCounts>) => ({
      matchedCount,
      modifiedCount,
      upsertedId,
    });
    switch (step.do) {
      case "create": {
        const data = step.records.map((record) => this.#data(record));
        return void (data.length === 1 ? await store.create(data[0] ?? {}) : await store.createMany(data));
      }
      case "save":
        return void (await store.update(step.id, DrawnModel.givenAll(step.patch, fields), { touch: step.touch }));
      case "remove":
        return void (await store.remove(step.id));
      case "updateOne":
      case "updateMany": {
        const { do: which, query, update, ...options } = step;
        const changes = DrawnQueries.updateOf(update, fields);
        return counts(await store[`${which}ByQuery`](this.#of(query), changes, options));
      }
      case "removeOne":
        return counts(await store.removeOneByQuery(this.#of(step.query)));
      case "removeMany":
        return counts(await store.removeManyByQuery(this.#of(step.query), { batches: step.batches }));
      case "purge":
        return await store.purgeManyByQuery(this.#of(step.query), { limit: step.limit });
      case "upsertById": {
        const { where, withRemoved, preserveTimestamps } = step;
        const options = { withRemoved, preserveTimestamps, ...(where ? { where: this.#of(where) } : {}) };
        const written = await store.upsertById(this.#data(step.record), options);
        return where ? counts(written) : undefined;
      }
      case "bulkWrite": {
        const operations = step.operations.map(({ query, update, upsert }) => ({
          updateOne: { filter: this.#of(query), update: DrawnQueries.updateOf(update, fields), upsert },
        }));
        return counts(await store.bulkWrite(operations));
      }
      default:
        throw new Error(`${step.do} is no write`);
    }
  }

  #expected(step: DrawnStep, actual: Outcome, there: ReadonlySet<string>): unknown {
    const [reference, now] = [this.#reference, this.#now];
    const seen = "answer" in actual ? (actual.answer as Partial<WriteCounts> | undefined) : undefined;
    const isTaken = "refused" in actual && actual.refused === "duplicateKey";
    const removal = [{ path: "removedAt", op: "is" as const, value: now }];
    const isRemoval = step.do === "removeOne" || step.do === "removeMany";
    if (isRemoval && reference.query.sparesNone(step.query)) throw new Refusal("invalidQuery");
    switch (step.do) {
      case "create":
        return reference.create(step.records, now);
      case "save":
        return reference.save(step.id, step.patch, now, { touch: step.touch });
      case "remove":
        return reference.save(step.id, {}, now, { removes: true });
      case "updateOne":
        return reference.updateOne(step.query, step.update, now, step, seen?.upsertedId ?? null);
      case "updateMany":
        return reference.updateMany(step.query, step.update, now, { ...step, isTaken });
      case "removeOne":
        return reference.updateOne(step.query, removal, now, {}, null);
      case "removeMany":
        return reference.updateMany(step.query, removal, now, {});
      case "purge":
        return reference.purge(step.query, step.limit, (id) => !there.has(id));
      case "upsertById": {
        const counts = reference.upsertById(step, now);
        return step.where ? counts : undefined;
      }
      case "bulkWrite":
        return this.#expectedBulk(step.operations, seen?.upsertedId ?? null, there);
      default:
        throw new Error(`${step.do} is no write`);
    }
  }

  #expectedBulk(
    operations: Extract<DrawnStep, { do: "bulkWrite" }>["operations"],
    first: string | null,
    there: ReadonlySet<string>,
  ): WriteCounts {
    const reference = this.#reference;
    const total: WriteCounts = { matchedCount: 0, modifiedCount: 0, upsertedId: null };
    const named = new Set(operations.map(({ query }) => ReferenceUpdate.compared(query, this.#case.fields).id));
    return reference.atomic(() => {
      for (const { query, update, upsert } of operations) {
        const known = new Set(reference.rows().map(({ id }) => id));
        //? Only the first insert is told by its id; the row of a later one is the one nobody accounts for.
        const inserted = total.upsertedId ? [...there].find((id) => !known.has(id) && !named.has(id)) : first;
        const id = inserted ?? `unseen${known.size}`;
        const result = reference.updateOne(query, update, this.#now, { upsert }, id);
        total.matchedCount += result.matchedCount;
        total.modifiedCount += result.modifiedCount;
        total.upsertedId ??= result.upsertedId;
      }
      return total;
    });
  }

  async #transaction(store: SqlDocumentStore, step: Extract<DrawnStep, { do: "transaction" }>) {
    const undo = this.#reference.snapshot();
    try {
      await this.#driver.database.transaction(async () => {
        for (const each of step.steps) await this.#take(store, each, true);
        if (step.fails) throw new Refusal("the body threw");
      });
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      undo();
    }
    this.#compareRows(step, await this.#storedRows(store));
  }

  async #read(store: SqlDocumentStore, step: DrawnRead) {
    const { query, sort, skip, limit, select, withRemoved } = step;
    const compiled = () => this.#of(query);
    const options = { skip, limit, withRemoved, ...(sort ? { sort: DrawnModel.sortOf(sort) } : {}) };
    const projection = select ? { select: Object.fromEntries(select.map((name) => [name, true])) } : {};
    const matches = this.#reference.query.inOrder(this.#reference.matches(query, withRemoved), sort);
    const page = matches.slice(skip ?? 0, limit ? (skip ?? 0) + limit : undefined);
    const ids = await this.#answered(step, () => store.findIds(compiled(), options));
    this.#same(step, "findIds", { answer: page.map(({ id }) => id) }, { answer: ids });
    this.#same(
      step,
      "count",
      { answer: matches.length },
      {
        answer: await this.#answered(step, () => store.count(compiled(), { withRemoved })),
      },
    );
    const docs = await this.#answered(step, () => store.find(compiled(), { ...options, ...projection }));
    this.#compareDocs(step, "find", docs, page, select);
    await this.#compareAnswer(step, compiled(), options, page);
    this.#compareLive(step, query);
    const one = await this.#answered(step, () => store.exists(compiled(), { withRemoved }));
    if (one === null ? matches.length : !matches.some(({ id }) => id === one))
      this.#part(
        step,
        "exists",
        matches.map(({ id }) => id),
        one,
      );
  }

  async #insight(store: SqlDocumentStore, query: DrawnQuery, step: DrawnStep) {
    const reference = this.#reference;
    const rows = reference.matches(query);
    const answer = await this.#answered(step, () => store.insight(this.#of(query)));
    const numbers = this.#case.insight.map(({ sum, where }, idx) => {
      const counted = rows.filter((row) => reference.query.matches({ where }, row));
      return [`number${idx}`, sum ? reference.sum(sum, counted) : counted.length];
    });
    this.#same(step, "insight", { answer: { count: rows.length, ...Object.fromEntries(numbers) } }, { answer });
  }

  async #group(store: SqlDocumentStore, step: DrawnGroup) {
    const { query, by, day, utcOffset, sum, min, max } = step;
    const options = { by, sum, min, max, ...(day ? { day: { of: day, utcOffset } } : {}) };
    const answer = await this.#answered(step, () => store.group(this.#of(query), options));
    this.#same(step, "group", { answer: this.#reference.group(step) }, { answer });
  }

  /** A read answers: one that is refused parts from the reference, which refuses none that is drawn. */
  async #answered<Answer>(step: DrawnStep, act: () => Promise<Answer>): Promise<Answer> {
    try {
      return await act();
    } catch (error) {
      return this.#part(step, "a refused read", "an answer", String(error));
    }
  }

  /** The list as an endpoint answers it, written straight from the rows where every field of the light model allows. */
  async #compareAnswer(step: DrawnStep, query: DocumentQuery, options: FindManyOptions, rows: ReferenceRow[]) {
    const read = this.#opened?.store.textReader(this.#opened.light);
    const text = read ? await this.#answered(step, () => read(query, options)) : null;
    if (text === null) return;
    const masked = Object.fromEntries(
      Object.entries(this.#case.fields).flatMap(([name, { secret }]) => (secret ? [[name, null]] : [])),
    );
    const answered = rows.map((row) => ({ ...row, doc: { ...row.doc, ...masked } }));
    const expected = this.#expectedDocs(answered, this.#model.light, (at) => new Date(at).toISOString());
    this.#same(step, "the answered list", { answer: expected }, { answer: JSON.parse(text) });
  }

  /** What a live list makes of each row, which it judges in memory. */
  #compareLive(step: DrawnStep, query: DrawnQuery) {
    const [compiled, evaluator] = [this.#of(query), this.#opened?.evaluator];
    if (!evaluator || DocumentQueryEvaluator.unevaluableReason(compiled)) return;
    const reference = this.#reference;
    const idsOf = (rows: ReferenceRow[]) => rows.map(({ id }) => id);
    const live = reference.rows().filter((row) => evaluator.evaluate(compiled, row));
    this.#same(step, "a live list", { answer: idsOf(reference.matches(query, true)) }, { answer: idsOf(live) });
  }

  #expectedDocs(rows: ReferenceRow[], names: string[], dateOf: (at: number) => Plain) {
    const { fields } = this.#case;
    return rows.map(({ doc, ...columns }) => {
      const stamps = Object.entries(columns).map(([name, at]) => [name, typeof at === "number" ? dateOf(at) : at]);
      const values = Object.entries(fields)
        .filter(([name]) => names.includes(name))
        .map(([name, field]) => [name, ReferenceValues.dated(ReferenceValues.read(doc[name], field), field, dateOf)]);
      return Object.fromEntries([...stamps, ...values]) as Record<string, Plain>;
    });
  }

  #compareDocs(
    step: DrawnStep,
    what: string,
    docs: Record<string, unknown>[],
    rows: ReferenceRow[],
    select?: string[],
  ) {
    const { fields } = this.#case;
    const asked = select ?? Object.keys(fields).filter((name) => !fields[name]?.secret);
    const names = ["id", "createdAt", "updatedAt", "removedAt", ...Object.keys(fields)];
    const actual = docs.map((doc) => {
      const values = names.map((name) => [name, name === "removedAt" ? (doc[name] ?? null) : doc[name]]);
      return CaseRun.#plain(Object.fromEntries(values), true);
    });
    this.#same(step, what, { answer: this.#expectedDocs(rows, asked, (date) => ({ date })) }, { answer: actual });
  }

  async #storedRows(store: SqlDocumentStore): Promise<ReferenceRow[]> {
    const rows = await store.exportRows("", 100_000);
    return rows
      .map(({ _doc, ...row }) => ({ ...row, doc: _doc as ReferenceRow["doc"] }))
      .sort((one, other) => (one.id < other.id ? -1 : 1));
  }

  #compareRows(step: DrawnStep, rows: ReferenceRow[]) {
    this.#same(step, "the stored rows", { answer: this.#reference.rows() }, { answer: rows });
    for (const { id, doc } of rows) this.#reference.adopt(id, doc);
  }

  #same(step: DrawnStep, what: string, expected: Outcome, actual: Outcome) {
    const isSame =
      "refused" in expected
        ? "refused" in actual && expected.refused === actual.refused
        : "answer" in actual && CaseRun.#isClose(CaseRun.#plain(expected.answer), CaseRun.#plain(actual.answer));
    if (!isSame) this.#part(step, what, CaseRun.#plain(expected), CaseRun.#plain(actual));
  }

  #part(step: DrawnStep, what: string, reference: unknown, database: unknown): never {
    throw new Parted({ step, what, reference, database });
  }

  static #plain(value: unknown, isTyped = false): unknown {
    if (value === null || typeof value !== "object") return value;
    if (dayjs.isDayjs(value) || value instanceof Date) return isTyped ? { date: value.valueOf() } : value.valueOf();
    if (Array.isArray(value)) return value.map((each) => CaseRun.#plain(each, isTyped));
    const entries = value instanceof Map ? [...value.entries()] : Object.entries(plainFieldsOf(value));
    return Object.fromEntries(
      entries.flatMap(([key, each]) => (each === undefined ? [] : [[key, CaseRun.#plain(each, isTyped)]])),
    );
  }

  static #isClose(one: unknown, other: unknown): boolean {
    if (typeof one === "number" && typeof other === "number") return NamedDifferences.isSameNumber(one, other);
    if (Array.isArray(one) && Array.isArray(other))
      return one.length === other.length && one.every((each, idx) => CaseRun.#isClose(each, other[idx]));
    if (isObject(one as Plain) && isObject(other as Plain)) {
      const [held, others] = [one, other] as Record<string, unknown>[];
      const keys = Object.keys(held ?? {});
      return (
        keys.length === Object.keys(others ?? {}).length &&
        keys.every((key) => Object.hasOwn(others ?? {}, key) && CaseRun.#isClose(held?.[key], others?.[key]))
      );
    }
    return one === other;
  }
}
