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
import type { ListReferee } from "./ListRace";
import type { ListRoutes } from "./ListRoutes";
import type { MemberReads } from "./members/MemberReads";
import type { MemberRoutes } from "./members/MemberRoutes";
import type { QueryScope } from "./QueryScope";
import { RowBatches, type RowBatchesOptions } from "./RowBatches";
import type { SqlDocumentStore } from "./SqlDocumentStore";
import type { DocumentDatabaseOwner, DocumentRecord, MutableDocumentRecord, SqlDialect, SqlFrag } from "./types";
import type { UniqueKeys } from "./UniqueKeys";
import { assertStorableJson, invalidField, isLostInJson, jsonStr, quoteIdent, stableJson } from "./values";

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
  unique: UniqueKeys;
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
  readonly #unique: UniqueKeys;
  readonly #written: () => Promise<void>;
  readonly #looks: IdLooks;

  constructor({ owner, store, dialect, scope, referee, members, unique, written, indexes, sides }: QueryWriterOptions) {
    this.#owner = owner;
    this.#store = store;
    this.#dialect = dialect;
    this.#scope = scope;
    this.#referee = referee;
    this.#members = members;
    this.#unique = unique;
    this.#written = written;
    this.#looks = new IdLooks({ owner, table: store.table, indexes, sides });
  }

  async updateOne(
    query: DocumentQuery,
    update: DocumentUpdateInput,
    options: DocumentUpdateOptions,
    operation: string,
  ) {
    const resolved = resolveDocumentUpdate(update);
    const { assignments, params } = this.#compiledUpdate(resolved, options);
    const { where, params: whereParams, raws, matchesNone } = this.#scope.writeQuery(query, operation, options);
    const missed = { acknowledged: true, matchedCount: 0, modifiedCount: 0, upsertedId: null };
    if (matchesNone && !options.upsert) return missed;
    const race = raws.length ? null : this.#scope.raceOf(query, { ...options, limit: 1 });
    const newest = (await this.#members.list(query, { withRemoved: options.withRemoved, limit: 1 })) ??
      (await race?.settle(this.#referee)) ?? {
        tail: `FROM ${quoteIdent(this.#store.table)} WHERE ${where} ORDER BY ${this.#scope.newestOrder(query, options)} LIMIT 1`,
        args: whereParams,
      };
    const subquery = `SELECT ${quoteIdent("id")} ${newest.tail}`;
    //? Postgres re-checks a row another write changed meanwhile against the outer WHERE only, never the subquery's,
    //? so the condition is repeated there or two racing writes both apply it (READ COMMITTED's EvalPlanQual).
    const sql = `UPDATE ${quoteIdent(this.#store.table)} SET ${assignments.join(", ")} WHERE ${quoteIdent("id")} IN (${subquery}) AND (${where})`;
    const isUpdated = async () => {
      const statement = this.#owner.getConnection().prepare(sql);
      const written = await this.#unique.guard(() => statement.run(...params, ...newest.args, ...whereParams));
      return this.#dialect.affectedRows(written) > 0;
    };
    const updated = { acknowledged: true, matchedCount: 1, modifiedCount: 1, upsertedId: null };
    if (await isUpdated()) return updated;
    if (!options.upsert) return missed;
    const insert = async () => {
      if (this.#owner.transaction) {
        await this.#lockUpsert(query);
        if (await isUpdated()) return updated;
      }
      const inserted = await this.#store.create(this.#applyInsertUpdate(this.#insertBaseOf(query), resolved), {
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

  async updateMany(
    query: DocumentQuery,
    update: DocumentUpdateInput,
    { batches, ...options }: DocumentScopeOptions & DocumentTouchOptions & DocumentBatchOptions,
  ) {
    const resolved = resolveDocumentUpdate(update);
    return batches
      ? await this.#writeInBatches(query, () => this.#compiledUpdate(resolved, options), options, "updateManyByQuery")
      : await this.#writeAtOnce(query, this.#compiledUpdate(resolved, options), options, "updateManyByQuery");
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
    const sql = `UPDATE ${quoteIdent(this.#store.table)} SET ${assignments.join(", ")} WHERE ${where}`;
    const statement = this.#owner.getConnection().prepare(sql);
    const changes = this.#dialect.affectedRows(
      await this.#unique.guard(() => statement.run(...params, ...whereParams)),
    );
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
        .prepare(
          `UPDATE ${quoteIdent(table)} SET ${update.assignments.join(", ")} WHERE ${batch.where} AND ${tested.sql}`,
        );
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
    //? Hidden from SQLite's planner, which would rather read every match again through an index than a thousand ids.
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
    for (const [path, raw] of Object.entries(update)) if (raw !== undefined) this.#assertWritable(path, raw);
    const { assignments, params } = this.#store.updateCompiler.compile(update);
    const updatedAt = quoteIdent("updatedAt");
    //? SQLite takes the last of two values for one column, Postgres refuses the statement.
    const isNamed = assignments.some((assignment) => assignment.startsWith(`${updatedAt} = `));
    if (touch && !isNamed)
      return { assignments: [`${updatedAt} = ?`, ...assignments], params: [Date.now(), ...params] };
    //? A SET needs one assignment: a write left with none still matches and counts, and changes nothing.
    return { assignments: assignments.length ? assignments : [`${updatedAt} = ${updatedAt}`], params };
  }

  #assertWritable(path: string, raw: unknown) {
    const { op, value }: DocumentUpdateNode = isDocumentUpdateNode(raw)
      ? raw
      : { kind: "update", op: "set", value: raw };
    const { table, database } = this.#store;
    assertStorableJson(jsonStr(value), table);
    if (isLostInJson(QueryWriter.#arithmetic.has(op) ? Number(value) : value)) throw invalidField(path, table);
    if (FieldPlan.of(database.doc).entryOf(path)?.field.nullable !== false) return;
    //? A field that is not there reads as its default, so `unset` empties only what has none.
    const hasDefault =
      !baseDocumentColumns.has(path) &&
      missingFieldValue(defaultPlanOf(database.doc[FIELD_META], "read"), path) != null;
    if ((op === "unset" && !hasDefault) || (op === "set" && value == null))
      throw new DocumentStoreError("invalidDocument", `Field is not nullable: ${path}`);
  }

  #insertBaseOf(query: DocumentQuery): DocumentRecord {
    const base: MutableDocumentRecord = {};
    for (const part of FilterParts.of(query)) {
      if (!("path" in part) || part.node.op !== "eq" || part.node.value === undefined) continue;
      const { path, node, query: written } = part;
      const { isList } = this.#store.updateCompiler.placeOf(path, "upsert by a filter on");
      const names = this.#namesOf(path);
      if (!isList || Array.isArray(node.value) || node.value === null) QueryWriter.#setPath(base, names, node.value);
      //? A plain value asks a list for an element, which `q.eq()` does not.
      else if ((written as DocumentRecord)[path] === node.value) QueryWriter.#setPath(base, names, [node.value]);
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
  #applyInsertUpdate(base: DocumentRecord, update: DocumentUpdate) {
    const doc: MutableDocumentRecord = { ...base };
    const setPath = (path: string, value: unknown) => QueryWriter.#setPath(doc, this.#namesOf(path), value);
    const held = (from: unknown, name: string): unknown => {
      if (from instanceof Map) return from.get(name);
      const isInherited = name in Object.prototype && !Object.hasOwn(Object(from), name);
      return isInherited ? undefined : (from as DocumentRecord | undefined | null)?.[name];
    };
    const getPath = (path: string) => this.#namesOf(path).reduce<unknown>(held, doc);
    for (const [path, raw] of Object.entries(update)) {
      if (raw === undefined) continue;
      const node: DocumentUpdateNode = isDocumentUpdateNode(raw) ? raw : { kind: "update", op: "set", value: raw };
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
          if (!arr.some((item) => stableJson(item) === stableJson(node.value))) setPath(path, [...arr, node.value]);
          break;
        }
        case "pull":
          if (Array.isArray(current))
            setPath(
              path,
              current.filter((item) => stableJson(item) !== stableJson(node.value)),
            );
          break;
      }
    }
    return doc;
  }
}
