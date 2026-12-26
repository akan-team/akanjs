import { type Cls, LOADER_META, type PromiseOrObject } from "akanjs/base";
import { applyMixins } from "akanjs/common";
import type { DocumentModel, QueryOf } from "akanjs/constant";
import type { CacheDatabase, QueryMethodPart } from "./database";
import type { DataLoader } from "./dataLoader";
import type { DocumentGroup, GroupOptions, LatestPerOptions } from "./documentGroup";
import type {
  DocumentBatchOptions,
  DocumentPurgeOptions,
  DocumentQuery,
  DocumentScopeOptions,
  DocumentTouchOptions,
  DocumentUpdateInput,
  DocumentUpdateOptions,
} from "./documentQuery";
import type { SchemaOf } from "./documentSchema";
import type { FilterCls, FilterQueryOf, FilterSortOf } from "./filterMeta";
import { type LoaderBuilder, makeLoaderBuilder, type ModelCls } from "./loaderInfo";
import type { DocumentProjection } from "./types";

export type CRUDEventType = "create" | "update" | "remove";
export type SaveEventType = "save" | CRUDEventType;
export type SaveEventListener<Doc> = (doc: Doc, type: CRUDEventType, previous?: Doc) => PromiseOrObject<void>;

interface DefaultMdlStats<
  TDocument,
  TSchema,
  _Partial extends Partial<TSchema> = Partial<TSchema>,
  _FilterQuery extends DocumentQuery<TSchema> = DocumentQuery<TSchema>,
  _Projection = DocumentProjection<TSchema>,
> {
  pickOneAndWrite: (query: _FilterQuery, rawData: _Partial, options?: DocumentTouchOptions) => Promise<TDocument>;
  pickAndWrite: (docId: string, rawData: _Partial, options?: DocumentTouchOptions) => Promise<TDocument>;
  pickOne: (query: _FilterQuery, projection?: _Projection) => Promise<TDocument>;
  pickById: (docId: string | undefined, projection?: _Projection) => Promise<TDocument>;
  sample: (query: _FilterQuery, size?: number) => Promise<TDocument[]>;
  sampleOne: (query: _FilterQuery) => Promise<TDocument | null>;
  listenPre: (eventType: SaveEventType, listener: SaveEventListener<TDocument>) => () => void;
  listenPost: (eventType: SaveEventType, listener: SaveEventListener<TDocument>) => () => void;
}
export interface UpdateResult {
  acknowledged: boolean;
  matchedCount: number;
  modifiedCount: number;
  upsertedId?: string | null;
}
export interface BulkWriteOperation<Raw, _RawDoc = DocumentModel<Raw>, _RawQuery = DocumentQuery<_RawDoc>> {
  updateOne: {
    filter: _RawQuery;
    update: DocumentUpdateInput<_RawDoc>;
    upsert?: boolean;
  };
}
type FindManyChain<Doc> = Promise<Doc[]> & {
  sort(sort: Record<string, 1 | -1>): FindManyChain<Doc>;
  skip(skip: number): FindManyChain<Doc>;
  limit(limit: number): FindManyChain<Doc>;
  select(projection?: unknown): FindManyChain<Doc>;
  /**
   * The rows that matched when it started, in order and as they are when read, `size` at a time (500 when left out).
   * Other requests are answered between two batches; a row removed meanwhile is left out.
   */
  batches(size?: number): AsyncGenerator<Doc[], void>;
};
type FindOneChain<Doc> = Promise<Doc | null> & {
  sort(sort: Record<string, 1 | -1>): FindOneChain<Doc>;
  skip(skip: number): FindOneChain<Doc>;
  select(projection?: unknown): FindOneChain<Doc>;
};
export type Mdl<
  Doc,
  Raw,
  _RawDoc = DocumentModel<Raw>,
  _RawQuery extends DocumentQuery<_RawDoc> = DocumentQuery<_RawDoc>,
  _Projection extends DocumentProjection<Raw> = DocumentProjection<Raw>,
