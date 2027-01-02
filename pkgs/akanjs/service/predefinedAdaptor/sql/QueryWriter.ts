import { dayjs, FIELD_META } from "akanjs/base";
import { Logger, plainFieldsOf } from "akanjs/common";
import { defaultPlanOf, FieldPlan, missingFieldValue } from "akanjs/constant";
import {
  baseDocumentColumns,
  type DocumentBatchOptions,
  type DocumentPurgeOptions,
  type DocumentQuery,
  documentQueryHelper,
  type DocumentScopeOptions,
  type DocumentTouchOptions,
  type DocumentUpdate,
  type DocumentUpdateInput,
  type DocumentUpdateNode,
  type DocumentUpdateOptions,
  isDocumentQueryNode,
  isDocumentUpdateNode,
  resolveDocumentUpdate,
  sanitizeJson,
} from "akanjs/document";
import { ModelPath } from "../../../document/modelPath";
import { DocumentStoreError } from "../../documentStoreError";
import { FilterParts } from "./FilterParts";
import { IdLooks } from "./IdLooks";
import { IndexRead } from "./IndexRead";
import type { ListReferee } from "./ListRace";
import type { ListRoutes } from "./ListRoutes";
import type { MemberReads } from "./members/MemberReads";
import type { MemberRoutes } from "./members/MemberRoutes";
import type { QueryScope } from "./QueryScope";
import { RowBatches, type RowBatchesOptions } from "./RowBatches";
import type { SqlDocumentStore } from "./SqlDocumentStore";
import type { DocumentDatabaseOwner, DocumentRecord, MutableDocumentRecord, SqlDialect, SqlFrag } from "./types";
import type { UniqueKeys } from "./UniqueKeys";
import type { ValueLook } from "./ValueLook";
import { assertStorableJson, invalidField, isLostInJson, jsonStr, quoteIdent, stableJson } from "./values";
import type { WrittenDates } from "./WrittenDates";

interface CompiledUpdate {
  assignments: string[];
  params: unknown[];
}

export interface QueryWriterOptions {
  owner: DocumentDatabaseOwner;
  store: SqlDocumentStore;
  dialect: SqlDialect;
  scope: QueryScope;
  referee: ListReferee;
  members: MemberReads;
  look: ValueLook;
  unique: UniqueKeys;
  dates: WrittenDates;
  written: () => Promise<void>;
  indexes: ListRoutes;
  sides: MemberRoutes;
}

export class QueryWriter {
  static readonly #logger = new Logger("QueryWriter");
  static readonly #purgeMisses = 10;
  static readonly #arithmetic = new Set<DocumentUpdateNode["op"]>(["inc", "mul", "min", "max"]);
  readonly #owner: DocumentDatabaseOwner;
  readonly #store: SqlDocumentStore;
  readonly #dialect: SqlDialect;
  readonly #scope: QueryScope;
  readonly #referee: ListReferee;
  readonly #members: MemberReads;
  readonly #look: ValueLook;
  readonly #unique: UniqueKeys;
  readonly #written: () => Promise<void>;
  readonly #looks: IdLooks;
  readonly #dates: WrittenDates;

  constructor({
    owner,
    store,
    dialect,
    scope,
    referee,
    members,
    look,
    unique,
    dates,
    written,
    ...looks
  }: QueryWriterOptions) {
    this.#owner = owner;
    this.#store = store;
    this.#dialect = dialect;
    this.#scope = scope;
    this.#referee = referee;
    this.#members = members;
    this.#look = look;
    this.#unique = unique;
    this.#written = written;
    this.#looks = new IdLooks({ owner, table: store.table, ...looks });
    this.#dates = dates;
  }

