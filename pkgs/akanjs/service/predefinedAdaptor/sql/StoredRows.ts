import { FIELD_META } from "akanjs/base";
import type { Logger } from "akanjs/common";
import { baseDocumentColumns } from "akanjs/document";
import { UnsetFields } from "../../../common/unsetFields";
import { DocumentStoreError } from "../../documentStoreError";
import type { DocumentRowCodec } from "./DocumentRowCodec";
import type { ProjectedColumns } from "./ProjectedColumns";
import type { SqlDocumentStore } from "./SqlDocumentStore";
import type {
  DocumentDatabaseOwner,
  DocumentRecord,
  ProjectedSqliteDocumentRow,
  ReadValues,
  SqliteDocumentRow,
} from "./types";
import { isLostInJson, stableJson } from "./values";

export type StoredRow = Omit<SqliteDocumentRow, "id">;

// A field outside `columns` was never read: a save's comparison sees it only on a document that was given one.
interface ProjectedRead {
  row: ProjectedSqliteDocumentRow;
  columns: ProjectedColumns;
}

export type StoredRead = StoredRow | ProjectedRead;

// `within` is the open transaction that saved them: until it commits, a caller outside it goes by `before`.
interface SavedFields {
  fields: Map<string, string>;
  /** The row each saved field was stored in, which a hook may have given another value than the document holds. */
  storedIn: Map<string, StoredRead>;
  within?: object;
  before?: SavedFields;
}

export class StoredRows {
  /** The row a document was read or last written as. */
  static readonly storedRow = Symbol("akan.storedRow");
  /** Set on a document read as removed, which only a `withRemoved` read hands out. */
  static readonly readRemoved = Symbol("akan.readRemoved");
  static readonly #savedFields = Symbol("akan.savedFields");
  readonly #owner: DocumentDatabaseOwner;
  readonly #store: SqlDocumentStore;
  readonly #codec: DocumentRowCodec;
  readonly #logger: Logger;
  #warnedUnread = false;

  constructor(owner: DocumentDatabaseOwner, store: SqlDocumentStore, codec: DocumentRowCodec, logger: Logger) {
    this.#owner = owner;
    this.#store = store;
    this.#codec = codec;
    this.#logger = logger;
  }

  /** Has `write` store what changed since `doc` was read or last saved, and its next save start from there. */
  async save<Result extends object>(doc: DocumentRecord, write: (changes: DocumentRecord) => Promise<Result>) {
    const held = StoredRows.encodedFields(this.#codec.toRow(doc));
    const before = this.#savedOf(doc);
    const changes = this.#changesOf(doc, held, before);
    const result = await write(changes);
    const storedIn = new Map(before?.storedIn);
    const stored = (result as Record<symbol, StoredRead | undefined>)[StoredRows.storedRow];
    if (stored) for (const field of Object.keys(changes)) storedIn.set(field, stored);
    const saved: SavedFields = { fields: held, storedIn, within: this.#owner.transactionKey?.(), before };
    Object.defineProperty(doc, StoredRows.#savedFields, { value: saved, configurable: true });
    await this.#owner.afterCommit(
      () => {
        saved.within = undefined;
        saved.before = undefined;
      },
      { first: true },
    );
    return result;
  }

  #savedOf(doc: DocumentRecord) {
    const within = this.#owner.transactionKey?.();
    let saved = (doc as Record<symbol, SavedFields | undefined>)[StoredRows.#savedFields];
    while (saved?.within && saved.within !== within) saved = saved.before;
    return saved;
  }

  // A document with no stored row — built rather than read — changes every field it holds.
  #changesOf(doc: DocumentRecord, held: Map<string, string>, saved?: SavedFields): DocumentRecord {
    const read = saved?.fields ?? this.#readFieldsOf(doc);
    if (!read) {
      this.#warnUnread();
      return doc;
    }
    const changes: DocumentRecord = {};
    const unset = new Set(UnsetFields.of(doc));
    for (const field of new Set([...read.keys(), ...held.keys()]))
      if (!unset.has(field) && (read.get(field) !== held.get(field) || isLostInJson(doc[field])))
        changes[field] = doc[field];
    //? Compared, a field set to what it read as while unset would look unchanged.
    for (const field of UnsetFields.givenOn(doc)) if (!saved?.storedIn.has(field)) changes[field] = doc[field];
    return changes;
  }

  /** A changed field its read left out is not among them, as nobody can say it changed; one of `reliedOn` is refused. */
  readValuesOf(doc: DocumentRecord, changed: string[], reliedOn: readonly string[] = []): ReadValues {
    const read = (doc as Record<symbol, StoredRead | undefined>)[StoredRows.storedRow];
    if (!read)
      throw new DocumentStoreError(
        "invalidDocument",
        `a ${this.#store.table} that was never read cannot be saved with refuseOverwrite: it holds nothing to compare`,
      );
    const storedIn = this.#savedOf(doc)?.storedIn;
    const byRow = Map.groupBy(new Set([...changed, ...reliedOn]), (field) => storedIn?.get(field) ?? read);
    const values = new Map(
      [...byRow].flatMap(([row, names]) => {
        const known = "columns" in row ? names.filter((field) => row.columns.fields.includes(field)) : names;
        const held = this.#encodedRow(row, String(doc.id));
        return known.map((field) => [field, held.get(field)] as const);
      }),
    );
    const declared = this.#store.database.doc[FIELD_META];
    const unread = reliedOn.filter(
      (field) => !values.has(field) || !Object.hasOwn(declared, field) || baseDocumentColumns.has(field),
    );
    if (unread.length)
      throw new DocumentStoreError(
        "invalidDocument",
        `refuseOverwrite cannot compare ${unread.join(", ")} of this ${this.#store.table}: only a field it was read with can be named`,
      );
    return values;
  }

  /** The fields of `expected` that `stored` holds another value of. */
  changedSince(expected: ReadValues, stored: StoredRow, id: string) {
    const values = this.#encodedRow(stored, id);
    return [...expected].filter(([field, value]) => values.get(field) !== value).map(([field]) => field);
  }

  // Round-tripped so read-filled defaults and nested models rebuilt in declared order compare equal to themselves.
  #readFieldsOf(doc: DocumentRecord) {
    const stored = (doc as Record<symbol, StoredRead | undefined>)[StoredRows.storedRow];
    if (!stored) return null;
    return this.#encodedRow(stored, String(doc.id));
  }