> = DefaultMdlStats<Doc, _RawDoc, Partial<_RawDoc>, _RawQuery, _Projection> & {
  refName: string;
  new (data: Partial<_RawDoc> | Partial<Doc>): Doc;
  find(query: _RawQuery, projection?: _Projection | null, options?: DocumentScopeOptions): FindManyChain<Doc>;
  findOne(query: _RawQuery, projection?: _Projection | null, options?: DocumentScopeOptions): FindOneChain<Doc>;
  findById(
    id: string | undefined,
    projection?: _Projection | null,
    options?: DocumentScopeOptions,
  ): Promise<Doc | null>;
  count(query: _RawQuery, options?: DocumentScopeOptions): Promise<number>;
  exists(query: _RawQuery, options?: DocumentScopeOptions): Promise<string | null>;
  /** One statement counting the live rows the query matches, group by group, ordered by day and then by key. */
  group<const Options extends GroupOptions<_RawDoc>>(
    query: _RawQuery,
    options: Options,
  ): Promise<DocumentGroup<_RawDoc, Options>[]>;
  /** For each value of a field, the newest live row the query matches, newest first; a row without a value has none. */
  latestPer(query: _RawQuery, options: LatestPerOptions<_RawDoc>): Promise<Doc[]>;
  // `Many`/`One` stay spelled out here. A bare `update`/`remove` would read like the document-path `update(id)` and
  // `doc.remove()` while silently hitting every match — the one place the `find`/`findOne` split is worth breaking.
  updateOne(
    query: _RawQuery,
    update: DocumentUpdateInput<_RawDoc>,
    options?: DocumentUpdateOptions,
  ): Promise<UpdateResult>;
  updateMany(
    query: _RawQuery,
    update: DocumentUpdateInput<_RawDoc>,
    options?: DocumentScopeOptions & DocumentTouchOptions & DocumentBatchOptions,
  ): Promise<UpdateResult>;
  removeOne(query: _RawQuery): Promise<UpdateResult>;
  removeMany(query: _RawQuery, options?: DocumentBatchOptions): Promise<UpdateResult>;
  /** Deletes every row the query matches, removed ones too, and answers how many: no hook, cascade or undo. */
  purgeMany(query: _RawQuery, options?: DocumentPurgeOptions): Promise<number>;
  updateById(id: string, update: DocumentUpdateInput<_RawDoc>, options?: DocumentUpdateOptions): Promise<UpdateResult>;
  removeById(id: string): Promise<UpdateResult>;
  /**
   * The same write, over a stored row only when the row matches `where`, a removed row only with `withRemoved`; a free
   * id is inserted. `modifiedCount` is 0 when the stored row did not match, and `upsertedId` is set on an insert.
   */
  upsertById(
    data: Partial<_RawDoc> & { id: string },
    options: { where: _RawQuery; withRemoved?: boolean; preserveTimestamps?: boolean },
  ): Promise<UpdateResult>;
  /**
   * Writes the record as the row under its own id, a new one or in place of the stored one, with no hook: a sync's or a
   * backfill's write, which may run twice. `preserveTimestamps` keeps its `createdAt` and `updatedAt`.
   */
  upsertById(data: Partial<_RawDoc> & { id: string }, options?: { preserveTimestamps?: boolean }): Promise<Doc>;
  bulkWrite(operations: BulkWriteOperation<Raw, _RawDoc, _RawQuery>[]): Promise<UpdateResult>;
};

interface IntoConstantModel<T extends string, _CapitalizedRefName extends string, Raw, Insight> {
  refName: T;
  _CapitalizedRefName: _CapitalizedRefName;
  _Full: Raw;
  _Insight: Insight;
}
type NoInferType<T> = [T][T extends unknown ? 0 : never];
type IntoModelActions<
  T extends string,
  _CapitalizedRefName extends string,
  Doc,
  Raw,
  //* `insight` accumulates into a plain record, never a hydrated document, so it lands as DocumentModel<Insight>.
  Insight,
  _Query,
  _Sort,
  _QueryOfDoc = QueryOf<Doc>,
> = {
  [key in _CapitalizedRefName]: Mdl<Doc, Raw>;
} & {
  [key in `${Uncapitalize<_CapitalizedRefName>}Loader`]: DataLoader<string, Doc, string>;
} & {
  [key in `${Uncapitalize<_CapitalizedRefName>}Cache`]: CacheDatabase<T>;
} & {
  [K in `get${_CapitalizedRefName}`]: (id: string) => Promise<Doc>;
} & {
  [K in `load${_CapitalizedRefName}`]: (id?: string) => Promise<Doc | null>;
} & {
  [K in `load${_CapitalizedRefName}Many`]: (ids: string[]) => Promise<Doc[]>;
} & {
  [K in `create${_CapitalizedRefName}`]: (data: Partial<Doc>) => Promise<Doc>;
} & {
  [K in `update${_CapitalizedRefName}`]: (id: string, data: Partial<Doc>) => Promise<Doc>;
} & {
  [K in `remove${_CapitalizedRefName}`]: (id: string) => Promise<Doc>;
} & QueryMethodPart<_Query, _Sort, Raw, Doc, DocumentModel<Insight>, unknown, unknown, _QueryOfDoc>;

export const into = <
  Doc,
  FilterRef extends FilterCls,
  T extends string,
  Raw,
  Insight,
  AddDbModels extends ModelCls[],
  _CapitalizedRefName extends string,
  _QueryOfDoc = QueryOf<Doc>,
  _Query = FilterQueryOf<FilterRef>,
  _Sort = FilterSortOf<FilterRef>,
  _LoaderBuilder extends LoaderBuilder<NoInferType<Doc>> = LoaderBuilder<Doc>,
>(
  docRef: Cls<Doc>,
  filterRef: FilterRef,
  cnst: IntoConstantModel<T, _CapitalizedRefName, Raw, Insight>,
  loaderBuilder: _LoaderBuilder,
  ...addMdls: [...AddDbModels]
) => {
  const loaderInfoMap = loaderBuilder(makeLoaderBuilder<Doc>());
  const libsOnSchemaFns = addMdls.map((mdl) => mdl._onSchema);
  const DefaultModel = Object.assign(class DefaultModel {}, {
    [LOADER_META]: Object.assign({}, ...addMdls.map((mdl) => mdl[LOADER_META]), loaderInfoMap),
    _onSchema(schema: SchemaOf) {
      //
    },
    _libsOnSchema(schema: SchemaOf) {
      libsOnSchemaFns.map((libsOnSchema) => libsOnSchema(schema));
    },
  });
  applyMixins(DefaultModel, addMdls);
  for (const mdl of addMdls)
    for (const [name, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(mdl)))
      if (!["length", "name", "prototype"].includes(name))
        Object.defineProperty(DefaultModel, name, { ...descriptor, configurable: true });
  return DefaultModel as unknown as ModelCls<
    IntoModelActions<T, _CapitalizedRefName, Doc, Raw, Insight, _Query, _Sort, _QueryOfDoc>,
    ReturnType<_LoaderBuilder>
  >;
};
