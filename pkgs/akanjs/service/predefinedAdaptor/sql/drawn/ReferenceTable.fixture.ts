import type {
  DrawnCase,
  DrawnChange,
  DrawnCondition,
  DrawnField,
  DrawnFields,
  DrawnGroup,
  DrawnQuery,
  DrawnRecord,
  DrawnUpdate,
  Plain,
  PlainObject,
} from "./drawnCase.fixture";
import { DrawnPaths } from "./DrawnPaths.fixture";
import { NamedDifferences } from "./NamedDifferences.fixture";
import { ReferenceQuery } from "./ReferenceQuery.fixture";
import { ReferenceUpdate } from "./ReferenceUpdate.fixture";
import { type ReferenceRow, ReferenceValues } from "./ReferenceValues.fixture";

export class Refusal extends Error {
  readonly code: string;

  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

export interface WriteCounts {
  matchedCount: number;
  modifiedCount: number;
  upsertedId: string | null;
}

export interface GroupRow {
  day?: string | null;
  key: PlainObject;
  count: number;
  sum: PlainObject;
  min: PlainObject;
  max: PlainObject;
}

/** `isTaken`: the database refused the write for a unique value that is taken. */
type UpdateOptions = Pick<DrawnUpdate, "touch" | "withRemoved" | "upsert"> & { isTaken?: boolean };
type Upsert = { record: DrawnRecord; where?: DrawnQuery; withRemoved?: true; preserveTimestamps?: true };

/** The rows of a model as an array would hold them; each write changes them whole or refuses. */
export class ReferenceTable {
  readonly query: ReferenceQuery;
  readonly #fields: DrawnFields;
  readonly #uniques: { paths: string[]; where?: DrawnCondition[] }[];
  #rows = new Map<string, ReferenceRow>();

  constructor({ fields, indexes }: DrawnCase) {
    this.#fields = fields;
    this.#uniques = indexes
      .filter(({ unique }) => unique)
      .map((index) => ({ ...index, paths: Object.keys(index.fields) }));
    this.query = new ReferenceQuery(fields);
  }

