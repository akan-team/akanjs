import type { QueryOf } from "akanjs/constant";
import {
  type DocumentBatchOptions,
  type DocumentPurgeOptions,
  type DocumentScopeOptions,
  type DocumentTouchOptions,
  type DocumentUpdateInput,
  type DocumentUpdateOptions,
  type GroupOptions,
  type LatestPerOptions,
  type Mdl,
  NoDocumentError,
} from "akanjs/document";
import { type DocumentStore, DocumentStoreError, type UpsertByIdOptions } from "akanjs/service";
import { FindBatches } from "./findBatches";
import type { SchemaListener } from "./modelSchema";
import { argsOf, batchOf, timedQuery, touchArgs, touchOf } from "./timedQuery";

const grouping = (store: DocumentStore) => {
  if (!store.group || !store.latestPer)
    throw new DocumentStoreError("invalidQuery", "This document store cannot group rows");
  return store as Required<Pick<DocumentStore, "group" | "latestPer">>;
};

export const missedById = (refName: string, id: string) =>
  new NoDocumentError(`No Document (${refName}): ${id}`, { lookup: { refName, id } });

export const modelFacadeOf = (
  store: DocumentStore,
  modelName: string,
  listenPreHook: SchemaListener,
  listenPostHook: SchemaListener,
): Mdl<any, any> => {
  function Model(this: any, data: Record<string, unknown>) {
    return store.hydrate(data);
  }
  // Off, the flag is left out entirely, so a call without it reaches the store exactly as before.
  const scopeOf = (options?: DocumentScopeOptions) => (options?.withRemoved ? { withRemoved: true } : {});
  const scopeArgs = (options?: DocumentScopeOptions): [] | [DocumentScopeOptions] =>
    options?.withRemoved ? [{ withRemoved: true }] : [];
  const updateManyArgs = (options?: DocumentScopeOptions & DocumentTouchOptions & DocumentBatchOptions) =>
    argsOf({ ...scopeOf(options), ...touchOf(options), ...batchOf(options) });
  const createFindManyChain = (
    query: QueryOf<any>,
    options: { sort?: any; skip?: number; limit?: number; select?: any; withRemoved?: boolean } = {},
  ) => {
    const chain: any = {
      sort(sort: any) {
        return createFindManyChain(query, { ...options, sort });
      },
      skip(skip: number) {
        return createFindManyChain(query, { ...options, skip });
      },
      limit(limit: number) {
        return createFindManyChain(query, { ...options, limit });
      },
      select(select?: any) {
        return createFindManyChain(query, { ...options, select });
      },
      batches(size?: number) {
        return FindBatches.of(store, modelName, query, options, size);
      },
      // eslint-disable-next-line unicorn/no-thenable -- model facade intentionally supports Mongoose-style awaitable queries.
      then(resolve: (value: any[]) => void, reject: (reason: unknown) => void) {
        return store.find(query, options).then(resolve, reject);
      },
      catch(reject: (reason: unknown) => void) {
        return store.find(query, options).catch(reject);
      },
    };
    return chain;
  };
  const createFindOneChain = (
    query: QueryOf<any>,
    options: { sort?: any; skip?: number; select?: any; withRemoved?: boolean } = {},
  ) => {
    const chain: any = {
      sort(sort: any) {
        return createFindOneChain(query, { ...options, sort });
      },
      skip(skip: number) {
        return createFindOneChain(query, { ...options, skip });
      },
      select(select?: any) {
        return createFindOneChain(query, { ...options, select });
      },
      // eslint-disable-next-line unicorn/no-thenable -- model facade intentionally supports Mongoose-style awaitable queries.
      then(resolve: (value: any | null) => void, reject: (reason: unknown) => void) {
        return store.findOne(query, options).then(resolve, reject);
      },
      catch(reject: (reason: unknown) => void) {
        return store.findOne(query, options).catch(reject);
      },
    };
    return chain;
  };
  const pickById = async (id: string | undefined, projection?: any) => {
    if (!id) throw new NoDocumentError("No Document ID");
    const doc = await timedQuery(modelName, "findOne", () => store.findOne({ id }, { select: projection }));
    if (!doc) throw missedById(modelName, id);
    return doc;
  };
  return Object.assign(Model, {
    refName: modelName,
    pickOne: (query: QueryOf<any>, projection?: any) =>
      timedQuery(modelName, "pickOne", () => store.pickOne(query, { select: projection })),
    pickById,
    // `AndWrite` saves through the document so save hooks run; `updateById` is the hookless query-level write.
    pickAndWrite: async (id: string, rawData: any, options?: DocumentTouchOptions) =>
      await (await pickById(id)).set(rawData).save(...touchArgs(options)),
    pickOneAndWrite: async (query: QueryOf<any>, rawData: any, options?: DocumentTouchOptions) =>
      await (
        await timedQuery(modelName, "pickOne", () => store.pickOne(query))
      )
        .set(rawData)
        .save(...touchArgs(options)),
    exists: async (query: QueryOf<any>, options?: DocumentScopeOptions) =>
      await timedQuery(modelName, "exists", () => store.exists(query, ...scopeArgs(options))),
    sample: (query: QueryOf<any>, size = 1) =>
      timedQuery(modelName, "find", () => store.find(query, { sample: size, limit: size })),
    sampleOne: (query: QueryOf<any>) => timedQuery(modelName, "findOne", () => store.findOne(query, { sample: true })),
    find: (query: QueryOf<any>, projection?: any, options?: DocumentScopeOptions) =>
      createFindManyChain(query, { select: projection, ...scopeOf(options) }),
    findOne: (query: QueryOf<any>, projection?: any, options?: DocumentScopeOptions) =>
      createFindOneChain(query, { select: projection, ...scopeOf(options) }),
    findById: (id: string | undefined, projection?: any, options?: DocumentScopeOptions) =>
      id
        ? timedQuery(modelName, "findOne", () => store.findOne({ id }, { select: projection, ...scopeOf(options) }))
        : Promise.resolve(null),
    count: (query: QueryOf<any>, options?: DocumentScopeOptions) =>
      timedQuery(modelName, "count", () => store.count(query, ...scopeArgs(options))),
    group: (query: QueryOf<any>, options: GroupOptions) =>
      timedQuery(modelName, "group", () => grouping(store).group(query, options)),
    latestPer: (query: QueryOf<any>, options: LatestPerOptions) =>
      timedQuery(modelName, "latestPer", () => grouping(store).latestPer(query, options)),
    updateOne: (query: QueryOf<any>, update: DocumentUpdateInput, options?: DocumentUpdateOptions) =>
      timedQuery(modelName, "updateOne", () => store.updateOneByQuery(query, update, options)),
    updateMany: (
      query: QueryOf<any>,
      update: DocumentUpdateInput,
      options?: DocumentScopeOptions & DocumentTouchOptions & DocumentBatchOptions,
    ) => timedQuery(modelName, "updateMany", () => store.updateManyByQuery(query, update, ...updateManyArgs(options))),
    removeOne: (query: QueryOf<any>) => timedQuery(modelName, "removeOne", () => store.removeOneByQuery(query)),
    removeMany: (query: QueryOf<any>, options?: DocumentBatchOptions) =>
      timedQuery(modelName, "removeMany", () => store.removeManyByQuery(query, ...argsOf(batchOf(options)))),
    purgeMany: (query: QueryOf<any>, options?: DocumentPurgeOptions) =>
      timedQuery(modelName, "purgeMany", () => store.purgeManyByQuery(query, options)),
    updateById: (id: string, update: DocumentUpdateInput, options?: DocumentUpdateOptions) =>
      timedQuery(modelName, "updateOne", () => store.updateOneByQuery({ id }, update, options)),
    removeById: (id: string) => timedQuery(modelName, "removeOne", () => store.removeOneByQuery({ id })),
    upsertById: (data: Record<string, unknown> & { id: string }, options?: UpsertByIdOptions) =>
      timedQuery(modelName, "upsertById", () => store.upsertById(data, options)),
    bulkWrite: (operations: { updateOne: { filter: QueryOf<any>; update: DocumentUpdateInput; upsert?: boolean } }[]) =>
      timedQuery(modelName, "bulkWrite", () => store.bulkWrite(operations)),
    listenPre: listenPreHook,
    listenPost: listenPostHook,
  }) as unknown as Mdl<any, any>;
};
