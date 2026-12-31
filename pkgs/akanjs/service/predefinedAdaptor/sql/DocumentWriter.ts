import { type Dayjs, dayjs, FIELD_META } from "akanjs/base";
import { plainFieldsOf } from "akanjs/common";
import { Err } from "akanjs/dictionary";
import {
  baseDocumentColumns,
  createDocumentId,
  type DocumentQuery,
  documentQueryHelper,
  type DocumentScopeOptions,
  isDocumentId,
  NoDocumentError,
} from "akanjs/document";
import { UnsetFields } from "../../../common/unsetFields";
import { DocumentStoreError } from "../../documentStoreError";
import type { DocumentRowCodec } from "./DocumentRowCodec";
import type { QueryScope } from "./QueryScope";
import { RowImport } from "./RowImport";
import type { SqlDocumentStore } from "./SqlDocumentStore";
import { type StoredRead, type StoredRow, StoredRows } from "./StoredRows";
import type {
  AkanSqlStatement,
  DocumentDatabaseOwner,
  DocumentRecord,
  FindManyOptions,
  FindOneOptions,
  ReadValues,
  SqlDialect,
  SqliteDocumentRow,
  TransferRow,
  UpsertByIdOptions,
  WriteHookOptions,
} from "./types";
import type { UniqueKeys } from "./UniqueKeys";
import { assertStorableJson, jsonStr, quoteIdent, WHOLE_ROW } from "./values";
import { WriteConflicts } from "./WriteConflicts";

export interface DocumentWriterOptions {
  owner: DocumentDatabaseOwner;
  store: SqlDocumentStore;
  dialect: SqlDialect;
  codec: DocumentRowCodec;
  rows: StoredRows;
  scope: QueryScope;
  unique: UniqueKeys;
  prepare: (sql: string) => AkanSqlStatement;
  written: (doc: DocumentRecord, previous?: DocumentRecord) => Promise<void>;
}

interface DraftOptions extends WriteHookOptions {
  /** The moment of the change, for rows changed as one. */
  touchedAt?: Dayjs;
}

/** An update between the hooks before it and its write. */
interface UpdateDraft {
  id: string;
  doc: DocumentRecord;
  original: DocumentRecord;
  row: StoredRow;
  left: ReadonlySet<string>;
}

interface RowChanges {
  assignments: string[];
  params: unknown[];
  read: StoredRow;
}

export class DocumentWriter {
  //? Five parameters a row keeps a statement far under SQLite's 32766 and Postgres's 65535 bound parameters.
  static readonly #insertBatchRows = 500;
  static readonly #overtakenTurns = 20;
  readonly #owner: DocumentDatabaseOwner;
  readonly #store: SqlDocumentStore;
  readonly #dialect: SqlDialect;
  readonly #codec: DocumentRowCodec;
  readonly #rows: StoredRows;
  readonly #scope: QueryScope;
  readonly #unique: UniqueKeys;
  readonly #prepare: (sql: string) => AkanSqlStatement;
  readonly #written: (doc: DocumentRecord, previous?: DocumentRecord) => Promise<void>;
  #immutableKeys: string[] | null = null;

  constructor({ owner, store, dialect, codec, rows, scope, unique, prepare, written }: DocumentWriterOptions) {
    this.#owner = owner;
    this.#store = store;
    this.#dialect = dialect;
    this.#codec = codec;
    this.#rows = rows;
    this.#scope = scope;
    this.#unique = unique;
    this.#prepare = prepare;
    this.#written = written;
  }

