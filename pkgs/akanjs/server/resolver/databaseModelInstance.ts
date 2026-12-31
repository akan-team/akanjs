import { capitalize, modelNames } from "akanjs/common";
import { type ConstantModel, type QueryOf, resolvePageLimit, resolvePageSkip } from "akanjs/constant";
import {
  CacheDatabase,
  type DatabaseInstance,
  type DatabaseModel,
  type DataInputOf,
  type DataLoader,
  type DocumentBatchOptions,
  type DocumentPurgeOptions,
  type DocumentSchema,
  type DocumentTouchOptions,
  type DocumentUpdateInput,
  type FindQueryOption,
  getFilterMeta,
  getFilterSortByKey,
  getLoaderInfos,
  type ListQueryOption,
  type Mdl,
  NoDocumentError,
  type SaveEventListener,
  type SaveEventType,
} from "akanjs/document";
import {
  adapt,
  type AdaptorCls,
  CacheAdaptorRole,
  type DatabaseAdaptor,
  DatabaseAdaptorRole,
  type DocumentStore,
  DocumentStoreError,
} from "akanjs/service";
import { Exception } from "akanjs/signal";
import { ListRows, type RowsFn } from "./listRows";
import { missedById, modelFacadeOf } from "./modelFacade";
import { addDeclaredLoaders, forgetWritten, idLoaderOf } from "./modelLoaders";
import { schemaListenerOf } from "./modelSchema";
import { manyArgs, type ManyWriteOptions, timedQuery, touchArgs } from "./timedQuery";

const modelQueryOptionsOf = (database: DatabaseModel) => {
  const modelName = database.refName;
  // null (no sort named) lets the store pick relevance for a text search; defaulting to "latest" here would hide it.
  // An unknown key is refused, not ignored: sortKeys reach the client, and a typo must not silently reorder a list.
  const resolveSort = (sortKey?: string | null): { [key: string]: 1 | -1 } | null => {
    if (!sortKey) return null;
    const sort = getFilterSortByKey(database.filter, sortKey) as { [key: string]: 1 | -1 } | undefined;
    if (!sort) {
      const known = Object.keys(getFilterMeta(database.filter).sort).join(", ");
      throw new Exception.BadRequest(`Unknown sort key for ${modelName}: ${sortKey}. Sort by one of: ${known}.`);
    }
    return sort;
  };
  const getListQuery = (query?: QueryOf<any>, queryOption?: ListQueryOption) => ({
    find: query ?? {},
    sort: resolveSort(queryOption?.sort),
    skip: resolvePageSkip(queryOption?.skip),
    // undefined or 0: a server caller naming no page, or asking for every row, gets no ceiling (client paths were
    // clamped by the slice endpoint). An explicit null means "page this, I have no number": the default page size.
    limit: queryOption?.limit === undefined || queryOption.limit === 0 ? 0 : resolvePageLimit(queryOption.limit),
    select: queryOption?.select,
    sample: queryOption?.sample,
  });
  const getFindQuery = (query?: QueryOf<any>, queryOption?: FindQueryOption) => ({
    find: query ?? {},
    sort: resolveSort(queryOption?.sort),
    skip: resolvePageSkip(queryOption?.skip),
    select: queryOption?.select,
    sample: queryOption?.sample ?? false,
  });
  return { getListQuery, getFindQuery };
};

const rowsOf = (modelName: string, getListQuery: ReturnType<typeof modelQueryOptionsOf>["getListQuery"]): RowsFn =>
  async function (this: { __store: DocumentStore }, light, query, queryOption) {
    const { find, sort, skip, limit, sample } = getListQuery(query, queryOption);
    const read = this.__store.textReader?.(light);
    return read ? await timedQuery(modelName, "find", () => read(find, { sort, skip, limit, sample })) : null;
  };

const throwFailedLoad = <Loaded>(loaded: Loaded[]) => {
  const failure = loaded.find((doc) => doc instanceof Error);
  if (failure) throw failure;
  return loaded;
};