  #encodedRow(stored: StoredRead, id: string) {
    return StoredRows.encodedFields(this.#codec.toRow(this.hydrateStored(stored, id)));
  }

  hydrateStored(stored: StoredRead, id: string) {
    return this.#store.hydrate(
      "columns" in stored
        ? this.#codec.fromProjectedRow(stored.row, stored.columns)
        : this.#codec.fromRow({ ...stored, id }),
      undefined,
      { track: false },
    );
  }

  // Key order is left out of the comparison: jsonb stores an object's keys in an order of its own.
  static encodedFields({ createdAt, removedAt, _doc }: StoredRow) {
    const fields = new Map(
      Object.entries(JSON.parse(_doc) as Record<string, unknown>).map(([field, value]) => [field, stableJson(value)]),
    );
    fields.set("createdAt", String(createdAt));
    fields.set("removedAt", String(removedAt ?? null));
    return fields;
  }

  #warnUnread() {
    if (process.env.NODE_ENV === "production" || this.#warnedUnread) return;
    this.#warnedUnread = true;
    this.#logger.warn(
      `A ${this.#store.table} document that was never read was saved, so every field it holds was written, undoing what ` +
        `other writes changed since it was built. Read the document before changing it, or write the fields with ` +
        `updateById().`,
    );
  }

  withStoredRow<Doc extends object>(doc: Doc, row: StoredRead): Doc {
    Object.defineProperty(doc, StoredRows.storedRow, { value: row, configurable: true });
    return doc;
  }

  /** `doc` given everything `fresh` was read with, so its next save starts from there. */
  refreshed<Doc extends DocumentRecord>(doc: Doc, fresh: DocumentRecord & Record<symbol, StoredRead>): Doc {
    Object.assign(doc, fresh);
    UnsetFields.hold(doc, UnsetFields.standInsOf(fresh));
    Reflect.deleteProperty(doc, StoredRows.readRemoved);
    Reflect.deleteProperty(doc, StoredRows.#savedFields);
    return this.withStoredRow(doc, fresh[StoredRows.storedRow]);
  }

  // Marked on both read paths: a model with a `field.secret` reads every document projected.
  readAs<Doc extends object>(doc: Doc, { removedAt }: { removedAt?: unknown }): Doc {
    if (removedAt != null) Object.defineProperty(doc, StoredRows.readRemoved, { value: true, configurable: true });
    return doc;
  }

  // A removed row is outside the write path's scope, where `update` would answer a misleading NoDocumentError.
  assertLiveRow(doc: DocumentRecord) {
    if (!(doc as Record<symbol, unknown>)[StoredRows.readRemoved]) return;
    throw new DocumentStoreError(
      "invalidDocument",
      `read-only: a removed ${this.#store.table} is revived with updateById(id, { removedAt: null }, { withRemoved: true })`,
    );
  }
}