  async updateOne(
    query: DocumentQuery,
    update: DocumentUpdateInput,
    options: DocumentUpdateOptions,
    operation: string,
  ) {
    const written = this.#writtenBy(resolveDocumentUpdate(update));
    const { assignments, params } = this.#compiledUpdate(written, options);
    const { raws, matchesNone, ...filter } = this.#scope.writeQuery(query, operation, options);
    const missed = { acknowledged: true, matchedCount: 0, modifiedCount: 0, upsertedId: null };
    if (matchesNone && !options.upsert) return missed;
    const race = raws.length ? null : this.#scope.raceOf(query, { ...options, limit: 1 });
    const plain = {
      tail: `FROM ${quoteIdent(this.#store.table)} WHERE ${filter.where} ORDER BY ${this.#scope.newestOrder(query, options)} LIMIT 1`,
      args: filter.params,
    };
    let newest =
      (await this.#members.list(query, { withRemoved: options.withRemoved, limit: 1 })) ??
      (await race?.settle(this.#referee)) ??
      plain;
    //? Postgres re-checks a row another write changed meanwhile against the outer WHERE only, never the subquery's,
    //? so the condition is repeated there or two racing writes both apply it (READ COMMITTED's EvalPlanQual).
    const tested = this.#testedAgain(filter);
    const isUpdatedBy = async ({ tail, args }: typeof plain) => {
      const sql = `UPDATE ${quoteIdent(this.#store.table)} SET ${assignments.join(", ")} WHERE ${quoteIdent("id")} IN (SELECT ${quoteIdent("id")} ${tail}) AND ${tested.sql}`;
      const statement = this.#owner.getConnection().prepare(sql);
      const result = await this.#unique.guard(() => statement.run(...params, ...args, ...tested.params));
      return this.#dialect.affectedRows(result) > 0;
    };
    const isUpdated = async () => {
      try {
        return await isUpdatedBy(newest);
      } catch (error) {
        if (!race || newest === plain || !IndexRead.isRefused(error)) throw error;
        race.refuse();
        newest = plain;
        return await isUpdatedBy(newest);
      }
    };
    const updated = { acknowledged: true, matchedCount: 1, modifiedCount: 1, upsertedId: null };
    if (await isUpdated()) return updated;
    if (!options.upsert) return missed;
    const insert = async () => {
      if (this.#owner.transaction) {
        await this.#lockUpsert(query);
        if (await isUpdated()) return updated;
      }
      const inserted = await this.#store.create(this.#applyInsertUpdate(this.#insertBaseOf(query), written), {
        runSaveHooks: false,
      });
      return { acknowledged: true, matchedCount: 0, modifiedCount: 1, upsertedId: inserted.id };
    };
    return this.#owner.transaction ? await this.#owner.transaction(insert) : await insert();
  }

  /** Of two upserts by one filter that both found nothing, the second waits here and then finds the first's row. */
  async #lockUpsert(query: DocumentQuery) {
    const lock = this.#dialect.lockInTransaction?.(
      `akan:upsert:${this.#store.table}:${stableJson(sanitizeJson(query))}`,
    );
    if (lock)
      await this.#owner
        .getConnection()
        .prepare(lock.sql)
        .run(...lock.params);
  }

  /** Locks the row each filter names by id, so that two writes that go through the same rows in turn wait in line. */
  async lockNamed(queries: DocumentQuery[]) {
    if (!this.#dialect.lockRows || queries.length < 2) return;
    const ids = queries.flatMap((query) => {
      const listed = IdLooks.listedIn(query)?.ids ?? [];
      return listed.length === 1 ? listed : [];
    });
    //? Given in that order, they lock in it by themselves, and a row that a write then passes over is not waited for.
    if (ids.every((id, at) => at === 0 || (ids[at - 1] ?? "") <= id)) return;
    const { sql, params } = this.#dialect.lockRows(this.#store.table, [...new Set(ids)]);
    await this.#owner
      .getConnection()
      .prepare(sql)
      .run(...params);
  }

  async updateMany(
    query: DocumentQuery,
    update: DocumentUpdateInput,
    { batches, ...options }: DocumentScopeOptions & DocumentTouchOptions & DocumentBatchOptions,
  ) {
    const written = this.#writtenBy(resolveDocumentUpdate(update));
    return batches
      ? await this.#writeInBatches(query, () => this.#compiledUpdate(written, options), options, "updateManyByQuery")
      : await this.#writeAtOnce(query, this.#compiledUpdate(written, options), options, "updateManyByQuery");
  }

  async removeMany(query: DocumentQuery, { batches }: DocumentBatchOptions) {
    const compiled = () => this.#compiledUpdate({ removedAt: dayjs() });
    return batches
      ? await this.#writeInBatches(query, compiled, {}, "removeManyByQuery")
      : await this.#writeAtOnce(query, compiled(), {}, "removeManyByQuery");
  }

  async #writeAtOnce(
    query: DocumentQuery,
    { assignments, params }: CompiledUpdate,
    options: DocumentScopeOptions,
    operation: string,
  ) {
    const found = await this.#members.matches(query, { withRemoved: options.withRemoved, isWrite: true });
    const {
      where,
      params: whereParams,
      matchesNone,
    } = this.#scope.writeQuery(query, operation, {
      ...options,
      isWhole: true,
      found,
    });
    if (matchesNone) return { acknowledged: true, matchedCount: 0, modifiedCount: 0 };
    const of = (table: string) => ({
      sql: this.#updateOf(table, assignments, where),
      params: [...params, ...whereParams],
    });
    const written = await this.#look.read(
      of(quoteIdent(this.#store.table)),
      found ? null : { query, of },
      async (update) => {
        const statement = this.#owner.getConnection().prepare(update.sql);
        return await this.#unique.guard(() => statement.run(...update.params));
      },
    );
    const changes = this.#dialect.affectedRows(written);
    await this.#written();
    return { acknowledged: true, matchedCount: changes, modifiedCount: changes };
  }

  /** `compile` is asked anew for each batch, so that a row says when it was written and not when the first one was. */
  async #writeInBatches(
    query: DocumentQuery,
    compile: () => CompiledUpdate,
    options: DocumentScopeOptions,
    operation: string,
  ) {
    const { table } = this.#store;
    if (this.#owner.transactionKey?.())
      throw new DocumentStoreError(
        "invalidQuery",
        `${operation} on "${table}" takes no { batches: true } inside a transaction, which others would write into between two batches`,
      );
    //? What one statement refuses is refused here as well where nothing matches, and before a row is written.
    compile();
    const whole = this.#scope.writeQuery(query, operation, options);
    if (whole.matchesNone) return { acknowledged: true, matchedCount: 0, modifiedCount: 0 };
    const listed = IdLooks.listedIn(query);
    const tested = this.#testedAgain(listed ? this.#scope.writeQuery(listed.rest, operation, options) : whole);
    const batches = this.#batchesBy(async (ids) => {
      const update = compile();
      const batch = this.#store.compiler.compile({ id: documentQueryHelper.oneOf(ids) });
      const statement = this.#owner
        .getConnection()
        .prepare(this.#updateOf(quoteIdent(table), update.assignments, `${batch.where} AND ${tested.sql}`));
      const written = await this.#unique.guard(() =>
        statement.run(...update.params, ...batch.params, ...tested.params),
      );
      return { rows: this.#dialect.affectedRows(written), heldMs: statement.heldMs };
    });
    await batches.during(async () => {
      const looks = listed ? [listed.ids] : await this.#looksFor(query, tested, options, operation);
      for await (const ids of looks) await batches.add(ids);
      await batches.finish();
    });
    return { acknowledged: true, matchedCount: batches.written, modifiedCount: batches.written };
  }

  #updateOf(table: string, assignments: string[], where: string) {
    const [set, id] = [assignments.join(", "), quoteIdent("id")];
    if (this.#dialect.name === "sqlite") return `UPDATE ${table} SET ${set} WHERE ${where}`;
    //? Locked in id order, so that two that hold rows in common wait in line, not for each other. By a collation the
    //? primary key is not in, or Postgres reads the whole table along that key rather than sort the matches. With the
    //? lock an UPDATE takes: a plain FOR UPDATE also stops an insert whose foreign key names one of the rows.
    const locked = `SELECT ${id} AS "lockedId" FROM ${table} WHERE ${where} ORDER BY ${id} COLLATE "C" FOR NO KEY UPDATE`;
    return `UPDATE ${table} SET ${set} FROM (${locked}) AS "_locked" WHERE ${id} = "lockedId"`;
  }

  async #looksFor(query: DocumentQuery, tested: SqlFrag, options: DocumentScopeOptions, operation: string) {
    if (this.#dialect.name === "sqlite") return this.#looks.inTurns(query, tested, !options.withRemoved);
    const found = await this.#members.matches(query, { withRemoved: options.withRemoved });
    const { where: sql, params } = this.#scope.writeQuery(query, operation, { ...options, isWhole: true, found });
    return this.#looks.inOrder({ sql, params });
  }

  #batchesBy(write: RowBatchesOptions["write"]) {
    return new RowBatches({ write, stored: this.#written, holdsLoop: this.#dialect.name === "sqlite" });
  }

  /** The condition of a look, for the write of what it found: another write may have changed a row meanwhile. */
  #testedAgain({ where, params }: { where: string; params: unknown[] }): SqlFrag {
    //? Hidden from SQLite's planner, which would rather read every match again through an index than the ids it is given.
    return { sql: this.#dialect.name === "sqlite" ? `+(${where})` : `(${where})`, params };
  }

  async purgeMany(query: DocumentQuery, { limit }: DocumentPurgeOptions = {}) {
    // A filter whose arguments all fell through `q.when` builds `{}`, and a purge has no undo.
    if (QueryWriter.#matchesEveryRow(query))
      throw new DocumentStoreError(
        "invalidQuery",
        `purgeManyByQuery on "${this.#store.table}" matches every row; a purge cannot be undone, so name a condition`,
      );
    const { where, params, joins, matchesNone } = this.#store.compiler.compile(query);
    if (joins.length)
      throw new DocumentStoreError(
        "invalidQuery",
        `q.search() cannot be used in purgeManyByQuery on "${this.#store.table}"; query-level writes take no join.`,
      );
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 0))
      throw new DocumentStoreError(
        "invalidQuery",
        `purgeManyByQuery on "${this.#store.table}" takes a whole, non-negative limit, got ${String(limit)}`,
      );
    if (matchesNone) return 0;
    const table = quoteIdent(this.#store.table);
    const connection = this.#owner.getConnection();
    const cap = limit ?? Number.POSITIVE_INFINITY;
    const tested = this.#testedAgain({ where, params });
    const batches = this.#batchesBy(async (ids) => {
      const listed = this.#store.compiler.compile({ id: documentQueryHelper.oneOf(ids) });
      const statement = connection.prepare(`DELETE FROM ${table} WHERE ${listed.where} AND ${tested.sql}`);
      const written = await statement.run(...listed.params, ...tested.params);
      return { rows: this.#dialect.affectedRows(written), heldMs: statement.heldMs };
    });
    let misses = 0;
    while (batches.written < cap) {
      const wanted = Math.min(IdLooks.foundRows, cap - batches.written);
      const reach = misses ? IdLooks.foundRows : wanted;
      const matching = await connection
        .prepare(`SELECT ${quoteIdent("id")} FROM ${table} WHERE ${where} LIMIT ${reach}`)
        .all<{ id: string }>(...params);
      if (!matching.length) break;
      //? Purges at once all find the same first rows: one that came too late takes others, or it stays behind each time.
      const from = misses ? Math.floor(Math.random() * Math.max(1, matching.length - wanted + 1)) : 0;
      const before = batches.written;
      await batches.add(matching.slice(from, from + wanted).map(({ id }) => id));
      await batches.finish();
      misses = batches.written === before ? misses + 1 : 0;
      if (misses === QueryWriter.#purgeMisses) {
        await this.#warnOfLeft(batches.written, where, params);
        break;
      }
      if (!misses && matching.length < wanted) break;
    }
    return batches.written;
  }

  async #warnOfLeft(purged: number, where: string, params: unknown[]) {
    const row = await this.#owner
      .getConnection()
      .prepare(`SELECT count(*) AS "count" FROM ${quoteIdent(this.#store.table)} WHERE ${where}`)
      .get<{ count: number | string }>(...params);
    QueryWriter.#logger.warn(
      `purgeManyByQuery on "${this.#store.table}" deleted ${purged} rows and then none in ${QueryWriter.#purgeMisses} looks: ${Number(row?.count)} rows still match. Either the database keeps them, as a trigger can, or other writes take them first each time.`,
    );
  }

  static #matchesEveryRow(query: DocumentQuery): boolean {
    if (!isDocumentQueryNode(query)) return Object.keys(query).length === 0;
    if (query.kind === "all") return query.queries.every((sub) => QueryWriter.#matchesEveryRow(sub));
    if (query.kind === "any")
      return !query.queries.length || query.queries.some((sub) => QueryWriter.#matchesEveryRow(sub));
    return false;
  }

  #compiledUpdate(update: DocumentUpdate, { touch = true }: DocumentTouchOptions = {}): CompiledUpdate {
    const { assignments, params } = this.#store.updateCompiler.compile(update);
    const updatedAt = quoteIdent("updatedAt");
    //? SQLite takes the last of two values for one column, Postgres refuses the statement.
    const isNamed = assignments.some((assignment) => assignment.startsWith(`${updatedAt} = `));
    if (touch && !isNamed)
      return { assignments: [`${updatedAt} = ?`, ...assignments], params: [Date.now(), ...params] };
    //? A SET needs one assignment: a write left with none still matches and counts, and changes nothing.
    return { assignments: assignments.length ? assignments : [`${updatedAt} = ${updatedAt}`], params };
  }

  #writtenBy(update: DocumentUpdate): Record<string, DocumentUpdateNode> {
    const given = Object.entries(update).filter(([, raw]) => raw !== undefined);
    return Object.fromEntries(given.map(([path, raw]) => [path, this.#writable(path, raw)]));
  }

  #writable(path: string, raw: unknown): DocumentUpdateNode {
    const node: DocumentUpdateNode = isDocumentUpdateNode(raw) ? raw : { kind: "update", op: "set", value: raw };
    const { op, value } = node;
    const { table, database } = this.#store;
    //? A field that is not there reads as its default, so `unset` empties only what has none.
    const hasDefault =
      !baseDocumentColumns.has(path) &&
      missingFieldValue(defaultPlanOf(database.doc[FIELD_META], "read"), path) != null;
    if (
      FieldPlan.of(database.doc).entryOf(path)?.field.nullable === false &&
      ((op === "unset" && !hasDefault) || (op === "set" && value == null))
    )
      throw new DocumentStoreError("invalidDocument", `Field is not nullable: ${path}`);
    const written = op === "inc" || op === "mul" ? value : this.#datesWritten(path, node);
    assertStorableJson(jsonStr(written), table);
    if (isLostInJson(QueryWriter.#arithmetic.has(op) ? Number(written) : written)) throw invalidField(path, table);
    return { ...node, value: written };
  }

  #datesWritten(path: string, { op, value }: DocumentUpdateNode) {
    return this.#dates.updated(this.#namesOf(path), op === "set" ? (value ?? null) : value, {
      isItem: op === "push" || op === "addToSet" || op === "pull",
      isStored: op !== "pull",
    });
  }

  #insertBaseOf(query: DocumentQuery): DocumentRecord {
    const base: MutableDocumentRecord = {};
    for (const part of FilterParts.of(query)) {
      if (!("path" in part) || part.node.op !== "eq" || part.node.value === undefined) continue;
      const { path, node, query: written } = part;
      const { isList } = this.#store.updateCompiler.placeOf(path, "upsert by a filter on");
      const names = this.#namesOf(path);
      const isWhole = !isList || Array.isArray(node.value) || node.value === null;
      //? A plain value asks a list for an element, which `q.eq()` does not.
      if (!isWhole && (written as DocumentRecord)[path] !== node.value) continue;
      const value = this.#dates.updated(names, node.value, { isItem: !isWhole, isStored: false });
      QueryWriter.#setPath(base, names, isWhole ? value : [value]);
    }
    return base;
  }

  #namesOf(path: string) {
    return ModelPath.namesOf(this.#store.updateCompiler.pathOf(path));
  }

  //? What it goes through is copied: the filter an upsert was given is the caller's.
  static #setPath(doc: MutableDocumentRecord, names: readonly string[], value: unknown) {
    const last = names[names.length - 1];
    let target = doc;
    for (const part of names.slice(0, -1)) {
      const held = target[part];
      const isObject = !!held && typeof held === "object";
      const copy = held instanceof Map ? Object.fromEntries(held) : isObject ? plainFieldsOf(held) : {};
      target[part] = copy;
      target = copy;
    }
    target[last] = value;
  }

  // An upsert's insert applies the update nodes in JS, having no row to mutate; `setOnInsert` applies only here.
  #applyInsertUpdate(base: DocumentRecord, update: Record<string, DocumentUpdateNode>) {
    const doc: MutableDocumentRecord = { ...base };
    const setPath = (path: string, value: unknown) => QueryWriter.#setPath(doc, this.#namesOf(path), value);
    const held = (from: unknown, name: string): unknown => {
      if (from instanceof Map) return from.get(name);
      const isInherited = name in Object.prototype && !Object.hasOwn(Object(from), name);
      return isInherited ? undefined : (from as DocumentRecord | undefined | null)?.[name];
    };
    const getPath = (path: string) => this.#namesOf(path).reduce<unknown>(held, doc);
    const isSame = (one: unknown, other: unknown) => stableJson(sanitizeJson(one)) === stableJson(sanitizeJson(other));
    for (const [path, node] of Object.entries(update)) {
      const current = getPath(path);
      switch (node.op) {
        case "set":
        case "setOnInsert":
          setPath(path, node.value);
          break;
        case "unset":
          if (current !== undefined) setPath(path, undefined);
          break;
        case "inc":
          setPath(path, Number(current ?? 0) + Number(node.value));
          break;
        case "mul":
          setPath(path, Number(current ?? 0) * Number(node.value));
          break;
        case "min":
          setPath(path, current == null ? node.value : Math.min(Number(current), Number(node.value)));
          break;
        case "max":
          setPath(path, current == null ? node.value : Math.max(Number(current), Number(node.value)));
          break;
        case "push":
          setPath(path, [...(Array.isArray(current) ? current : []), node.value]);
          break;
        case "addToSet": {
          const arr = Array.isArray(current) ? current : [];
          if (!arr.some((item) => isSame(item, node.value))) setPath(path, [...arr, node.value]);
          break;
        }
        case "pull":
          if (Array.isArray(current))
            setPath(
              path,
              current.filter((item) => !isSame(item, node.value)),
            );
          break;
      }
    }
    return doc;
  }
}