  rows() {
    return [...this.#rows.values()].sort((one, other) => (one.id < other.id ? -1 : 1));
  }

  snapshot() {
    const before = new Map([...this.#rows].map(([id, row]) => [id, structuredClone(row)]));
    return () => {
      this.#rows = before;
    };
  }

  atomic<Result>(write: () => Result): Result {
    const undo = this.snapshot();
    try {
      return write();
    } catch (error) {
      undo();
      throw error;
    }
  }

  matches(query: DrawnQuery, withRemoved = false) {
    return this.rows().filter((row) => (withRemoved || row.removedAt === null) && this.query.matches(query, row));
  }

  live(id: string) {
    const row = this.#rows.get(id);
    return row?.removedAt === null ? row : undefined;
  }

  create(records: DrawnRecord[], now: number) {
    return this.atomic(() => {
      const docs = records.map(({ doc }) => this.#created(doc)).map((doc) => this.#dated(doc));
      for (const [idx, { id, createdAt = now, updatedAt = now, removedAt = null }] of records.entries()) {
        if (this.#rows.has(id)) throw new Refusal("duplicateKey");
        this.#put({ id, createdAt, updatedAt, removedAt, doc: docs[idx] ?? {} });
      }
    });
  }

  /** The document path: what was read is written back whole, so a field left out so far is there from then on. */
  save(id: string, patch: PlainObject, now: number, { touch, removes }: { touch?: false; removes?: boolean } = {}) {
    const row = this.live(id);
    if (!row) throw new Refusal("documentNotFound");
    const doc: PlainObject = {};
    for (const [name, field] of Object.entries(this.#fields)) {
      const isGiven = Object.hasOwn(patch, name);
      const value = isGiven ? patch[name] : row.doc[name];
      if (value === null && !ReferenceValues.mayBeNull(field)) throw new Refusal("invalidDocument");
      if (value === undefined && !ReferenceValues.mayBeNull(field) && !ReferenceTable.#isFilled(field)) continue;
      doc[name] = isGiven ? ReferenceValues.written(value, field) : ReferenceValues.read(value, field);
    }
    const removedAt = removes ? now : null;
    const dated = this.#dated(doc);
    this.atomic(() => this.#put({ ...row, doc: dated, updatedAt: touch === false ? row.updatedAt : now, removedAt }));
  }

  updateOne(query: DrawnQuery, given: DrawnChange[], now: number, options: UpdateOptions, insertedId: string | null) {
    const changes = this.#writable(given);
    const [row] = this.query.inOrder(this.matches(query, options.withRemoved), undefined);
    if (row) return this.#update([row], changes, now, options);
    if (!options.upsert) return { matchedCount: 0, modifiedCount: 0, upsertedId: null };
    const { id = insertedId ?? "", ...doc } = ReferenceUpdate.compared(query, this.#fields);
    const values = new ReferenceUpdate(this.#fields, true).applied(doc, changes);
    this.create([{ id: String(id), doc: values }], now);
    return { matchedCount: 0, modifiedCount: 1, upsertedId: String(id) };
  }

  updateMany(query: DrawnQuery, given: DrawnChange[], now: number, options: UpdateOptions) {
    const changes = this.#writable(given);
    return this.#update(this.matches(query, options.withRemoved), changes, now, options);
  }

  purge(query: DrawnQuery, limit: number | undefined, isGone: (id: string) => boolean) {
    if (this.query.isEmpty(query) || this.query.sparesNone(query)) throw new Refusal("invalidQuery");
    const matches = this.matches(query, true);
    for (const { id } of NamedDifferences.takenBy(limit, matches, isGone)) this.#rows.delete(id);
    return Math.min(limit || matches.length, matches.length);
  }

  upsertById({ record, where, withRemoved, preserveTimestamps }: Upsert, now: number): WriteCounts {
    const { id, removedAt = null } = record;
    const doc = this.#dated(this.#created(record.doc));
    const stored = this.#rows.get(id);
    const isReached =
      stored && where && this.query.matches(where, stored) && (withRemoved || stored.removedAt === null);
    if (stored && where && !isReached) return { matchedCount: 0, modifiedCount: 0, upsertedId: null };
    const createdAt = (preserveTimestamps && record.createdAt) || (stored?.createdAt ?? now);
    const updatedAt = (preserveTimestamps && record.updatedAt) || now;
    this.atomic(() => this.#put({ id, createdAt, updatedAt, removedAt, doc }));
    return { matchedCount: stored ? 1 : 0, modifiedCount: 1, upsertedId: stored ? null : id };
  }

  sum(path: string, rows: ReferenceRow[]) {
    const values = rows.map((row) => ReferenceValues.at(row, path, this.#fields));
    return values.reduce((total: number, value) => total + (typeof value === "number" ? value : 0), 0);
  }

  group({ query, by = [], day, utcOffset = 0, sum = [], min = [], max = [] }: DrawnGroup): GroupRow[] {
    const groups = new Map<string, { day: string | null; key: PlainObject; rows: ReferenceRow[] }>();
    for (const row of this.matches(query)) {
      const at = day ? ReferenceValues.at(row, day, this.#fields) : null;
      const of = typeof at === "number" ? new Date(at + utcOffset * 60_000).toISOString().slice(0, 10) : null;
      const key = Object.fromEntries(by.map((path) => [path, ReferenceValues.at(row, path, this.#fields) ?? null]));
      const name = JSON.stringify([of, key]);
      const group = groups.get(name) ?? { day: of, key, rows: [] };
      group.rows.push(row);
      groups.set(name, group);
    }
    const ordered = [...groups.values()].sort((one, other) => {
      const orders = [
        ReferenceValues.compare(one.day, other.day),
        ...by.map((path) => ReferenceValues.compare(one.key[path], other.key[path])),
      ];
      return orders.find((order) => order) ?? 0;
    });
    return ordered.map(({ day: of, key, rows }) => ({
      ...(day ? { day: of } : {}),
      key,
      count: rows.length,
      sum: Object.fromEntries(sum.map((path) => [path, this.sum(path, rows)])),
      min: Object.fromEntries(min.map((path) => [path, this.#outermost(path, rows, -1)])),
      max: Object.fromEntries(max.map((path) => [path, this.#outermost(path, rows, 1)])),
    }));
  }

  latestPer(query: DrawnQuery, by: string, at = "createdAt") {
    const newest = new Map<string, ReferenceRow>();
    for (const row of this.query.inOrder(this.matches(query), [[at, -1]])) {
      const value = ReferenceValues.at(row, by, this.#fields) ?? null;
      const key = JSON.stringify(value);
      if (value !== null && !newest.has(key)) newest.set(key, row);
    }
    return [...newest.values()];
  }

  /** Has a row go on with the digits the database gave a result, or the next write would add to the difference. */
  adopt(id: string, doc: PlainObject) {
    const row = this.#rows.get(id);
    if (row) row.doc = doc;
  }

  #outermost(path: string, rows: ReferenceRow[], direction: 1 | -1): Plain {
    const values = rows
      .map((row) => ReferenceValues.at(row, path, this.#fields) ?? null)
      .filter((value) => value !== null);
    return values.sort((one, other) => ReferenceValues.compare(other, one) * direction)[0] ?? null;
  }

  #update(rows: ReferenceRow[], changes: DrawnChange[], now: number, { touch, isTaken }: UpdateOptions): WriteCounts {
    const updating = new ReferenceUpdate(this.#fields, false);
    this.atomic(() => {
      const updated = rows.map((row) => updating.updated(row, changes, touch === false ? row.updatedAt : now));
      if (isTaken && this.#mayMeet(rows, updated)) throw new Refusal("duplicateKey");
      for (const row of updated) this.#rows.set(row.id, row);
      this.#assertUnique();
    });
    return { matchedCount: rows.length, modifiedCount: rows.length, upsertedId: null };
  }

  #put(row: ReferenceRow) {
    this.#rows.set(row.id, row);
    this.#assertUnique();
  }

  /** What an insert stores: a default for what was left out, no key for an optional field, a refusal for the rest. */
  #created(given: PlainObject): PlainObject {
    const doc: PlainObject = {};
    for (const [name, field] of Object.entries(this.#fields)) {
      const value = given[name];
      if (value === undefined && !ReferenceTable.#isFilled(field)) {
        if (ReferenceValues.mayBeNull(field)) continue;
        throw new Refusal("invalidDocument");
      }
      if (value === null && !ReferenceValues.mayBeNull(field)) throw new Refusal("invalidDocument");
      doc[name] = ReferenceValues.written(value, field);
    }
    return doc;
  }

  /** One that has something to hold when nothing is given: its default, an empty list, an object of defaults. */
  static #isFilled({ default: declared, many, kind, optional, secret }: DrawnField) {
    return declared !== undefined || many === "list" || (kind === "Object" && !many && !optional && !secret);
  }

  /** A field of the document itself is held to having a value; one inside an object is not. */
  #writable(changes: DrawnChange[]): DrawnChange[] {
    return changes.map((change) => {
      const { path, op, value } = change;
      const field = this.#fields[path];
      const isCleared = (op === "is" || op === "set") && value === null;
      if (field && isCleared && !ReferenceValues.mayBeNull(field)) throw new Refusal("invalidDocument");
      if (value === undefined) return change;
      const to = DrawnPaths.fieldOf(path, this.#fields);
      return { ...change, value: ReferenceValues.withDates(value, to, path, ReferenceTable.#noDate) };
    });
  }

  #dated(doc: PlainObject): PlainObject {
    const dated = ([name, value]: [string, Plain]) => [
      name,
      ReferenceValues.withDates(value, this.#fields[name], name, ReferenceTable.#noDate),
    ];
    return Object.fromEntries(Object.entries(doc).map(dated));
  }

  static #noDate(path: string): never {
    throw new Refusal(`invalidField ${path}`);
  }

  #mayMeet(before: ReferenceRow[], after: ReferenceRow[]) {
    return this.#uniques.some(({ paths }) => {
      const keysOf = (rows: ReferenceRow[]) => rows.map((row) => JSON.stringify(this.#valuesAt(paths, row)));
      return NamedDifferences.mayMeet(keysOf(before), keysOf(after));
    });
  }

  #valuesAt(paths: string[], row: ReferenceRow) {
    return paths.map((path) => ReferenceValues.at(row, path, this.#fields) ?? null);
  }

  /** Rows that hold no value in one of the fields are never the same. */
  #assertUnique() {
    for (const { paths, where = [] } of this.#uniques) {
      const taken = new Set<string>();
      for (const row of this.#rows.values()) {
        const values = this.#valuesAt(paths, row);
        if (values.includes(null) || !this.query.matches({ where }, row)) continue;
        const key = JSON.stringify(values);
        if (taken.has(key)) throw new Refusal("duplicateKey");
        taken.add(key);
      }
    }
  }
}