  async create(data: DocumentRecord, { runSaveHooks = true }: WriteHookOptions = {}) {
    const doc = this.#newDocument(data, Date.now());
    if (runSaveHooks) await this.#runHooks("save", "create", doc, "pre");
    await this.#runHooks("create", "create", doc, "pre");
    const row = this.#rowOf(doc);
    await this.#unique.guard(() =>
      this.#insertStmt().run(row.id, row.createdAt, row.updatedAt, row.removedAt, row._doc),
    );
    await this.#written(doc);
    await this.#runHooks("create", "create", doc, "post");
    if (runSaveHooks) await this.#runHooks("save", "create", doc, "post");
    return this.#rows.withStoredRow(doc, row);
  }

  async createMany(data: DocumentRecord[]) {
    if (!data.length) return [];
    const now = Date.now();
    const docs = data.map((record) => this.#newDocument(record, now));
    for (const doc of docs) {
      await this.#runHooks("save", "create", doc, "pre");
      await this.#runHooks("create", "create", doc, "pre");
    }
    const written = docs.map((doc) => ({ doc, row: this.#rowOf(doc) }));
    const write = async () => {
      for (let start = 0; start < written.length; start += DocumentWriter.#insertBatchRows) {
        const batch = written.slice(start, start + DocumentWriter.#insertBatchRows);
        const values = batch.flatMap(({ row }) => [row.id, row.createdAt, row.updatedAt, row.removedAt, row._doc]);
        await this.#unique.guard(() => this.#prepare(this.#insertManySql(batch.length)).run(...values));
      }
      for (const doc of docs) await this.#written(doc);
      for (const doc of docs) {
        await this.#runHooks("create", "create", doc, "post");
        await this.#runHooks("save", "create", doc, "post");
      }
    };
    //? Its hooks ran before it, or do once it is committed.
    await WriteConflicts.together(this.#owner, `insert of ${this.#store.table}`, write);
    return written.map(({ doc, row }) => this.#rows.withStoredRow(doc, row));
  }

  async importRows(rows: TransferRow[]) {
    const { table } = this.#store;
    const write = async () =>
      await this.#unique.guard(() =>
        RowImport.write(
          this.#owner.getConnection(),
          { name: table, columns: [...baseDocumentColumns, "_doc"], key: ["id"] },
          rows.map((row) => ({ ...row, _doc: assertStorableJson(JSON.stringify(row._doc), table) })),
          { _doc: this.#dialect.docValuePlaceholder() },
        ),
      );
    if (this.#owner.transaction) await this.#owner.transaction(write);
    else await write();
  }

  #newDocument(data: DocumentRecord, now: number) {
    const id = data.id ?? createDocumentId(now);
    if (!isDocumentId(id)) throw new DocumentStoreError("invalidDocument", `Invalid ID value: ${id}`);
    return this.#store.hydrate(
      this.#codec.prepareDocument({
        ...plainFieldsOf(data),
        id,
        createdAt: data.createdAt ?? dayjs(now),
        updatedAt: data.updatedAt ?? dayjs(now),
      }),
    );
  }

  #rowOf(doc: DocumentRecord, stored?: DocumentRecord) {
    this.#codec.assertStorable(doc, stored);
    return this.#codec.toRow(doc);
  }

  async upsertById(
    data: DocumentRecord & { id: string },
    { preserveTimestamps = false, where, withRemoved }: UpsertByIdOptions = {},
  ) {
    if (!isDocumentId(data.id)) throw new DocumentStoreError("invalidDocument", `Invalid ID value: ${data.id}`);
    const now = dayjs();
    const keepsCreatedAt = preserveTimestamps && data.createdAt != null;
    const prepared = this.#codec.prepareDocument({
      ...plainFieldsOf(data),
      createdAt: keepsCreatedAt ? data.createdAt : now,
      updatedAt: preserveTimestamps ? (data.updatedAt ?? now) : now,
    });
    const row = this.#rowOf(prepared);
    const kept = keepsCreatedAt ? `"createdAt" = excluded."createdAt", ` : "";
    const update = `DO UPDATE SET ${kept}"updatedAt" = excluded."updatedAt", "removedAt" = excluded."removedAt", "_doc" = excluded."_doc"`;
    if (where) return await this.#upsertWhere(data.id, row, update, where, { withRemoved });
    const statement = this.#owner.getConnection().prepare(
      `INSERT INTO ${quoteIdent(this.#store.table)} ("id", "createdAt", "updatedAt", "removedAt", "_doc") VALUES (?, ?, ?, ?, ${this.#dialect.docValuePlaceholder()})
           ON CONFLICT("id") ${update} RETURNING "createdAt"`,
    );
    const stored = await this.#unique.guard(() =>
      statement.get<{ createdAt: number | string }>(row.id, row.createdAt, row.updatedAt, row.removedAt, row._doc),
    );
    const createdAt = Number(stored?.createdAt ?? row.createdAt);
    return this.#rows.withStoredRow(this.#store.hydrate({ ...prepared, createdAt: dayjs(createdAt) }), {
      ...row,
      createdAt,
    });
  }

  // Postgres reads a bare column in ON CONFLICT's WHERE as ambiguous between the stored row and `excluded`, so the
  // condition reads the stored row through a subquery that names its columns alone.
  async #upsertWhere(id: string, row: StoredRow, update: string, where: DocumentQuery, scope: DocumentScopeOptions) {
    const { where: condition, params } = this.#scope.writeQuery(where, "upsertById", scope);
    const table = quoteIdent(this.#store.table);
    const columns = [...baseDocumentColumns, "_doc"].map(
      (column) => `${table}.${quoteIdent(column)} AS ${quoteIdent(column)}`,
    );
    const statement = this.#owner
      .getConnection()
      .prepare(
        this.#dialect.upsertRow(
          this.#store.table,
          `${update} WHERE EXISTS (SELECT 1 FROM (SELECT ${columns.join(", ")}) AS "stored" WHERE ${condition})`,
        ),
      );
    const values = [id, row.createdAt, row.updatedAt, row.removedAt, row._doc, ...params];
    const written = await this.#unique.guard(() => statement.get<{ inserted: boolean | number }>(...values));
    if (!written) return { acknowledged: true, matchedCount: 0, modifiedCount: 0, upsertedId: null };
    const inserted = Boolean(Number(written.inserted));
    return {
      acknowledged: true,
      matchedCount: inserted ? 0 : 1,
      modifiedCount: 1,
      upsertedId: inserted ? id : null,
    };
  }

  async update(id: string, changes: DocumentRecord, options: WriteHookOptions = {}) {
    const patch = plainFieldsOf(changes);
    const current = await this.#pickByIdForWrite(id);
    if (options.expected) this.#assertUnchanged(id, options.expected, DocumentWriter.#storedRowOf(current));
    const unset = UnsetFields.of(current).filter((field) => !Object.hasOwn(patch, field));
    return await this.#writeUpdatedDocument(id, { ...current, ...patch, id }, current, unset, options);
  }

  /** `change` runs once, on what is stored: from this read to the commit no other write reaches the row. */
  async change(id: string, change: (doc: DocumentRecord) => unknown) {
    const write = async () => {
      const doc = await this.#pickByIdForWrite(id, { isLocked: true });
      if (change(doc) !== doc)
        throw new DocumentStoreError(
          "invalidDocument",
          `a change of a ${this.#store.table} returns the document it was given, at once: load what it needs before it`,
        );
      return await (doc as { save: () => Promise<DocumentRecord> }).save();
    };
    return this.#owner.transaction ? await this.#owner.transaction(write) : await write();
  }

  /** Removes each of `ids` as `remove` does one, all or none, and answers in their order. */
  async removeMany(ids: string[]) {
    const remove = async () => await this.#removeAll([...new Set(ids)]);
    return this.#owner.transaction ? await this.#owner.transaction(remove) : await remove();
  }

  async #removeAll(ids: string[]) {
    const read = new Map<string, DocumentRecord>();
    //? Locked in id order, so that two that hold rows in common wait in line, not for each other.
    for (const part of DocumentWriter.#batchesOf([...ids].sort()))
      for (const doc of await this.#findForWrite(DocumentWriter.#idIn(part), { sort: { id: 1 }, isLocked: true }))
        read.set(String(doc.id), doc);
    const missing = ids.find((id) => !read.has(id));
    if (missing !== undefined) throw this.#missed(missing);
    const removedAt = dayjs();
    const options = { runSaveHooks: false, crudType: "remove", touchedAt: removedAt } as const;
    const removals: UpdateDraft[] = [];
    for (const id of ids) {
      const current = read.get(id) as DocumentRecord;
      removals.push(
        await this.#draftUpdate(id, { ...current, removedAt, id }, current, UnsetFields.of(current), options),
      );
    }
    const stored = await this.#writeAll(removals);
    const docs: DocumentRecord[] = [];
    for (const removal of removals)
      docs.push(await this.#endUpdate(removal, stored.get(removal.id) as StoredRow, options));
    return docs;
  }

  /** One statement for the rows whose changes are the same, up to a batch of them. */
  async #writeAll(drafts: UpdateDraft[]) {
    const alike = new Map<string, { changes: RowChanges; ids: string[] }>();
    for (const { id, original, row, left } of drafts) {
      const changes = this.#changesOf(original, row, left, { touch: true });
      const key = JSON.stringify([changes.assignments, changes.params]);
      const group = alike.get(key);
      if (group) group.ids.push(id);
      else alike.set(key, { changes, ids: [id] });
    }
    const stored = new Map<string, StoredRow>();
    for (const { changes, ids } of alike.values())
      for (const part of DocumentWriter.#batchesOf(ids)) {
        const places = part.map(() => "?").join(", ");
        const statement = this.#prepare(
          `UPDATE ${quoteIdent(this.#store.table)} SET ${changes.assignments.join(", ")} WHERE "id" IN (${places}) AND "removedAt" IS NULL RETURNING ${WHOLE_ROW}`,
        );
        const rows = await this.#unique.guard(() => statement.all<SqliteDocumentRow>(...changes.params, ...part));
        for (const row of rows) stored.set(row.id, row);
      }
    const missing = drafts.find(({ id }) => !stored.has(id));
    if (missing) throw this.#missed(missing.id);
    return stored;
  }

  static *#batchesOf(ids: string[]) {
    for (let start = 0; start < ids.length; start += DocumentWriter.#insertBatchRows)
      yield ids.slice(start, start + DocumentWriter.#insertBatchRows);
  }

  static #idIn(ids: string[]): DocumentQuery {
    return { id: documentQueryHelper.oneOf(ids) };
  }

  //? A transaction on SQLite is the only writer; one on Postgres shares a row it only read, so that read locks it.
  async #findForWrite(query?: DocumentQuery, { isLocked, ...options }: FindManyOptions & { isLocked?: boolean } = {}) {
    const { tail, args } = this.#scope.listQuery(query, options);
    const lock = isLocked && this.#dialect.name === "postgres" ? " FOR UPDATE" : "";
    const rows = await this.#prepare(`SELECT ${WHOLE_ROW} ${tail}${lock}`).all<SqliteDocumentRow>(...args);
    return rows.map((row) => this.#rows.withStoredRow(this.#store.hydrate(this.#codec.fromRow(row)), row));
  }

  async #findOneForWrite(query?: DocumentQuery, options: FindOneOptions & { isLocked?: boolean } = {}) {
    return (
      (await this.#findForWrite(query, { ...options, limit: 1, sample: options.sample ? 1 : undefined })).at(0) ?? null
    );
  }

  async #pickByIdForWrite(id: string, options: { isLocked?: boolean } = {}) {
    const doc = await this.#findOneForWrite({ id } as DocumentQuery, options);
    if (!doc) throw this.#missed(id);
    return doc;
  }

  #missed(id: string) {
    const refName = this.#store.table;
    return new NoDocumentError(`No Document (${refName}): ${id}`, { lookup: { refName, id } });
  }

  async #writeUpdatedDocument(
    id: string,
    data: DocumentRecord,
    originalData: DocumentRecord,
    unset: string[],
    options: WriteHookOptions = {},
  ) {
    const { touch = true, expected } = options;
    const draft = await this.#draftUpdate(id, data, originalData, unset, options);
    const stored = await this.#writeChanges(id, originalData, draft.row, draft.left, { touch, expected });
    return await this.#endUpdate(draft, stored, options);
  }

  /** What is to be stored, once the hooks before the write have run. */
  async #draftUpdate(
    id: string,
    data: DocumentRecord,
    originalData: DocumentRecord,
    unset: string[],
    { runSaveHooks = true, crudType = "update", touch = true, touchedAt = dayjs() }: DraftOptions,
  ): Promise<UpdateDraft> {
    const updatedAt = touch ? touchedAt : originalData.updatedAt;
    const prepared = this.#codec.prepareDocument({ ...data, id, updatedAt }, originalData);
    this.#assertImmutableUnchanged(prepared, originalData, data);
    const doc = this.#store.hydrate(prepared, originalData);
    const refused = DocumentWriter.#refusedDefaults(data, prepared);
    DocumentWriter.#holdUnset(doc, originalData, new Set([...unset, ...refused]));
    // `update()` re-read the row rather than trusting the caller's document, so this is the stored pre-state.
    const previous = originalData;
    if (runSaveHooks) await this.#runHooks("save", crudType, doc, "pre", previous);
    await this.#runHooks(crudType, crudType, doc, "pre", previous);
    //? Stored, a stand-in would pass for a value: a migration that fills the field in where it is empty skips the row,
    //? and one that moves the field moves that instead. One its own field refuses would refuse the next save as well.
    const left = new Set([...UnsetFields.of(doc), ...refused.filter((field) => doc[field] === originalData[field])]);
    return { id, doc, original: originalData, row: this.#rowOf(doc, originalData), left };
  }

  async #endUpdate(
    { id, doc, original: previous, row, left }: UpdateDraft,
    stored: StoredRow,
    { runSaveHooks = true, crudType = "update" }: WriteHookOptions,
  ) {
    this.#adoptConcurrent(doc, row, { ...stored, id }, left);
    await this.#written(doc, previous);
    await this.#runHooks(crudType, crudType, doc, "post", previous);
    if (runSaveHooks) await this.#runHooks("save", crudType, doc, "post", previous);
    return this.#rows.withStoredRow(doc, stored);
  }

  static #holdUnset(doc: DocumentRecord, read: DocumentRecord, fields: ReadonlySet<string>) {
    UnsetFields.hold(doc, fields.size ? Object.fromEntries([...fields].map((key) => [key, read[key]])) : undefined);
  }

  /** The fields read as a default they do not take themselves, such as `""` for an enum, which `prepared` holds as null. */
  static #refusedDefaults(data: DocumentRecord, prepared: DocumentRecord) {
    return Object.keys(prepared).filter((field) => prepared[field] === null && data[field] != null);
  }

  /**
   * Merges only the fields that changed into the stored `_doc`, so a concurrent write to another field survives. A key
   * the stored row lacks is written out, which is what `q.missing` tells rows from before a field existed apart by,
   * except the stand-in of a field in `left`: the row goes on without a value there. What nobody assigned is written
   * out only while the row still lacks the key, or still holds what was read where the read filled in a value inside it.
   */
  #changesOf(
    original: DocumentRecord,
    written: StoredRow,
    left: ReadonlySet<string>,
    { touch }: { touch: boolean },
  ): RowChanges {
    const held = (original as Record<symbol, StoredRead | undefined>)[StoredRows.storedRow];
    const readAs = this.#codec.toRow(original);
    const read = held && !("columns" in held) ? held : readAs;
    const before = StoredRows.encodedFields(read);
    const standIns = StoredRows.encodedFields(readAs);
    const after = StoredRows.encodedFields(written);
    //? Self-assigned untouched, so a write that landed after the read keeps the updatedAt it stamped.
    const assignments = [touch ? `"updatedAt" = ?` : `"updatedAt" = "updatedAt"`];
    const params: unknown[] = touch ? [written.updatedAt] : [];
    for (const column of ["createdAt", "removedAt"] as const) {
      if (before.get(column) === after.get(column)) continue;
      assignments.push(`${quoteIdent(column)} = ?`);
      params.push(written[column]);
    }
    const payload = JSON.parse(written._doc) as Record<string, unknown>;
    const set: [string, string][] = [];
    const missing: [string, string][] = [];
    const filled: [string, string][] = [];
    const removed: string[] = [];
    for (const field of new Set([...before.keys(), ...after.keys()])) {
      if (baseDocumentColumns.has(field) || before.get(field) === after.get(field)) continue;
      if (left.has(field) && after.get(field) !== "null") continue;
      if (!after.has(field)) {
        removed.push(field);
        continue;
      }
      const isAsRead = (standIns.get(field) ?? "null") === after.get(field);
      const unassigned = before.has(field) ? isAsRead && filled : (isAsRead || left.has(field)) && missing;
      (unassigned || set).push([field, JSON.stringify(payload[field])]);
    }
    if (set.length || missing.length || filled.length || removed.length) {
      const merged = this.#dialect.mergeDocument(set, removed, missing, { read: read._doc, fields: filled });
      assignments.push(`"_doc" = ${merged.sql}`);
      params.push(...merged.params);
    }
    return { assignments, params, read };
  }

  /** Answers the row as it is then stored; one removed since the read is no longer there to write. */
  async #writeChanges(
    id: string,
    original: DocumentRecord,
    written: StoredRow,
    left: ReadonlySet<string>,
    { touch, expected }: { touch: boolean; expected?: ReadValues },
  ) {
    const { assignments, params, read } = this.#changesOf(original, written, left, { touch });
    const same = expected ? ` AND "_doc" = ${this.#dialect.docValuePlaceholder()}` : "";
    const statement = this.#owner
      .getConnection()
      .prepare(
        `UPDATE ${quoteIdent(this.#store.table)} SET ${assignments.join(", ")} WHERE "id" = ? AND "removedAt" IS NULL${same} RETURNING "createdAt", "updatedAt", "removedAt", "_doc"`,
      );
    if (!expected) {
      const stored = await this.#unique.guard(() => statement.get<StoredRow>(...params, id));
      if (!stored) throw this.#missed(id);
      return stored;
    }
    //? Compared whole and tried again, since the databases differ on when two JSON values are equal: a write to another
    //? field meanwhile is no conflict.
    let at = read;
    for (let turn = 0; turn < DocumentWriter.#overtakenTurns; turn += 1) {
      const stored = await this.#unique.guard(() => statement.get<StoredRow>(...params, id, at._doc));
      if (stored) return stored;
      at = DocumentWriter.#storedRowOf(await this.#pickByIdForWrite(id));
      this.#assertUnchanged(id, expected, at);
    }
    throw DocumentWriter.#overtaken([...expected.keys()]);
  }

  static #storedRowOf(doc: DocumentRecord) {
    return (doc as Record<symbol, StoredRow>)[StoredRows.storedRow];
  }

  #assertUnchanged(id: string, expected: ReadValues, stored: StoredRow) {
    const fields = this.#rows.changedSince(expected, stored, id);
    if (fields.length) throw DocumentWriter.#overtaken(fields);
  }

  static #overtaken(fields: string[]) {
    return new Err.Conflict("base.error.changedMeanwhile", { field: fields.join(", ") });
  }

  // Another write that landed after the read is in the stored row alone, and hooks and live rooms are told of `doc`.
  #adoptConcurrent(doc: DocumentRecord, written: StoredRow, stored: SqliteDocumentRow, left: ReadonlySet<string>) {
    const [ours, kept] = [StoredRows.encodedFields(written), StoredRows.encodedFields(stored)];
    const unset = new Set([...left].filter((key) => (kept.get(key) ?? "null") === "null"));
    const isAnothers = (key: string) => !unset.has(key) && (left.has(key) || ours.get(key) !== kept.get(key));
    const fields = [...new Set([...ours.keys(), ...kept.keys()])].filter(isAnothers);
    if (Number(stored.updatedAt) !== Number(written.updatedAt)) fields.push("updatedAt");
    if (fields.length) {
      const fresh = this.#codec.fromRow(stored) as DocumentRecord;
      for (const field of fields) doc[field] = fresh[field];
    }
    //? Still noted as assigned, a field stored by now would be written again by the next save, over another's change.
    DocumentWriter.#holdUnset(doc, doc, unset);
  }

  // The document path only, as mongoose exempts `bulkWrite`; checked before save hooks so the error names the
  // caller's change, not a hook's.
  #assertImmutableUnchanged(prepared: DocumentRecord, originalData: DocumentRecord, data: DocumentRecord) {
    this.#immutableKeys ??= Object.entries(this.#store.database.doc[FIELD_META])
      .filter(([, fieldMeta]) => fieldMeta.getProps().immutable)
      .map(([key]) => key);
    if (!this.#immutableKeys.length) return;
    const changed = this.#immutableKeys.filter(
      (key) => data[key] !== originalData[key] && jsonStr(prepared[key]) !== jsonStr(originalData[key]),
    );
    if (!changed.length) return;
    // The values are left out: an immutable field may also be `field.secret`.
    throw new Err(
      "base.error.immutableField",
      { field: changed.join(", ") },
      { details: { model: this.#store.table, id: String(prepared.id) } },
    );
  }

  async #runHooks(
    saveType: "save" | "create" | "update" | "remove",
    crudType: "create" | "update" | "remove",
    doc: DocumentRecord,
    phase: "pre" | "post",
    previous?: DocumentRecord,
  ) {
    const hooks =
      phase === "pre" ? this.#store.schema.preHooks.get(saveType) : this.#store.schema.postHooks.get(saveType);
    for (const hook of hooks ?? []) {
      const run = () => hook.call(doc, () => undefined, crudType, previous);
      if (phase === "post") await this.#owner.afterCommit(run);
      else await run();
    }
  }

  #insertStmt() {
    return this.#prepare(this.#insertManySql(1));
  }

  #insertManySql(rowNum: number) {
    const values = `(?, ?, ?, ?, ${this.#dialect.docValuePlaceholder()})`;
    return `INSERT INTO ${quoteIdent(this.#store.table)} ("id", "createdAt", "updatedAt", "removedAt", "_doc") VALUES ${Array.from({ length: rowNum }, () => values).join(", ")}`;
  }
}
