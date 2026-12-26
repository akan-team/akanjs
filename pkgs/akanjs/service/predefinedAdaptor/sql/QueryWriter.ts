import { FIELD_META } from "akanjs/base";
import { Logger } from "akanjs/common";
import { defaultPlanOf, FieldPlan, missingFieldValue } from "akanjs/constant";
import {
  baseDocumentColumns,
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
import type { ListReferee } from "./ListRace";
import type { MemberReads } from "./members/MemberReads";
import type { QueryScope } from "./QueryScope";
import type { SqlDocumentStore } from "./SqlDocumentStore";
import type { DocumentDatabaseOwner, DocumentRecord, MutableDocumentRecord, SqlDialect } from "./types";
import type { UniqueKeys } from "./UniqueKeys";
import { assertStorableJson, invalidField, isLostInJson, jsonStr, quoteIdent, stableJson } from "./values";

export interface QueryWriterOptions {
  owner: DocumentDatabaseOwner;
  store: SqlDocumentStore;
  dialect: SqlDialect;
  scope: QueryScope;
  referee: ListReferee;
  members: MemberReads;
  unique: UniqueKeys;
}

export class QueryWriter {
  static readonly #logger = new Logger("QueryWriter");
  static readonly #purgeBatchRows = 1000;
  //? Without an index each look passes the whole table, so one look serves many batches.
  static readonly #purgeFoundRows = 10_000;
  static readonly #purgeMisses = 10;
  static readonly #arithmetic = new Set<DocumentUpdateNode["op"]>(["inc", "mul", "min", "max"]);
  readonly #owner: DocumentDatabaseOwner;
  readonly #store: SqlDocumentStore;
  readonly #dialect: SqlDialect;
  readonly #scope: QueryScope;
  readonly #referee: ListReferee;
  readonly #members: MemberReads;
  readonly #unique: UniqueKeys;

  constructor({ owner, store, dialect, scope, referee, members, unique }: QueryWriterOptions) {
    this.#owner = owner;
    this.#store = store;
    this.#dialect = dialect;
    this.#scope = scope;
    this.#referee = referee;
    this.#members = members;
    this.#unique = unique;
  }

  async updateOne(
    query: DocumentQuery,
    update: DocumentUpdateInput,
    options: DocumentUpdateOptions,
    operation: string,
  ) {
    const resolved = resolveDocumentUpdate(update);
    const { assignments, params } = this.#compiledUpdate(resolved, options);
    const { where, params: whereParams, raws } = this.#scope.writeQuery(query, operation, options);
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
    if (!options.upsert) return { acknowledged: true, matchedCount: 0, modifiedCount: 0, upsertedId: null };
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
    options: DocumentScopeOptions & DocumentTouchOptions,
    operation: string,
  ) {
    const { assignments, params } = this.#compiledUpdate(resolveDocumentUpdate(update), options);
    const found = await this.#members.matches(query, { withRemoved: options.withRemoved, isWrite: true });
    const { where, params: whereParams } = this.#scope.writeQuery(query, operation, {
      ...options,
      isWhole: true,
      found,
    });
    const sql = `UPDATE ${quoteIdent(this.#store.table)} SET ${assignments.join(", ")} WHERE ${where}`;
    const statement = this.#owner.getConnection().prepare(sql);
    const changes = this.#dialect.affectedRows(
      await this.#unique.guard(() => statement.run(...params, ...whereParams)),
    );
    return { acknowledged: true, matchedCount: changes, modifiedCount: changes };
  }

  async purgeMany(query: DocumentQuery, { limit }: DocumentPurgeOptions = {}) {
    // A filter whose arguments all fell through `q.when` builds `{}`, and a purge has no undo.
    if (QueryWriter.#matchesEveryRow(query))
      throw new DocumentStoreError(
        "invalidQuery",
        `purgeManyByQuery on "${this.#store.table}" matches every row; a purge cannot be undone, so name a condition`,
      );
    const { where, params, joins } = this.#store.compiler.compile(query);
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
    const table = quoteIdent(this.#store.table);
    const connection = this.#owner.getConnection();
    const cap = limit ?? Number.POSITIVE_INFINITY;
    //? Hidden from SQLite's planner, which would rather read every match again through an index than a thousand ids.
    const tested = this.#dialect.name === "sqlite" ? `+(${where})` : `(${where})`;
    let purged = 0;
    let misses = 0;
    while (purged < cap) {
      const wanted = Math.min(QueryWriter.#purgeFoundRows, cap - purged);
      const reach = misses ? QueryWriter.#purgeFoundRows : wanted;
      const matching = await connection
        .prepare(`SELECT ${quoteIdent("id")} FROM ${table} WHERE ${where} LIMIT ${reach}`)
        .all<{ id: string }>(...params);
      if (!matching.length) return purged;
      //? Purges at once all find the same first rows: one that came too late takes others, or it stays behind each time.
      const from = misses ? Math.floor(Math.random() * Math.max(1, matching.length - wanted + 1)) : 0;
      const found = matching.slice(from, from + wanted);
      const before = purged;
      for (let at = 0; at < found.length; at += QueryWriter.#purgeBatchRows) {
        //* bun:sqlite deletes synchronously: a timer turn between batches lets this process's other requests write.
        if (purged || misses) await new Promise((resolve) => setTimeout(resolve, 0));
        const ids = found.slice(at, at + QueryWriter.#purgeBatchRows).map(({ id }) => id);
        const listed = this.#store.compiler.compile({ id: documentQueryHelper.oneOf(ids) });
        //* The condition is repeated for a row another write changed since it was found.
        const written = await connection
          .prepare(`DELETE FROM ${table} WHERE ${listed.where} AND ${tested}`)
          .run(...listed.params, ...params);
        purged += this.#dialect.affectedRows(written);
      }
      misses = purged === before ? misses + 1 : 0;
      if (misses === QueryWriter.#purgeMisses) {
        await this.#warnOfLeft(purged, where, params);
        return purged;
      }
      if (!misses && matching.length < wanted) return purged;
    }
    return purged;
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

  #compiledUpdate(update: DocumentUpdate, { touch = true }: DocumentTouchOptions = {}) {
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
      const copy = held instanceof Map ? Object.fromEntries(held) : typeof held === "object" ? { ...held } : {};
      target[part] = copy;
      target = copy as MutableDocumentRecord;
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