type LaterWrite = "change" | "removeMany";
const rowsWriteOf = <Write extends LaterWrite>(store: DocumentStore, name: Write) => {
  const write = store[name];
  if (!write) throw new DocumentStoreError("invalidQuery", `This document store has no \`${name}\``);
  return write.bind(store) as NonNullable<DocumentStore[Write]>;
};

export const databaseModelInstanceOf = (
  constant: ConstantModel,
  database: DatabaseModel,
  schema: DocumentSchema,
): AdaptorCls<DatabaseInstance<any, any, any, any, any, any>> => {
  const [modelName, className]: [string, string] = [database.refName, capitalize(database.refName)];
  const names = modelNames(modelName);
  const { getListQuery, getFindQuery } = modelQueryOptionsOf(database);
  const listenPreHook = schemaListenerOf(schema, "pre");
  const listenPostHook = schemaListenerOf(schema, "post");

  class DatabaseModelInstance extends adapt(names.modelModel, ({ plug }) => ({
    __database: plug(DatabaseAdaptorRole, (database) => database),
    __cache: plug(CacheAdaptorRole, (cache) => new CacheDatabase(modelName, cache)),
    [names.modelCache as never]: plug(CacheAdaptorRole, (cache) => new CacheDatabase(modelName, cache)),
  })) {
    declare readonly __database: DatabaseAdaptor;
    __store!: DocumentStore;
    __model!: Mdl<any, any>;
    __loader!: DataLoader<string, any, string>;
    #stopForgetting = () => {};

    override async onInit() {
      this.__store = this.__database.getStore(constant, database, schema);
      await this.__store.ensure();
      this.__model = modelFacadeOf(this.__store, modelName, listenPreHook, listenPostHook);
      // One instance shared by two callers would carry one's unsaved edits into the other's save.
      const copy = (doc: Record<string, unknown> | null) => (doc ? this.__store.rehydrate(doc) : doc);
      this.__loader = idLoaderOf(this, names.modelLoader, copy);
      Object.assign(this, { [className]: this.__model, [names.modelLoader]: this.__loader });
      this.#stopForgetting = forgetWritten(this, addDeclaredLoaders(this, getLoaderInfos(database.model), copy));
    }

    override onDestroy() {
      this.#stopForgetting();
    }

    async __list(query?: QueryOf<any>, queryOption?: ListQueryOption): Promise<any[]> {
      const { find, sort, skip, limit, sample, select } = getListQuery(query, queryOption);
      return await timedQuery(modelName, "find", () => this.__store.find(find, { sort, skip, limit, sample, select }));
    }
    async __listIds(query?: QueryOf<any>, queryOption?: ListQueryOption): Promise<string[]> {
      const { find, sort, skip, limit, sample } = getListQuery(query, queryOption);
      return await timedQuery(modelName, "findIds", () => this.__store.findIds(find, { sort, skip, limit, sample }));
    }
    async __find(query?: QueryOf<any>, queryOption?: FindQueryOption): Promise<any | null> {
      const { find, sort, skip, sample, select } = getFindQuery(query, queryOption);
      return await timedQuery(modelName, "findOne", () => this.__store.findOne(find, { sort, skip, sample, select }));
    }
    async __findId(query?: QueryOf<any>, queryOption?: FindQueryOption): Promise<string | null> {
      const { find, sort, skip, sample } = getFindQuery(query, queryOption);
      return await timedQuery(modelName, "findId", () => this.__store.findId(find, { sort, skip, sample }));
    }
    async __pick(query?: QueryOf<any>, queryOption?: FindQueryOption): Promise<any> {
      const { find, sort, skip, sample, select } = getFindQuery(query, queryOption);
      return await timedQuery(modelName, "pickOne", () => this.__store.pickOne(find, { sort, skip, sample, select }));
    }
    async __pickId(query?: QueryOf<any>, queryOption?: FindQueryOption): Promise<string> {
      const { find, sort, skip, sample } = getFindQuery(query, queryOption);
      const id = await timedQuery(modelName, "findId", () => this.__store.findId(find, { sort, skip, sample }));
      if (!id) throw new NoDocumentError(`No Document (${database.refName}): ${JSON.stringify(query)}`);
      return id;
    }
    async __exists(query?: QueryOf<any>): Promise<string | null> {
      return await timedQuery(modelName, "exists", () => this.__store.exists(query));
    }
    async __count(query?: QueryOf<any>): Promise<number> {
      return await timedQuery(modelName, "count", () => this.__store.count(query));
    }
    async __insight(query?: QueryOf<any>): Promise<any> {
      return await timedQuery(modelName, "insight", () => this.__store.insight(query));
    }
    listenPre(type: SaveEventType, listener: SaveEventListener<any>) {
      return listenPreHook(type, listener);
    }
    listenPost(type: SaveEventType, listener: SaveEventListener<any>) {
      return listenPostHook(type, listener);
    }
    async __get(id: string) {
      const doc = await this.__loader.load(id);
      if (!doc) throw missedById(database.refName, id);
      return doc;
    }
    async [names.getModel](id: string) {
      return this.__get(id);
    }
    async __load(id?: string) {
      return (id ? await this.__loader.load(id) : null) as unknown;
    }
    async [names.loadModel](id?: string) {
      return this.__load(id);
    }
    async __loadMany(ids: string[]) {
      return throwFailedLoad(await this.__loader.loadMany(ids));
    }
    async [names.loadModelMany](ids: string[]) {
      return this.__loadMany(ids);
    }
    async clone(data: DataInputOf<any, any> & { id: string }) {
      return await timedQuery(modelName, "clone", () => this.__store.clone(data));
    }
    async __create(data: DataInputOf<any, any>) {
      return await timedQuery(modelName, "create", () => this.__store.create(data));
    }
    async [names.createModel](data: DataInputOf<any, any>) {
      return this.__create(data);
    }
    async __createMany(data: DataInputOf<any, any>[]) {
      return await timedQuery(modelName, "createMany", () => this.__store.createMany(data));
    }
    async __update(id: string, data: DataInputOf<any, any>) {
      return await timedQuery(modelName, "update", () => this.__store.update(id, data));
    }
    async [names.updateModel](id: string, data: DataInputOf<any, any>) {
      return this.__update(id, data);
    }
    async __change(id: string, change: (doc: any) => unknown) {
      return await timedQuery(modelName, "change", () => rowsWriteOf(this.__store, "change")(id, change));
    }
    async __remove(id: string) {
      return await timedQuery(modelName, "remove", () => this.__store.remove(id));
    }
    async __removeByIds(ids: string[]) {
      return await timedQuery(modelName, "removeByIds", () => rowsWriteOf(this.__store, "removeMany")(ids));
    }
    async __removeMany(query: QueryOf<any>, ...options: [DocumentBatchOptions?]) {
      return await timedQuery(modelName, "removeMany", () => this.__store.removeManyByQuery(query, ...options));
    }
    async __removeOne(query: QueryOf<any>) {
      return await timedQuery(modelName, "removeOne", () => this.__store.removeOneByQuery(query));
    }
    async __purgeMany(query: QueryOf<any>, options?: DocumentPurgeOptions) {
      return await timedQuery(modelName, "purgeMany", () => this.__store.purgeManyByQuery(query, options));
    }
    async __updateMany(query: QueryOf<any>, update: DocumentUpdateInput, options?: ManyWriteOptions) {
      const given = manyArgs(options);
      return await timedQuery(modelName, "updateMany", () => this.__store.updateManyByQuery(query, update, ...given));
    }
    async __updateOne(query: QueryOf<any>, update: DocumentUpdateInput, options?: DocumentTouchOptions) {
      const touch = touchArgs(options);
      return await timedQuery(modelName, "updateOne", () => this.__store.updateOneByQuery(query, update, ...touch));
    }
    async [names.removeModel](id: string) {
      return this.__remove(id);
    }
  }

  ListRows.mark(DatabaseModelInstance.prototype.__list, rowsOf(modelName, getListQuery));
  return DatabaseModelInstance as unknown as AdaptorCls<DatabaseInstance<any, any, any, any, any, any>>;
};
