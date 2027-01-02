import { describe, expect, spyOn, test } from "bun:test";
import { AsyncLocalStorage } from "node:async_hooks";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Any, type Dayjs, dayjs, ENDPOINT_META, ID, Int, resetEnvCache } from "akanjs/base";
import { Logger } from "akanjs/common";
import { ConstantRegistry, via } from "akanjs/constant";
import { DictionaryRegistry } from "akanjs/dictionary";
import {
  assertFilterFitsCrud,
  documentQueryHelper,
  DocumentSchema,
  NoDocumentError,
  type SchemaOf,
} from "akanjs/document";
import { FetchClient, GeneratedEndpoints } from "akanjs/fetch";
import {
  adapt,
  type AkanJob,
  getDefaultInjectRegistry,
  getDefaultLiveRegistry,
  getSolidConfig,
  type LiveChange,
  LiveRoomLimit,
  LiveRoomLimitError,
  serve,
  SolidPubSub,
  SolidQueue,
  type WebsocketAdaptor,
  type WebsocketJoinOption,
} from "akanjs/service";
import { endpoint } from "../../signal/endpoint";
import { buildEndpoint, type EndpointInfo } from "../../signal/endpointInfo";
import { Public } from "../../signal/guards";
import { type Internal, internal } from "../../signal/internal";
import { CallerAccount, type MachineIdentity, Ws } from "../../signal/internalArg";
import { Logging } from "../../signal/middleware";
import { ReturnResolver } from "../../signal/returnResolver";
import { FetchSerializer } from "../../signal/serializer";
import { serverSignal } from "../../signal/serverSignal";
import type { SignalContext } from "../../signal/signalContext";
import { slice, type SliceCls } from "../../signal/slice";
import { runTraced, SignalTrace } from "../../signal/trace";
import type { WebsocketSubscribeAck } from "../../signal/types";
import { ConformanceEnv, type SqlDriver, type SqlDriverOptions } from "../../test/conformance";
import { Ed25519Key } from "../ed25519Key";
import { MachineAccount, MachineToken } from "../machine";
import { RoomReplay } from "../routing/roomReplay";
import { CascadeRunner } from "./CascadeRunner";
import { DatabaseResolver } from "./database.resolver";
import {
  makeEnv,
  resetResolverOrder,
  resolverOrder,
  serverResolverTestConstant,
  serverResolverTestDatabase,
  ServerResolverTestEndpoint,
  ServerResolverTestLight,
  ServerResolverTestMiddleware,
  ServerResolverTestModelMixin,
  ServerResolverTestRoomGuard,
  ServerResolverTestServerSignal,
  ServerResolverTestService,
  serverResolverTestServiceModel,
  ServerResolverTestSlice,
  validId,
} from "./resolver.contract.fixture";
import { ServiceResolver } from "./service.resolver";
import { SignalResolver } from "./signal.resolver";

const makeHttpRequest = ({
  url = "http://localhost/test",
  params = {},
  body,
}: {
  url?: string;
  params?: Record<string, string>;
  body?: Record<string, unknown>;
} = {}) =>
  ({
    url,
    params,
    body: body ? {} : undefined,
    // The JSON content type `CrossSiteGuard` requires of every body-carrying mutation, as `HttpClient` sends it.
    headers: new Headers(body ? { "content-type": "application/json" } : {}),
    json: async () => body ?? {},
  }) as unknown as Bun.BunRequest;

class FakeSqliteDatabase extends adapt("fakeSqliteDatabase") {
  schema!: SchemaOf;
  store!: ReturnType<typeof makeFakeStore>;
  getStore(_constant: unknown, _database: unknown, schema: SchemaOf) {
    this.schema = schema;
    this.store = makeFakeStore();
    return this.store;
  }
}

class FakeSolidCache extends adapt("fakeSolidCache") {}

const bootModel = async <Model>(database = new FakeSqliteDatabase()) => {
  const { adaptor: DatabaseAdaptor, schema } = DatabaseResolver.resolveDatabase(
    serverResolverTestConstant,
    serverResolverTestDatabase,
  );
  const instance = new DatabaseAdaptor() as InstanceType<typeof DatabaseAdaptor> & Model;
  Object.assign(instance, { __database: database, __cache: new FakeSolidCache() });
  await instance.onInit();
  return { instance, schema };
};

interface LoadedItem {
  id: string;
  title: string;
  count: number;
  set: (patch: Record<string, unknown>) => LoadedItem;
  save: () => Promise<LoadedItem>;
}
interface ItemLoader<Key> {
  load: (key: Key) => Promise<LoadedItem | null>;
  loadMany: (keys: Key[]) => Promise<(LoadedItem | null)[]>;
}
interface SqliteItemModel {
  __store: {
    find: (query: unknown, options?: unknown) => Promise<Record<string, unknown>[]>;
    bulkWrite: (operations: { updateOne: { filter: unknown; update: unknown } }[]) => Promise<unknown>;
    upsertById: (data: Record<string, unknown> & { id: string }) => Promise<unknown>;
  };
  __create: (data: Record<string, unknown>) => Promise<LoadedItem>;
  __get: (id: string) => Promise<LoadedItem>;
  ServerResolverTestItem: { pickById: (id: string) => Promise<LoadedItem> };
  getServerResolverTestItem: (id: string) => Promise<LoadedItem>;
  loadServerResolverTestItemMany: (ids: string[]) => Promise<(LoadedItem | null)[]>;
  byOwner: ItemLoader<string>;
  byTag: ItemLoader<string>;
  byOwnerCategory: ItemLoader<Record<string, string>>;
  keptByTitle: ItemLoader<string>;
  keptByTag: ItemLoader<string>;
  keptByTitleCategory: ItemLoader<Record<string, string>>;
  __remove: (id: string) => Promise<LoadedItem>;
  __updateMany: (query: Record<string, unknown>, update: Record<string, unknown>) => Promise<unknown>;
}
const sqliteRow = { ownerId: validId, category: "news", nested: { label: "n" }, secret: "s", resolvedLabel: "r" };
const withSqliteModel = async (
  run: (instance: SqliteItemModel, database: SqlDriver["database"]) => Promise<void>,
  options: SqlDriverOptions = { memory: true },
) => {
  const driver = await ConformanceEnv.openSqlDriver("sqlite", options);
  try {
    const { instance } = await bootModel<SqliteItemModel>(driver.database as unknown as FakeSqliteDatabase);
    await run(instance, driver.database);
  } finally {
    await driver.close();
  }
};

type FindChain<Result> = Promise<Result> & {
  sort: (sort: unknown) => FindChain<Result>;
  skip: (skip: number) => FindChain<Result>;
  limit: (limit: number) => FindChain<Result>;
  select: (projection?: unknown) => FindChain<Result>;
};

const makeFakeDoc = (calls: { method: string; args: unknown[] }[], id: string) => ({
  id,
  category: "news",
  title: "Alpha",
  toJSON: () => ({ id, title: "Alpha" }),
  set(patch: Record<string, unknown>) {
    Object.assign(this, patch);
    return this;
  },
  async save(...options: unknown[]) {
    calls.push({ method: "save", args: [{ id: this.id, title: this.title }, ...options] });
    return this;
  },
});

const makeFakeStore = () => {
  const calls: { method: string; args: unknown[] }[] = [];
  const rec = <Result>(method: string, args: unknown[], result?: Result) => {
    calls.push({ method, args });
    return result as Result;
  };
  const written = () => ({ acknowledged: true, matchedCount: 1, modifiedCount: 1 });
  return {
    calls,
    ensure: async () => rec("ensure", []),
    async find(query: unknown, options?: unknown) {
      calls.push({ method: "find", args: [query, options] });
      if (
        query &&
        typeof query === "object" &&
        "id" in query &&
        (query as { id?: { kind?: string; op?: string; value?: unknown } }).id?.op === "oneOf"
      ) {
        const ids = ((query as { id: { value: string[] } }).id.value ?? []) as string[];
        return ids
          .filter((id) => id !== "missing")
          .reverse()
          .map((id) => ({ id, category: "news", title: id === "doc-2" ? "Beta" : "Alpha" }));
      }
      return [{ id: "doc-1", category: "news", title: "Alpha" }];
    },
    findIds: async (query: unknown, options?: unknown) => rec("findIds", [query, options], ["doc-1"]),
    findOne: async (query: unknown, options?: unknown) => rec("findOne", [query, options], makeFakeDoc(calls, "doc-1")),
    findId: async (query: unknown, options?: unknown) => rec("findId", [query, options], "doc-1"),
    pickOne: async (query: unknown, options?: unknown) => rec("pickOne", [query, options], makeFakeDoc(calls, "doc-1")),
    pickById: async (id: string) => rec("pickById", [id], { id, title: "Alpha" }),
    exists: async (...args: unknown[]) => rec("exists", args, "doc-1"),
    count: async (...args: unknown[]) => rec("count", args, 1),
    insight: async (query: unknown) => rec("insight", [query], { total: 1 }),
    hydrate: async (data: Record<string, unknown>) => rec("hydrate", [data], { ...data, hydrated: true }),
    clone: async (data: Record<string, unknown>) => rec("clone", [data], { ...data, id: "clone-1" }),
    create: async (data: Record<string, unknown>) => rec("create", [data], { ...data, id: "created-1" }),
    update: async (id: string, data: Record<string, unknown>) => rec("update", [id, data], { ...data, id }),
    remove: async (id: string) => rec("remove", [id], { id, removed: true }),
    search: async (text: string, options?: unknown) =>
      rec("search", [text, options], { docs: [{ id: "doc-1" }], count: 1 }),
    updateOneByQuery: async (query: unknown, update: unknown, options?: unknown) =>
      rec("updateOneByQuery", [query, update, options], written()),
    updateManyByQuery: async (...args: unknown[]) => rec("updateManyByQuery", args, written()),
    removeManyByQuery: async (...args: unknown[]) => rec("removeManyByQuery", args, written()),
    removeOneByQuery: async (query: unknown) => rec("removeOneByQuery", [query], written()),
    purgeManyByQuery: async (...args: unknown[]) => rec("purgeManyByQuery", args, 2),
    bulkWrite: async (operations: unknown) => rec("bulkWrite", [operations], written()),
  };
};

describe("DatabaseResolver declaration contracts", () => {
  test("turns document declarations into initialized model adaptors", async () => {
    const fakeDatabase = new FakeSqliteDatabase();
    const { instance } = await bootModel<{
      __database: FakeSqliteDatabase;
      __store: ReturnType<typeof makeFakeStore>;
      serverResolverTestItemLoader: {
        load: (key: string) => Promise<unknown>;
        loadMany: (keys: string[]) => Promise<unknown[]>;
      };
      byOwner: { load: (key: string) => Promise<unknown> };
      byTag: { load: (key: string) => Promise<unknown> };
      byOwnerCategory: { load: (key: Record<string, string>) => Promise<unknown> };
      ServerResolverTestItem: {
        refName: string;
        find: (query: unknown) => FindChain<unknown[]>;
        findOne: (query: unknown) => FindChain<unknown>;
      };
      listInCategory: (...args: unknown[]) => Promise<unknown[]>;
      findInCategory: (...args: unknown[]) => Promise<unknown>;
      pickInCategory: (...args: unknown[]) => Promise<unknown>;
      queryInCategory: (...args: unknown[]) => unknown;
      __pickId: (query?: unknown) => Promise<string>;
    }>(fakeDatabase);

    expect(instance.__store.calls.at(0)).toEqual({ method: "ensure", args: [] });
    expect(fakeDatabase.schema.indexes).toContainEqual({ fields: { category: 1 } });
    expect(fakeDatabase.schema.preHooks.get("create")?.length).toBeGreaterThanOrEqual(1);
    expect(ServerResolverTestModelMixin.schemaTouched).toBe(true);
    expect(instance.ServerResolverTestItem.refName).toBe("serverResolverTestItem");

    await instance.listInCategory("news", false, { limit: null, skip: 2, sort: "titleAsc" });
    expect(instance.__store.calls.at(-1)).toEqual({
      method: "find",
      args: [
        { kind: "all", queries: [{ category: "news" }, { removedAt: { kind: "op", op: "empty" } }] },
        { sort: { title: 1 }, skip: 2, limit: 20, sample: undefined },
      ],
    });

    expect(instance.queryInCategory("news", true)).toEqual({
      kind: "all",
      queries: [{ category: "news" }, {}],
    });
    expect(instance.queryInCategory("news")).toEqual({
      kind: "all",
      queries: [{ category: "news" }, { removedAt: { kind: "op", op: "empty" } }],
    });
    await instance.findInCategory("news", false, { select: { secret: true } });
    expect(instance.__store.calls.at(-1)).toEqual({
      method: "findOne",
      args: [
        { kind: "all", queries: [{ category: "news" }, { removedAt: { kind: "op", op: "empty" } }] },
        { sort: null, skip: 0, sample: false, select: { secret: true } },
      ],
    });
    await instance.pickInCategory("news", false, { select: { secret: true } });
    expect(instance.__store.calls.at(-1)).toEqual({
      method: "pickOne",
      args: [
        { kind: "all", queries: [{ category: "news" }, { removedAt: { kind: "op", op: "empty" } }] },
        { sort: null, skip: 0, sample: false, select: { secret: true } },
      ],
    });
    const bulkLoaded = await instance.serverResolverTestItemLoader.loadMany(["doc-2", "missing", "doc-1"]);
    expect(bulkLoaded).toEqual([
      { id: "doc-2", category: "news", title: "Beta" },
      null,
      { id: "doc-1", category: "news", title: "Alpha" },
    ]);
    expect(instance.__store.calls.at(-1)).toEqual({
      method: "find",
      args: [{ id: { kind: "op", op: "oneOf", value: ["doc-2", "missing", "doc-1"] } }, undefined],
    });
    expect(await instance.__pickId({ missing: true })).toBe("doc-1");
    await instance.byOwner.load("owner-1");
    expect(instance.__store.calls.at(-1)?.args[0]).toEqual({
      kind: "all",
      queries: [
        { removedAt: { kind: "op", op: "empty" } },
        { ownerId: { kind: "op", op: "oneOf", value: ["owner-1"] } },
      ],
    });
    await instance.byTag.load("featured");
    expect(instance.__store.calls.at(-1)?.args[0]).toEqual({
      kind: "all",
      queries: [{}, { tags: { kind: "op", op: "oneOf", value: ["featured"] } }],
    });
    await instance.byOwnerCategory.load({ ownerId: "owner-1", category: "news" });
    expect(instance.__store.calls.at(-1)?.args[0]).toEqual({
      kind: "all",
      queries: [{}, { kind: "any", queries: [{ ownerId: "owner-1", category: "news" }] }],
    });

    const callsBeforeChain = instance.__store.calls.length;
    const chain = instance.ServerResolverTestItem.find({ category: "news" });
    expect(instance.__store.calls.length).toBe(callsBeforeChain);
    await chain.sort({ title: 1 }).skip(2).limit(3).select({ title: true });
    expect(instance.__store.calls.at(-1)).toEqual({
      method: "find",
      args: [{ category: "news" }, { sort: { title: 1 }, skip: 2, limit: 3, select: { title: true } }],
    });

    await chain;
    expect(instance.__store.calls.at(-1)).toEqual({ method: "find", args: [{ category: "news" }, {}] });

    await instance.ServerResolverTestItem.findOne({ category: "news" }).sort({ title: -1 }).skip(1);
    expect(instance.__store.calls.at(-1)).toEqual({
      method: "findOne",
      args: [{ category: "news" }, { sort: { title: -1 }, skip: 1 }],
    });
  });

  test("keeps multi-field query loader keys apart when their values concatenate alike", async () => {
    const { instance } = await bootModel<{
      __store: { find: (query: unknown) => Promise<unknown[]> };
      byOwnerCategory: { loadMany: (keys: Record<string, string>[]) => Promise<unknown[]> };
    }>();
    const first = { id: "doc-1", ownerId: "x", category: "yz" };
    const second = { id: "doc-2", ownerId: "xy", category: "z" };
    instance.__store.find = async () => [first, second];
    expect(
      await instance.byOwnerCategory.loadMany([
        { ownerId: "x", category: "yz" },
        { ownerId: "xy", category: "z" },
      ]),
    ).toEqual([first, second]);
  });

  test("gives two concurrent gets of one id their own documents from one query, so an unsaved edit stays out of the other's save", async () => {
    await withSqliteModel(async (instance) => {
      const { id } = await instance.__create({ ...sqliteRow, title: "Draft" });
      const find = spyOn(instance.__store, "find");
      const [first, second] = await Promise.all([
        instance.getServerResolverTestItem(id),
        instance.getServerResolverTestItem(id),
      ]);
      expect(find).toHaveBeenCalledTimes(1);
      expect(first).not.toBe(second);
      first.set({ title: "Refused, never saved" });
      expect(second.title).toBe("Draft");
      await second.set({ count: 2 }).save();
      const [stored] = await instance.__store.find({ id }, { select: { title: true, count: true, secret: true } });
      expect([stored?.title, stored?.count, stored?.secret]).toEqual(["Draft", 2, "s"]);
    });
  });

  test("names the table and id a by-id read missed, from __get, the generated get and the model's pickById", async () => {
    await withSqliteModel(async (instance) => {
      const misses = [
        () => instance.__get(validId),
        () => instance.getServerResolverTestItem(validId),
        () => instance.ServerResolverTestItem.pickById(validId),
      ];
      for (const miss of misses) {
        const error = await miss().catch((thrown: unknown) => thrown);
        expect(error).toBeInstanceOf(NoDocumentError);
        expect((error as NoDocumentError).lookup).toEqual({ refName: "serverResolverTestItem", id: validId });
      }
    });
  });

  test("gives a key repeated in one batch its own document, from load<Model>Many and from every declared loader", async () => {
    await withSqliteModel(async (instance) => {
      const { id } = await instance.__create({ ...sqliteRow, title: "Draft", tags: ["a", "b"] });
      const find = spyOn(instance.__store, "find");
      const [first, second] = await instance.loadServerResolverTestItemMany([id, id]);
      expect(find).toHaveBeenCalledTimes(1);
      expect(first).not.toBe(second);
      second?.set({ title: "Refused, never saved" });
      await first?.set({ count: 3 }).save();
      const [stored] = await instance.__store.find({ id });
      expect([stored?.title, stored?.count]).toEqual(["Draft", 3]);

      const ownerKey = { ownerId: validId, category: "news" };
      for (const [loaded, again] of [
        await instance.byOwner.loadMany([validId, validId]),
        await instance.byTag.loadMany(["a", "b"]),
        await instance.byOwnerCategory.loadMany([ownerKey, ownerKey]),
      ]) {
        expect(again?.id).toBe(id);
        expect(again).not.toBe(loaded);
      }
      const [none, held] = await instance.byOwner.loadMany([null as unknown as string, validId]);
      expect([none, held?.id]).toEqual([null as never, id]);
    });
  });

  test("loading many by id fails with the read's own error, as loading one does", async () => {
    await withSqliteModel(async (instance) => {
      const { id } = await instance.__create({ ...sqliteRow, title: "Draft" });
      const refused = new Error("the database is away");
      const find = spyOn(instance.__store, "find").mockRejectedValue(refused);
      try {
        expect(await instance.__get(id).catch((error: unknown) => error)).toBe(refused);
        expect(await instance.loadServerResolverTestItemMany([id]).catch((error: unknown) => error)).toBe(refused);
      } finally {
        find.mockRestore();
      }
      expect(await instance.loadServerResolverTestItemMany([id, "ffffffffffffffffffffffff"])).toMatchObject([
        { id },
        null,
      ]);
    });
  });

  test.each([
    ["in memory", { memory: true }],
    ["in a WAL file", {}],
  ] as [string, SqlDriverOptions][])(
    "a load inside a transaction reads its own writes, and one from outside none of them, whichever asked first (%s)",
    async (_, options) => {
      await withSqliteModel(async (instance, database) => {
        const { id } = await instance.__create({ ...sqliteRow, title: "Committed" });
        for (const insideFirst of [false, true]) {
          let resume!: () => void;
          const resumed = new Promise<void>((resolve) => {
            resume = resolve;
          });
          let entered!: () => void;
          const inside = new Promise<void>((resolve) => {
            entered = resolve;
          });
          // Bound here, so the call the transaction makes in its own turn still comes from outside it.
          const loadOutside = AsyncLocalStorage.bind(() => instance.__get(id));
          let outside!: Promise<LoadedItem>;
          const titles: string[] = [];
          const transaction = database.transaction(async () => {
            const draft = await instance.ServerResolverTestItem.pickById(id);
            await draft.set({ title: "Uncommitted" }).save();
            entered();
            await resumed;
            const mine = instance.__get(id);
            if (insideFirst) outside = loadOutside();
            titles.push((await mine).title, (await instance.byOwner.loadMany([validId])).at(0)?.title ?? "");
            throw new Error("rollback-probe");
          });
          await inside;
          resume();
          if (!insideFirst) outside = instance.__get(id);
          await expect(transaction).rejects.toThrow("rollback-probe");
          expect([insideFirst, titles, (await outside).title]).toEqual([
            insideFirst,
            ["Uncommitted", "Uncommitted"],
            "Committed",
          ]);
        }
      }, options);
    },
  );

  test("a loader that keeps its keys forgets the ones a create, a save or a remove through the model answers", async () => {
    await withSqliteModel(async (instance) => {
      const keptOf = async (title: string, tag: string) =>
        [
          await instance.keptByTitle.load(title),
          await instance.keptByTag.load(tag),
          await instance.keptByTitleCategory.load({ title, category: "news" }),
        ].map((doc) => doc && [doc.title, doc.count]);
      expect(await keptOf("Draft", "a")).toEqual([null, null, null]);
      const created = await instance.__create({ ...sqliteRow, title: "Draft", tags: ["a"] });
      expect(await keptOf("Draft", "a")).toEqual(Array(3).fill(["Draft", 0]));
      expect(await keptOf("Final", "b")).toEqual([null, null, null]);

      const find = spyOn(instance.__store, "find");
      await keptOf("Draft", "a");
      expect(find).not.toHaveBeenCalled();
      find.mockRestore();

      const loaded = await instance.__get(created.id);
      await loaded.set({ title: "Final", tags: ["b"], count: 2 }).save();
      expect(await keptOf("Draft", "a")).toEqual([null, null, null]);
      expect(await keptOf("Final", "b")).toEqual(Array(3).fill(["Final", 2]));

      await instance.__remove(created.id);
      expect(await keptOf("Final", "b")).toEqual([null, null, null]);
    });
  });

  test("a kept key outlives a write that rolls back, leaves when it commits, and is gone before the model's own post hook", async () => {
    await withSqliteModel(async (instance, database) => {
      const { id } = await instance.__create({ ...sqliteRow, title: "Draft", tags: ["a"] });
      await instance.keptByTitle.loadMany(["Draft", "Final"]);
      const titlesInHook: (string | undefined)[] = [];
      ServerResolverTestModelMixin.afterUpdate = async () => {
        titlesInHook.push((await instance.keptByTitle.load("Final"))?.title);
      };
      try {
        const retitle = async (fail: boolean) =>
          await database.transaction(async () => {
            await (await instance.__get(id)).set({ title: "Final" }).save();
            expect((await instance.keptByTitle.loadMany(["Draft", "Final"])).map((doc) => doc?.title)).toEqual([
              undefined,
              "Final",
            ]);
            if (fail) throw new Error("rollback-probe");
          });
        await expect(retitle(true)).rejects.toThrow("rollback-probe");
        const find = spyOn(instance.__store, "find");
        expect((await instance.keptByTitle.loadMany(["Draft", "Final"])).map((doc) => doc?.title)).toEqual([
          "Draft",
          undefined,
        ]);
        expect(find).not.toHaveBeenCalled();
        find.mockRestore();

        await retitle(false);
        expect([...new Set(titlesInHook)]).toEqual(["Final"]);
        expect((await instance.keptByTitle.loadMany(["Draft", "Final"])).map((doc) => doc?.title)).toEqual([
          undefined,
          "Final",
        ]);
      } finally {
        ServerResolverTestModelMixin.afterUpdate = null;
      }
    });
  });

  test("every key a transaction's writes outdated is gone before the first of the model's post hooks runs", async () => {
    await withSqliteModel(async (instance, database) => {
      const first = await instance.__create({ ...sqliteRow, title: "First" });
      const second = await instance.__create({ ...sqliteRow, title: "Second" });
      await instance.keptByTitle.loadMany(["First", "Second", "Second, retitled"]);
      const seenByHooks: (string | undefined)[][] = [];
      ServerResolverTestModelMixin.afterUpdate = async () => {
        const kept = await instance.keptByTitle.loadMany(["Second", "Second, retitled"]);
        seenByHooks.push(kept.map((doc) => doc?.title));
      };
      try {
        await database.transaction(async () => {
          await (await instance.__get(first.id)).set({ count: 1 }).save();
          await (await instance.__get(second.id)).set({ title: "Second, retitled" }).save();
        });
        expect(seenByHooks.length).toBeGreaterThan(0);
        expect(new Set(seenByHooks.map((titles) => titles.join("|")))).toEqual(new Set(["|Second, retitled"]));
      } finally {
        ServerResolverTestModelMixin.afterUpdate = null;
      }
    });
  });

  test("a write by query drops every kept key once it commits, and none when it rolls back", async () => {
    await withSqliteModel(async (instance, database) => {
      const { id } = await instance.__create({ ...sqliteRow, title: "Draft", tags: ["a"] });
      const countOf = async () => (await instance.keptByTitle.load("Draft"))?.count;
      expect(await countOf()).toBe(0);
      const writes = [
        () => instance.__updateMany({ id }, { count: 1 }),
        () => instance.__store.bulkWrite([{ updateOne: { filter: { id }, update: { count: 2 } } }]),
        () => instance.__store.upsertById({ id, ...sqliteRow, title: "Draft", tags: ["a"], count: 3 }),
      ];
      for (const [index, write] of writes.entries()) {
        await write();
        expect(await countOf()).toBe(index + 1);
      }
      const rolledBack = database.transaction(async () => {
        await instance.__updateMany({ id }, { count: 9 });
        throw new Error("rollback-probe");
      });
      await expect(rolledBack).rejects.toThrow("rollback-probe");
      const find = spyOn(instance.__store, "find");
      expect(await countOf()).toBe(3);
      expect(find).not.toHaveBeenCalled();
      find.mockRestore();
    });
  });

  test("a loader that keeps its keys adds no remove hook, so a cascade still removes its model in one query", async () => {
    const { schema } = await bootModel();
    expect(schema.postHooks.get("remove") ?? []).toEqual([]);
    expect(schema.preHooks.get("remove") ?? []).toEqual([]);
  });

  test("hands the facade projection to the store", async () => {
    const { instance } = await bootModel<{
      __store: ReturnType<typeof makeFakeStore>;
      ServerResolverTestItem: {
        find: (query: unknown, projection?: unknown) => FindChain<unknown[]>;
        findOne: (query: unknown, projection?: unknown) => FindChain<unknown>;
        findById: (id: string | undefined, projection?: unknown) => Promise<unknown>;
        pickById: (id: string | undefined, projection?: unknown) => Promise<unknown>;
        pickOne: (query: unknown, projection?: unknown) => Promise<unknown>;
      };
    }>();

    await instance.ServerResolverTestItem.findById("doc-1", { title: true });
    expect(instance.__store.calls.at(-1)).toEqual({
      method: "findOne",
      args: [{ id: "doc-1" }, { select: { title: true } }],
    });

    await instance.ServerResolverTestItem.pickById("doc-1", { title: true });
    expect(instance.__store.calls.at(-1)).toEqual({
      method: "findOne",
      args: [{ id: "doc-1" }, { select: { title: true } }],
    });

    await instance.ServerResolverTestItem.pickOne({ category: "news" }, { title: true });
    expect(instance.__store.calls.at(-1)).toEqual({
      method: "pickOne",
      args: [{ category: "news" }, { select: { title: true } }],
    });

    await instance.ServerResolverTestItem.find({ category: "news" }, { title: true });
    expect(instance.__store.calls.at(-1)).toEqual({
      method: "find",
      args: [{ category: "news" }, { select: { title: true } }],
    });

    await instance.ServerResolverTestItem.findOne({ category: "news" }, { title: true }).select({ tags: true });
    expect(instance.__store.calls.at(-1)).toEqual({
      method: "findOne",
      args: [{ category: "news" }, { select: { tags: true } }],
    });

    const missing = await instance.ServerResolverTestItem.findById(undefined, { title: true });
    expect(missing).toBeNull();
  });

  test("writes through the document on pickAndWrite, and hands `touch: false` to the save only when it is off", async () => {
    const { instance } = await bootModel<{
      __store: ReturnType<typeof makeFakeStore>;
      ServerResolverTestItem: {
        pickAndWrite: (id: string, rawData: unknown, options?: { touch?: boolean }) => Promise<unknown>;
        pickOneAndWrite: (query: unknown, rawData: unknown, options?: { touch?: boolean }) => Promise<unknown>;
      };
    }>();

    await instance.ServerResolverTestItem.pickAndWrite("doc-1", { title: "Beta" });
    expect(instance.__store.calls.slice(-2)).toEqual([
      { method: "findOne", args: [{ id: "doc-1" }, { select: undefined }] },
      { method: "save", args: [{ id: "doc-1", title: "Beta" }] },
    ]);

    await instance.ServerResolverTestItem.pickOneAndWrite({ category: "news" }, { title: "Gamma" });
    expect(instance.__store.calls.slice(-2)).toEqual([
      { method: "pickOne", args: [{ category: "news" }, undefined] },
      { method: "save", args: [{ id: "doc-1", title: "Gamma" }] },
    ]);

    await instance.ServerResolverTestItem.pickAndWrite("doc-1", { title: "Delta" }, { touch: false });
    expect(instance.__store.calls.at(-1)).toEqual({
      method: "save",
      args: [{ id: "doc-1", title: "Delta" }, { touch: false }],
    });
    await instance.ServerResolverTestItem.pickOneAndWrite({ category: "news" }, { title: "Eta" }, { touch: false });
    expect(instance.__store.calls.at(-1)).toEqual({
      method: "save",
      args: [{ id: "doc-1", title: "Eta" }, { touch: false }],
    });
    await instance.ServerResolverTestItem.pickAndWrite("doc-1", { title: "Theta" }, { touch: true });
    expect(instance.__store.calls.at(-1)).toEqual({ method: "save", args: [{ id: "doc-1", title: "Theta" }] });
  });

  test("unsubscribes a document listener", async () => {
    const { instance, schema: documentSchema } = await bootModel<{
      listenPre: (type: string, listener: () => void) => () => void;
      ServerResolverTestItem: { listenPost: (type: string, listener: () => void) => () => void };
    }>();

    const preBefore = documentSchema.preHooks.get("update")?.length ?? 0;
    const unlistenPre = instance.listenPre("update", () => undefined);
    expect(documentSchema.preHooks.get("update")?.length).toBe(preBefore + 1);
    unlistenPre();
    expect(documentSchema.preHooks.get("update")?.length).toBe(preBefore);

    const postBefore = documentSchema.postHooks.get("update")?.length ?? 0;
    const unlistenPost = instance.ServerResolverTestItem.listenPost("update", () => undefined);
    expect(documentSchema.postHooks.get("update")?.length).toBe(postBefore + 1);
    unlistenPost();
    expect(documentSchema.postHooks.get("update")?.length).toBe(postBefore);
  });

  test("tells a trailing query option from a filter argument", async () => {
    const { instance } = await bootModel<{
      __store: ReturnType<typeof makeFakeStore>;
      listInCategory: (...args: unknown[]) => Promise<unknown[]>;
    }>();

    const notRemoved = { removedAt: { kind: "op", op: "empty" } };
    const queryOf = (call?: { args: unknown[] }) => call?.args[0];
    const optionOf = (call?: { args: unknown[] }) => call?.args[1];

    // Misread as a filter arg, this option would fill `includeRemoved` and let soft-removed rows join the result.
    await instance.listInCategory("news", { sample: 2 });
    expect(queryOf(instance.__store.calls.at(-1))).toEqual({
      kind: "all",
      queries: [{ category: "news" }, notRemoved],
    });
    expect(optionOf(instance.__store.calls.at(-1))).toMatchObject({ sample: 2 });

    await instance.listInCategory("news", { sort: null, limit: null });
    expect(queryOf(instance.__store.calls.at(-1))).toEqual({
      kind: "all",
      queries: [{ category: "news" }, notRemoved],
    });

    await instance.listInCategory("news", {});
    expect(queryOf(instance.__store.calls.at(-1))).toEqual({
      kind: "all",
      queries: [{ category: "news" }, notRemoved],
    });

    await instance.listInCategory("news", true);
    expect(queryOf(instance.__store.calls.at(-1))).toEqual({ kind: "all", queries: [{ category: "news" }, {}] });

    await instance.listInCategory("news", true, { limit: 5 });
    expect(queryOf(instance.__store.calls.at(-1))).toEqual({ kind: "all", queries: [{ category: "news" }, {}] });
    expect(optionOf(instance.__store.calls.at(-1))).toMatchObject({ limit: 5 });
  });

  test("reads every row for a server caller's limit 0, as for an omitted one, and pages a null one", async () => {
    const { instance } = await bootModel<{
      __store: ReturnType<typeof makeFakeStore>;
      listInCategory: (...args: unknown[]) => Promise<unknown[]>;
      listIdsInCategory: (...args: unknown[]) => Promise<string[]>;
      __list: (query: unknown, queryOption?: unknown) => Promise<unknown[]>;
    }>();
    const limitOf = (call?: { args: unknown[] }) => (call?.args[1] as { limit?: unknown } | undefined)?.limit;

    await instance.listInCategory("news", { limit: 0 });
    expect(limitOf(instance.__store.calls.at(-1))).toBe(0);
    await instance.listIdsInCategory("news", { limit: 0 });
    expect(instance.__store.calls.at(-1)?.method).toBe("findIds");
    expect(limitOf(instance.__store.calls.at(-1))).toBe(0);
    await instance.__list({ category: "news" }, { limit: 0, sort: "titleAsc" });
    expect(limitOf(instance.__store.calls.at(-1))).toBe(0);

    await instance.listInCategory("news");
    expect(limitOf(instance.__store.calls.at(-1))).toBe(0);
    await instance.listInCategory("news", { limit: null });
    expect(limitOf(instance.__store.calls.at(-1))).toBe(20);
    await instance.listIdsInCategory("news", { limit: 7 });
    expect(limitOf(instance.__store.calls.at(-1))).toBe(7);
  });

  test("refuses a sort key the filter lacks with the keys it has, so a caller can pick one", async () => {
    const { instance } = await bootModel<{ __list: (query: unknown, queryOption?: unknown) => Promise<unknown[]> }>();
    await expect(instance.__list({ category: "news" }, { sort: "-updatedAt" })).rejects.toThrow(
      "Unknown sort key for serverResolverTestItem: -updatedAt. Sort by one of: latest, oldest, relevance, titleAsc.",
    );
  });

  test("hands a server caller every stored row for limit 0, past the default page size", async () => {
    const driver = await ConformanceEnv.openSqlDriver("sqlite", { memory: true });
    try {
      const { instance } = await bootModel<{
        __create: (data: Record<string, unknown>) => Promise<unknown>;
        listInCategory: (...args: unknown[]) => Promise<unknown[]>;
        listIdsInCategory: (...args: unknown[]) => Promise<string[]>;
      }>(driver.database as unknown as FakeSqliteDatabase);
      const row = { ownerId: validId, category: "news", nested: { label: "n" }, secret: "s", resolvedLabel: "r" };
      for (let idx = 0; idx < 25; idx += 1) await instance.__create({ ...row, title: `t${idx}` });
      expect(await instance.listInCategory("news", { limit: 0 })).toHaveLength(25);
      expect(await instance.listIdsInCategory("news", { limit: 0 })).toHaveLength(25);
      expect(await instance.listInCategory("news", { limit: null })).toHaveLength(20);
    } finally {
      await driver.close();
    }
  });

  test("threads { withRemoved: true } from the facade to the store, and leaves it out entirely when off", async () => {
    const { instance } = await bootModel<{
      __store: ReturnType<typeof makeFakeStore>;
      __list: (query: unknown, queryOption?: unknown) => Promise<unknown[]>;
      __find: (query: unknown, queryOption?: unknown) => Promise<unknown>;
      listInCategory: (...args: unknown[]) => Promise<unknown[]>;
      ServerResolverTestItem: {
        find: (query: unknown, projection?: unknown, options?: unknown) => FindChain<unknown[]>;
        findOne: (query: unknown, projection?: unknown, options?: unknown) => FindChain<unknown>;
        findById: (id: string, projection?: unknown, options?: unknown) => Promise<unknown>;
        count: (query: unknown, options?: unknown) => Promise<number>;
        exists: (query: unknown, options?: unknown) => Promise<unknown>;
        updateMany: (query: unknown, update: unknown, options?: unknown) => Promise<unknown>;
        updateById: (id: string, update: unknown, options?: unknown) => Promise<unknown>;
      };
    }>();
    const model = instance.ServerResolverTestItem;
    const last = () => instance.__store.calls.at(-1);
    const scope = { withRemoved: true };
    const news = { category: "news" };

    await model.find(news, null, scope).sort({ title: 1 }).skip(1).limit(2).select({ title: true });
    expect(last()).toEqual({
      method: "find",
      args: [news, { select: { title: true }, withRemoved: true, sort: { title: 1 }, skip: 1, limit: 2 }],
    });
    await model.findOne(news, { title: true }, scope).sort({ title: -1 });
    expect(last()).toEqual({
      method: "findOne",
      args: [news, { select: { title: true }, withRemoved: true, sort: { title: -1 } }],
    });
    await model.findById("doc-1", undefined, scope);
    expect(last()).toEqual({ method: "findOne", args: [{ id: "doc-1" }, { select: undefined, withRemoved: true }] });
    await model.count(news, scope);
    expect(last()).toEqual({ method: "count", args: [news, scope] });
    await model.exists(news, scope);
    expect(last()).toEqual({ method: "exists", args: [news, scope] });
    await model.updateMany(news, { title: "Beta" }, scope);
    expect(last()).toEqual({ method: "updateManyByQuery", args: [news, { title: "Beta" }, scope] });
    await model.updateById("doc-1", { removedAt: null }, scope);
    expect(last()).toEqual({ method: "updateOneByQuery", args: [{ id: "doc-1" }, { removedAt: null }, scope] });

    for (const off of [undefined, { withRemoved: false }]) {
      await model.find(news, undefined, off);
      expect(Object.keys(last()?.args[1] as object)).toEqual(["select"]);
      await model.findById("doc-1", { title: true }, off);
      expect(last()?.args[1]).toStrictEqual({ select: { title: true } });
      await model.count(news, off);
      expect(last()?.args).toStrictEqual([news]);
      await model.exists(news, off);
      expect(last()?.args).toStrictEqual([news]);
      await model.updateMany(news, { title: "Beta" }, off);
      expect(last()?.args).toStrictEqual([news, { title: "Beta" }]);
    }

    await instance.__list(news, { limit: 5, withRemoved: true });
    expect(last()?.args[1]).not.toHaveProperty("withRemoved");
    await instance.__find(news, { withRemoved: true });
    expect(last()?.args[1]).not.toHaveProperty("withRemoved");
    await instance.listInCategory("news", false, { limit: 5, withRemoved: true });
    expect(last()?.args[1]).not.toHaveProperty("withRemoved");
  });

  test("threads { touch: false } from the facade and the filter primitives to the store, and leaves it out when on", async () => {
    const { instance } = await bootModel<{
      __store: ReturnType<typeof makeFakeStore>;
      __updateMany: (query: unknown, update: unknown, options?: unknown) => Promise<unknown>;
      __updateOne: (query: unknown, update: unknown, options?: unknown) => Promise<unknown>;
      ServerResolverTestItem: {
        updateMany: (query: unknown, update: unknown, options?: unknown) => Promise<unknown>;
        updateById: (id: string, update: unknown, options?: unknown) => Promise<unknown>;
      };
    }>();
    const model = instance.ServerResolverTestItem;
    const last = () => instance.__store.calls.at(-1);
    const news = { category: "news" };
    const untouched = { touch: false };

    await model.updateMany(news, { title: "Beta" }, untouched);
    expect(last()).toEqual({ method: "updateManyByQuery", args: [news, { title: "Beta" }, untouched] });
    await model.updateMany(news, { title: "Beta" }, { withRemoved: true, touch: false });
    expect(last()?.args[2]).toStrictEqual({ withRemoved: true, touch: false });
    await model.updateById("doc-1", { title: "Beta" }, untouched);
    expect(last()).toEqual({ method: "updateOneByQuery", args: [{ id: "doc-1" }, { title: "Beta" }, untouched] });
    await instance.__updateMany(news, { title: "Beta" }, untouched);
    expect(last()).toEqual({ method: "updateManyByQuery", args: [news, { title: "Beta" }, untouched] });
    await instance.__updateOne(news, { title: "Beta" }, untouched);
    expect(last()).toEqual({ method: "updateOneByQuery", args: [news, { title: "Beta" }, untouched] });

    for (const on of [undefined, { touch: true }]) {
      await model.updateMany(news, { title: "Beta" }, on);
      expect(last()?.args).toStrictEqual([news, { title: "Beta" }]);
      await instance.__updateMany(news, { title: "Beta" }, on);
      expect(last()?.args).toStrictEqual([news, { title: "Beta" }]);
      await instance.__updateOne(news, { title: "Beta" }, on);
      expect(last()?.args[2]).toBeUndefined();
    }
  });

  test("threads { batches: true } from the facade and the filter primitives to the store, and leaves it out when off", async () => {
    const { instance } = await bootModel<{
      __store: ReturnType<typeof makeFakeStore>;
      __updateMany: (query: unknown, update: unknown, options?: unknown) => Promise<unknown>;
      __removeMany: (query: unknown, options?: unknown) => Promise<unknown>;
      removeInCategory: (...args: unknown[]) => Promise<unknown>;
      ServerResolverTestItem: {
        updateMany: (query: unknown, update: unknown, options?: unknown) => Promise<unknown>;
        removeMany: (query: unknown, options?: unknown) => Promise<unknown>;
      };
    }>();
    const model = instance.ServerResolverTestItem;
    const last = () => instance.__store.calls.at(-1);
    const [news, beta, inBatches] = [{ category: "news" }, { title: "Beta" }, { batches: true }];
    const inCategory = { kind: "all", queries: [news, {}] };

    await model.updateMany(news, beta, { ...inBatches, touch: false, withRemoved: true });
    expect(last()).toEqual({
      method: "updateManyByQuery",
      args: [news, beta, { withRemoved: true, touch: false, batches: true }],
    });
    await instance.__updateMany(news, beta, inBatches);
    expect(last()).toEqual({ method: "updateManyByQuery", args: [news, beta, inBatches] });
    await model.removeMany(news, inBatches);
    expect(last()).toEqual({ method: "removeManyByQuery", args: [news, inBatches] });
    await instance.__removeMany(news, inBatches);
    expect(last()).toEqual({ method: "removeManyByQuery", args: [news, inBatches] });
    await instance.removeInCategory("news", true, inBatches);
    expect(last()).toEqual({ method: "removeManyByQuery", args: [inCategory, inBatches] });

    for (const off of [undefined, { batches: false }]) {
      await model.updateMany(news, beta, off);
      expect(last()?.args).toStrictEqual([news, beta]);
      await instance.__updateMany(news, beta, off);
      expect(last()?.args).toStrictEqual([news, beta]);
      await model.removeMany(news, off);
      expect(last()?.args).toStrictEqual([news]);
    }
  });

  test("narrows the by-id facade writes to a single id query", async () => {
    const { instance } = await bootModel<{
      __store: ReturnType<typeof makeFakeStore>;
      ServerResolverTestItem: {
        updateById: (id: string, update: unknown, options?: unknown) => Promise<unknown>;
        removeById: (id: string) => Promise<unknown>;
      };
    }>();

    await instance.ServerResolverTestItem.updateById("doc-1", { title: "Beta" }, { upsert: true });
    expect(instance.__store.calls.at(-1)).toEqual({
      method: "updateOneByQuery",
      args: [{ id: "doc-1" }, { title: "Beta" }, { upsert: true }],
    });

    await instance.ServerResolverTestItem.removeById("doc-1");
    expect(instance.__store.calls.at(-1)).toEqual({ method: "removeOneByQuery", args: [{ id: "doc-1" }] });
  });

  test("hands a purge to the store as written, from the facade and from a filter, and answers its count", async () => {
    const { instance } = await bootModel<{
      __store: ReturnType<typeof makeFakeStore>;
      ServerResolverTestItem: { purgeMany: (query: unknown, options?: { limit?: number }) => Promise<unknown> };
      purgeInCategory: (...args: unknown[]) => Promise<unknown>;
    }>();

    expect(await instance.ServerResolverTestItem.purgeMany({ category: "news" })).toBe(2);
    expect(instance.__store.calls.at(-1)).toEqual({ method: "purgeManyByQuery", args: [{ category: "news" }] });
    expect(await instance.purgeInCategory("news", true)).toBe(2);
    expect(instance.__store.calls.at(-1)).toEqual({
      method: "purgeManyByQuery",
      args: [{ kind: "all", queries: [{ category: "news" }, {}] }],
    });
    expect(await instance.purgeInCategory("news", true, { limit: 50 })).toBe(2);
    expect(instance.__store.calls.at(-1)).toEqual({
      method: "purgeManyByQuery",
      args: [{ kind: "all", queries: [{ category: "news" }, {}] }, { limit: 50 }],
    });
    await instance.ServerResolverTestItem.purgeMany({ category: "news" }, { limit: 7 });
    expect(instance.__store.calls.at(-1)).toEqual({
      method: "purgeManyByQuery",
      args: [{ category: "news" }, { limit: 7 }],
    });
  });

  test("counts a store query against the request's trace from the adaptor, the facade, the id loader and declared loaders", async () => {
    const { instance } = await bootModel<{
      __list: (query: unknown) => Promise<unknown[]>;
      __load: (id: string) => Promise<unknown>;
      byOwner: { load: (key: string) => Promise<unknown> };
      byOwnerCategory: { load: (key: Record<string, string>) => Promise<unknown> };
      ServerResolverTestItem: { count: (query: unknown) => Promise<number> };
    }>();
    const trace = new SignalTrace("serverResolverTestItemList", "query", { mode: "full" });
    await runTraced(trace, async () => {
      await instance.__list({ category: "news" });
      await instance.ServerResolverTestItem.count({ category: "news" });
      await instance.__load("doc-1");
      await instance.byOwner.load("owner-1");
      await instance.byOwnerCategory.load({ ownerId: "owner-1", category: "news" });
    });
    expect([trace.dbQueryCount, trace.dataLoaderBatchCount]).toEqual([5, 3]);
  });

  test("indexes the column a removeWith child is found by", () => {
    const constantWith = (path: Record<string, unknown>) =>
      ({
        full: { cascade: { removeRef: new Map(), removeWith: new Map([[path.key as string, path]]) } },
      }) as unknown as typeof serverResolverTestConstant;
    const single = DatabaseResolver.resolveDatabase(
      constantWith({ key: "agentSession", modelRef: null, refName: "agentSession", typeKey: null, typeValues: [] }),
      serverResolverTestDatabase,
    );
    expect(single.schema.indexes).toContainEqual({ fields: { removedAt: 1, agentSession: 1 } });

    const polymorphic = DatabaseResolver.resolveDatabase(
      constantWith({ key: "parent", modelRef: null, refName: null, typeKey: "parentType", typeValues: ["a"] }),
      serverResolverTestDatabase,
    );
    expect(polymorphic.schema.indexes).toContainEqual({ fields: { removedAt: 1, parentType: 1, parent: 1 } });

    const wildcard = DatabaseResolver.resolveDatabase(
      constantWith({
        key: "parent",
        modelRef: null,
        refName: null,
        typeKey: "parentType",
        typeValues: [],
        anyOwner: true,
      }),
      serverResolverTestDatabase,
    );
    expect(wildcard.schema.indexes).toContainEqual({ fields: { removedAt: 1, parentType: 1, parent: 1 } });
  });
});

const thrownBy = (run: () => unknown): unknown => {
  try {
    run();
  } catch (error) {
    return error;
  }
  return null;
};

const cascadeChildInput = via((f) => ({ label: f(String) }));
const cascadeChildObject = via(cascadeChildInput, () => ({}));
const cascadeChildLight = via(cascadeChildObject, ["label"] as const, () => ({}));
const cascadeChildFull = via(cascadeChildObject, cascadeChildLight, () => ({}));
const cascadeChildInsight = via(cascadeChildFull, () => ({}));
const cascadeChildConstant = ConstantRegistry.buildModel(
  "cascadeChild",
  cascadeChildInput,
  cascadeChildObject,
  cascadeChildFull,
  cascadeChildLight,
  cascadeChildInsight,
  { cascadeChildInput, cascadeChildObject, cascadeChildFull, cascadeChildLight, cascadeChildInsight },
) as unknown as typeof serverResolverTestConstant;

describe("ServiceResolver cascade", () => {
  const parentRef = serverResolverTestDatabase.refName;
  const noneRemoved = { __model: { findOne: async () => null } };

  const constantOf = (
    refName: string,
    cascade: { removeRef?: Map<string, unknown>; removeWith?: Map<string, unknown> },
  ) =>
    ({
      refName,
      full: { cascade: { removeRef: new Map(), removeWith: new Map(), ...cascade } },
    }) as unknown as typeof serverResolverTestConstant;

  // The ids a live-row lookup asks for (`{ id: oneOf(ids) }`), the check a cascade makes before removing a reference.
  const idsAsked = (query: unknown) => {
    const id = (query as { id?: { kind?: string; op?: string; value?: unknown } }).id;
    return id?.kind === "op" && id.op === "oneOf" ? (id.value as string[]) : null;
  };

  const childTarget = (hasHook = false) => {
    const calls: { method: string; arg: unknown }[] = [];
    const listQueries: unknown[] = [];
    const ids = ["child-1", "child-2"];
    const removed = new Set<string>();
    class ChildService {
      async _postRemove(doc: unknown) {
        return doc;
      }
    }
    class PlainChildService {}
    return {
      calls,
      listQueries,
      srvRef: (hasHook ? ChildService : PlainChildService) as never,
      service: {
        __remove: async (id: string) => {
          calls.push({ method: "__remove", arg: id });
          if (removed.has(id)) throw new Error(`No Document (cascadeChild): ${id}`);
          removed.add(id);
          const idx = ids.indexOf(id);
          if (idx >= 0) ids.splice(idx, 1);
          return { id };
        },
        __removeMany: async (query: unknown) => {
          calls.push({ method: "__removeMany", arg: query });
          ids.length = 0;
          return { acknowledged: true, matchedCount: 2, modifiedCount: 2 };
        },
        __listIds: async (query: unknown) => {
          const asked = idsAsked(query);
          if (asked) return asked.filter((id) => !removed.has(id));
          listQueries.push(query);
          return [...ids];
        },
        __databaseModel: {
          __remove: async () => {
            throw new Error("cascade reached the target model directly");
          },
        },
      },
    };
  };

  const removeWithChild = (field: { key: string } & Record<string, unknown>) =>
    constantOf("cascadeChild", { removeWith: new Map([[field.key, field]]) });

  const buildCascade = (
    parentConstant: typeof serverResolverTestConstant,
    child: ReturnType<typeof childTarget> | null,
    childConstant?: typeof serverResolverTestConstant,
  ) => {
    class CascadeService extends ServerResolverTestService {}
    const cascade = new CascadeRunner();
    cascade.register(parentConstant, new DocumentSchema(), CascadeService as never);
    if (child) cascade.register(childConstant ?? constantOf("cascadeChild", {}), new DocumentSchema(), child.srvRef);
    cascade.seal(() => child?.service as never);
    const ServiceRef = ServiceResolver.resolveDatabaseService(
      serverResolverTestDatabase,
      CascadeService as never,
      cascade,
    );
    const service = new ServiceRef() as InstanceType<typeof ServiceRef> & {
      __databaseModel: Record<string, (...args: unknown[]) => Promise<unknown>>;
      __remove: (id: string) => Promise<Record<string, unknown>>;
    };
    return { service, cascade };
  };

  test("removes each referenced document through the target's service, not its model", async () => {
    const child = childTarget(true);
    const { service } = buildCascade(
      constantOf(parentRef, { removeRef: new Map([["cover", cascadeChildFull]]) }),
      child,
      cascadeChildConstant,
    );
    service.__databaseModel = { ...noneRemoved, __remove: async (id: string) => ({ id, cover: "file-1" }) } as never;

    await service.__remove("parent-1");

    expect(child.calls).toEqual([{ method: "__remove", arg: "file-1" }]);
  });

  test("removes every id of an array field and skips an empty one", async () => {
    const child = childTarget(true);
    const { service } = buildCascade(
      constantOf(parentRef, { removeRef: new Map([["cover", cascadeChildFull]]) }),
      child,
      cascadeChildConstant,
    );
    service.__databaseModel = {
      ...noneRemoved,
      __remove: async (id: string) => ({ id, cover: ["file-1", "file-2"] }),
    } as never;
    await service.__remove("parent-1");
    expect(child.calls.map((call) => call.arg)).toEqual(["file-1", "file-2"]);

    child.calls.length = 0;
    service.__databaseModel = { ...noneRemoved, __remove: async (id: string) => ({ id, cover: null }) } as never;
    await service.__remove("parent-2");
    expect(child.calls).toEqual([]);
  });

  test("skips a referenced document another cascade already removed, and still runs the edges after it", async () => {
    const child = childTarget(true);
    const { service } = buildCascade(
      constantOf(parentRef, {
        removeRef: new Map([
          ["cover", cascadeChildFull],
          ["gallery", cascadeChildFull],
        ]),
      }),
      child,
      cascadeChildConstant,
    );
    await child.service.__remove("file-shared");
    child.calls.length = 0;
    service.__databaseModel = {
      ...noneRemoved,
      __remove: async (id: string) => ({ id, cover: "file-shared", gallery: ["file-own"] }),
    } as never;

    await service.__remove("parent-2");

    expect(child.calls).toEqual([{ method: "__remove", arg: "file-own" }]);
  });

  test("goes on when another request removes a target first, and past any other failure, which it throws", async () => {
    const child = childTarget(true);
    const { service } = buildCascade(
      constantOf(parentRef, { removeRef: new Map([["gallery", cascadeChildFull]]) }),
      child,
      cascadeChildConstant,
    );
    service.__databaseModel = {
      ...noneRemoved,
      __remove: async (id: string) => ({ id, gallery: ["file-taken", "file-own"] }),
    } as never;
    const missed = (id: string) => new NoDocumentError("No Document", { lookup: { refName: "cascadeChild", id } });
    const removed: string[] = [];
    let refusal: Error = missed("file-taken");
    child.service.__remove = async (id: string) => {
      if (id === "file-taken") throw refusal;
      removed.push(id);
      return { id };
    };
    await service.__remove("parent-1");
    expect(removed).toEqual(["file-own"]);

    refusal = missed("something-else");
    await expect(service.__remove("parent-2")).rejects.toBe(refusal);
    expect(removed).toEqual(["file-own", "file-own"]);
  });

  test("looks up a long array's live ids in chunks a database can bind, and removes every one", async () => {
    const removed: string[] = [];
    const lookups: number[] = [];
    const gallery = Array.from({ length: 450 }, (_, idx) => `file-${idx}`);
    class SideEffectService {
      async _postRemove(doc: unknown) {
        return doc;
      }
    }
    const fileService = {
      __listIds: async (query: unknown) => {
        const asked = idsAsked(query) ?? [];
        lookups.push(asked.length);
        if (asked.length > 200) throw new Error("too many bound parameters");
        return asked.filter((id) => !removed.includes(id));
      },
      __remove: async (id: string) => {
        removed.push(id);
        return { id };
      },
    };
    const cascade = new CascadeRunner();
    cascade.register(
      constantOf(parentRef, { removeRef: new Map([["gallery", cascadeChildFull]]) }),
      new DocumentSchema(),
      SideEffectService as never,
    );
    cascade.register(cascadeChildConstant, new DocumentSchema(), SideEffectService as never);
    cascade.seal(() => fileService as never);

    await cascade.run(parentRef, { id: "parent-1", gallery });

    expect(lookups).toEqual([200, 200, 50]);
    expect(removed).toEqual(gallery);
  });

  const bulkRemoveOf = async (length: number) => {
    const removed: string[] = [];
    const chunks: { size: number; inTransaction: boolean }[] = [];
    const gallery = Array.from({ length }, (_, idx) => `file-${idx}`);
    let inTransaction = false;
    let transactions = 0;
    const fileService = {
      __removeMany: async (query: unknown) => {
        const asked = idsAsked(query) ?? [];
        chunks.push({ size: asked.length, inTransaction });
        if (asked.length > 200) throw new Error("too many bound parameters");
        removed.push(...asked);
        return { acknowledged: true, matchedCount: asked.length, modifiedCount: asked.length };
      },
      transaction: async <T>(fn: () => Promise<T>) => {
        transactions += 1;
        inTransaction = true;
        try {
          return await fn();
        } finally {
          inTransaction = false;
        }
      },
    };
    class PlainParentService {}
    class PlainFileService {}
    const cascade = new CascadeRunner();
    cascade.register(
      constantOf(parentRef, { removeRef: new Map([["gallery", cascadeChildFull]]) }),
      new DocumentSchema(),
      PlainParentService as never,
    );
    cascade.register(cascadeChildConstant, new DocumentSchema(), PlainFileService as never);
    cascade.seal(() => fileService as never);
    await cascade.run(parentRef, { id: "parent-1", gallery });
    expect(removed).toEqual(gallery);
    return { chunks, transactions };
  };

  test("removes a long array in one query per chunk a database can bind, all in one transaction", async () => {
    expect(await bulkRemoveOf(450)).toEqual({
      chunks: [
        { size: 200, inTransaction: true },
        { size: 200, inTransaction: true },
        { size: 50, inTransaction: true },
      ],
      transactions: 1,
    });
  });

  test("removes an array of exactly one chunk in one query, opening no transaction", async () => {
    expect(await bulkRemoveOf(200)).toEqual({ chunks: [{ size: 200, inTransaction: false }], transactions: 0 });
  });

  test("removes an array one past a chunk in two queries inside one transaction", async () => {
    expect(await bulkRemoveOf(201)).toEqual({
      chunks: [
        { size: 200, inTransaction: true },
        { size: 1, inTransaction: true },
      ],
      transactions: 1,
    });
  });

  test("removes a document once when several fields or array entries hold its id", async () => {
    const child = childTarget(true);
    const { service } = buildCascade(
      constantOf(parentRef, {
        removeRef: new Map([
          ["enCover", cascadeChildFull],
          ["koCover", cascadeChildFull],
          ["gallery", cascadeChildFull],
        ]),
      }),
      child,
      cascadeChildConstant,
    );
    service.__databaseModel = {
      ...noneRemoved,
      __remove: async (id: string) => ({
        id,
        enCover: "file-1",
        koCover: "file-1",
        gallery: ["file-2", "file-1", "file-2"],
      }),
    } as never;

    await service.__remove("parent-1");

    expect(child.calls.map((call) => call.arg)).toEqual(["file-1", "file-2"]);
  });

  // parent -removeWith-> middle -removeRef-> file; the parent reaches the same file first, by its own field or as its owner.
  const nestedCascade = (parentHoldsFile: boolean) => {
    const removed: string[] = [];
    const owned: Record<string, string[]> = {
      cascadeChild: parentHoldsFile ? [] : ["file-1"],
      cascadeMiddle: ["middle-1"],
    };
    class SideEffectService {
      async _postRemove(doc: unknown) {
        return doc;
      }
    }
    const cascade = new CascadeRunner();
    const serviceOf = (refName: string) => ({
      __listIds: async (query: unknown) =>
        (idsAsked(query) ?? owned[refName] ?? []).filter((id) => !removed.includes(`${refName}:${id}`)),
      __remove: async (id: string) => {
        if (removed.includes(`${refName}:${id}`)) throw new Error(`No Document (${refName}): ${id}`);
        removed.push(`${refName}:${id}`);
        if (refName === "cascadeMiddle") await cascade.run(refName, { id, cover: "file-1" });
        return { id };
      },
    });
    const services: Record<string, ReturnType<typeof serviceOf>> = {
      cascadeChild: serviceOf("cascadeChild"),
      cascadeMiddle: serviceOf("cascadeMiddle"),
    };
    const ownedByParent = new Map([
      ["parent", { key: "parent", modelRef: null, refName: parentRef, typeKey: null, typeValues: [] }],
    ]);
    const parentFields = parentHoldsFile ? { removeRef: new Map([["cover", cascadeChildFull]]) } : {};
    cascade.register(constantOf(parentRef, parentFields), new DocumentSchema(), SideEffectService as never);
    cascade.register(
      parentHoldsFile ? cascadeChildConstant : constantOf("cascadeChild", { removeWith: ownedByParent }),
      new DocumentSchema(),
      SideEffectService as never,
    );
    cascade.register(
      constantOf("cascadeMiddle", { removeRef: new Map([["cover", cascadeChildFull]]), removeWith: ownedByParent }),
      new DocumentSchema(),
      SideEffectService as never,
    );
    cascade.seal((refName) => (services[refName] ?? {}) as never);
    return { cascade, removed };
  };

  test("removes an array holding the same id twice in one query naming each id once", async () => {
    const child = childTarget();
    const { service } = buildCascade(
      constantOf(parentRef, { removeRef: new Map([["gallery", cascadeChildFull]]) }),
      child,
      cascadeChildConstant,
    );
    service.__databaseModel = {
      ...noneRemoved,
      __remove: async (id: string) => ({ id, gallery: ["file-1", "file-2", "file-1"] }),
    } as never;

    await service.__remove("parent-1");

    expect(child.calls).toEqual([
      { method: "__removeMany", arg: { id: documentQueryHelper.oneOf(["file-1", "file-2"]) } },
    ]);
  });

  test("skips a document the parent removed through its own field when a child it removes holds it too", async () => {
    const { cascade, removed } = nestedCascade(true);

    await cascade.run(parentRef, { id: "parent-1", cover: "file-1" });

    expect(removed).toEqual(["cascadeChild:file-1", "cascadeMiddle:middle-1"]);
  });

  test("skips a document a removeWith step already removed when a later child points at it", async () => {
    const { cascade, removed } = nestedCascade(false);

    await cascade.run(parentRef, { id: "parent-1" });

    expect(removed).toEqual(["cascadeChild:file-1", "cascadeMiddle:middle-1"]);
  });

  // gallery holds A and 200 siblings that, with an older C, name A as their owner: A's first drain page is all siblings.
  const pagedOverlap = (anyOwner: boolean) => {
    const ownerKey = anyOwner ? "owner" : "parent";
    const siblings = Array.from({ length: 200 }, (_, idx) => `b-${idx}`);
    const ownerOf = new Map<string, string>([...siblings.map((id) => [id, "a"] as const), ["c", "a"]]);
    const removed: string[] = [];
    class SideEffectService {
      async _postRemove(doc: unknown) {
        return doc;
      }
    }
    const cascade = new CascadeRunner();
    const service = {
      __listIds: async (query: Record<string, unknown>, option?: { limit?: number }) =>
        idsAsked(query)?.filter((id) => !removed.includes(id)) ??
        [...ownerOf]
          .filter(([id, owner]) => owner === query[ownerKey] && !removed.includes(id))
          .map(([id]) => id)
          .slice(0, option?.limit),
      __remove: async (id: string) => {
        if (removed.includes(id)) throw new Error(`No Document (cascadeChild): ${id}`);
        removed.push(id);
        await cascade.run("cascadeChild", { id });
        return { id };
      },
    };
    const owned = anyOwner
      ? { key: ownerKey, modelRef: null, refName: null, typeKey: "ownerType", typeValues: [], anyOwner: true }
      : { key: ownerKey, modelRef: null, refName: "cascadeChild", typeKey: null, typeValues: [] };
    cascade.register(
      constantOf(parentRef, { removeRef: new Map([["gallery", cascadeChildFull]]) }),
      new DocumentSchema(),
      SideEffectService as never,
    );
    cascade.register(
      constantOf("cascadeChild", { removeWith: new Map([[ownerKey, owned]]) }),
      new DocumentSchema(),
      SideEffectService as never,
    );
    cascade.seal(() => service as never);
    return { cascade, removed, gallery: ["a", ...siblings] };
  };

  test("drains every child of an array entry even when its first page is siblings the array removes later", async () => {
    const { cascade, removed, gallery } = pagedOverlap(false);

    await cascade.run(parentRef, { id: "parent-1", gallery });

    expect(removed).toContain("c");
    expect(removed).toHaveLength(202);
  });

  test("drains every wildcard child of an array entry even when its first page is siblings the array removes later", async () => {
    const { cascade, removed, gallery } = pagedOverlap(true);

    await cascade.run(parentRef, { id: "parent-1", gallery });

    expect(removed).toContain("c");
    expect(removed).toHaveLength(202);
  });

  test("fails to seal when a cascade target is not mounted", () => {
    const cascade = new CascadeRunner();
    cascade.register(
      constantOf(parentRef, { removeRef: new Map([["cover", cascadeChildFull]]) }),
      new DocumentSchema(),
      ServerResolverTestService as never,
    );
    expect(() => cascade.seal(() => null as never)).toThrow('removes "cascadeChild", which this app does not mount');
  });

  test("removes the children that name the removed document as their owner", async () => {
    const child = childTarget(true);
    const { service } = buildCascade(
      constantOf(parentRef, {}),
      child,
      removeWithChild({ key: "parent", modelRef: null, refName: parentRef, typeKey: null, typeValues: [] }),
    );
    service.__databaseModel = { ...noneRemoved, __remove: async (id: string) => ({ id }) } as never;

    await service.__remove("parent-1");

    expect(child.calls).toEqual([
      { method: "__remove", arg: "child-1" },
      { method: "__remove", arg: "child-2" },
    ]);
  });

  test("removes children in one query when the target carries no removal side effect", async () => {
    const child = childTarget();
    const { service } = buildCascade(
      constantOf(parentRef, {}),
      child,
      removeWithChild({ key: "parent", modelRef: null, refName: parentRef, typeKey: null, typeValues: [] }),
    );
    service.__databaseModel = { ...noneRemoved, __remove: async (id: string) => ({ id }) } as never;

    await service.__remove("parent-1");

    expect(child.calls).toEqual([{ method: "__removeMany", arg: { parent: "parent-1" } }]);
  });

  test("keeps the owner type in the query of a polymorphic child", async () => {
    const child = childTarget();
    const { service } = buildCascade(
      constantOf(parentRef, {}),
      child,
      removeWithChild({
        key: "owner",
        modelRef: null,
        refName: null,
        typeKey: "ownerType",
        typeValues: [parentRef, "unmounted"],
      }),
    );
    service.__databaseModel = { ...noneRemoved, __remove: async (id: string) => ({ id }) } as never;

    await service.__remove("parent-1");

    expect(child.calls).toEqual([{ method: "__removeMany", arg: { owner: "parent-1", ownerType: parentRef } }]);
  });

  test("sweeps a wildcard child on every removal, one document at a time", async () => {
    const child = childTarget();
    const { service } = buildCascade(
      constantOf(parentRef, {}),
      child,
      removeWithChild({
        key: "owner",
        modelRef: null,
        refName: null,
        typeKey: "ownerType",
        typeValues: [],
        anyOwner: true,
      }),
    );
    service.__databaseModel = { ...noneRemoved, __remove: async (id: string) => ({ id }) } as never;

    await service.__remove("parent-1");

    expect(child.listQueries.at(0)).toEqual({ owner: "parent-1", ownerType: parentRef });
    expect(child.calls).toEqual([
      { method: "__remove", arg: "child-1" },
      { method: "__remove", arg: "child-2" },
    ]);
  });
});

describe("ServiceResolver declaration contracts", () => {
  test("patches database services with CRUD, filter, and hook-chain implementations", async () => {
    const cascade = new CascadeRunner();
    cascade.register(serverResolverTestConstant, new DocumentSchema(), ServerResolverTestService);
    cascade.seal((refName) => {
      throw new Error(`unexpected cascade lookup: ${refName}`);
    });
    const ServiceRef = ServiceResolver.resolveDatabaseService(
      serverResolverTestDatabase,
      ServerResolverTestService,
      cascade,
    );
    const service = new ServiceRef() as InstanceType<typeof ServiceRef> & {
      __databaseModel: Record<string, (...args: unknown[]) => Promise<unknown>>;
      __create: (data: Record<string, unknown>) => Promise<Record<string, unknown>>;
      createServerResolverTestItem: (data: Record<string, unknown>) => Promise<Record<string, unknown>>;
      listInCategory: (...args: unknown[]) => Promise<unknown>;
      existsInCategory: (...args: unknown[]) => Promise<unknown>;
      queryInCategory: (...args: unknown[]) => unknown;
      getServerResolverTestItem: (id: string) => Promise<unknown>;
      removeInCategory: (...args: unknown[]) => Promise<unknown>;
      removeOneInCategory: (...args: unknown[]) => Promise<unknown>;
      updateInCategory: (...args: unknown[]) => { set: (update: unknown) => Promise<unknown> };
      updateOneInCategory: (...args: unknown[]) => { set: (update: unknown) => Promise<unknown> };
    };
    const databaseCalls: { method: string; args: unknown[] }[] = [];
    service.__databaseModel = new Proxy(
      {},
      {
        get:
          (_target, prop: string) =>
          async (...args: unknown[]) => {
            databaseCalls.push({ method: prop, args });
            if (prop === "__create") return { ...((args[0] as Record<string, unknown>) ?? {}), stored: true };
            if (prop === "__exists") return "exists-id";
            if (prop === "__get") return { id: args[0], title: "loaded" };
            return { method: prop, args };
          },
      },
    );

    const created = await service.createServerResolverTestItem({ title: "Alpha" });

    expect(databaseCalls[0]).toEqual({
      method: "__create",
      args: [{ title: "Alpha", parentPreCreate: true, childPreCreate: true }],
    });
    expect(created).toMatchObject({
      stored: true,
      parentPostCreate: true,
      childPostCreate: true,
    });

    await service.listInCategory("news", false, { skip: 1, limit: 3, sort: "titleAsc" });
    expect(databaseCalls.at(-1)).toEqual({
      method: "__list",
      args: [
        { kind: "all", queries: [{ category: "news" }, { removedAt: { kind: "op", op: "empty" } }] },
        { skip: 1, limit: 3, sort: "titleAsc" },
      ],
    });
    expect(await service.existsInCategory("news", true)).toBe("exists-id");
    expect(service.queryInCategory("news", true)).toEqual({ kind: "all", queries: [{ category: "news" }, {}] });
    expect(service.queryInCategory("news")).toEqual({
      kind: "all",
      queries: [{ category: "news" }, { removedAt: { kind: "op", op: "empty" } }],
    });
    expect(await service.getServerResolverTestItem(validId)).toEqual({ id: validId, title: "loaded" });
  });

  test("creates many rows: every pre-create hook, one model write, then every post-create, opening no transaction of its own", async () => {
    const cascade = new CascadeRunner();
    cascade.register(serverResolverTestConstant, new DocumentSchema(), ServerResolverTestService);
    cascade.seal(() => null as never);
    const ServiceRef = ServiceResolver.resolveDatabaseService(
      serverResolverTestDatabase,
      ServerResolverTestService,
      cascade,
    );
    const service = new ServiceRef() as unknown as {
      __databaseModel: Record<string, (...args: unknown[]) => Promise<unknown>>;
      createServerResolverTestItemMany: (data: Record<string, unknown>[]) => Promise<Record<string, unknown>[]>;
    };
    const steps: string[] = [];
    Object.assign(service, {
      transaction: async (fn: () => Promise<unknown>) => {
        steps.push("transaction");
        return await fn();
      },
    });
    const writes: unknown[][] = [];
    service.__databaseModel = {
      __createMany: async (rows: unknown) => {
        steps.push("write");
        writes.push(rows as unknown[]);
        return (rows as Record<string, unknown>[]).map((row, idx) => ({ ...row, id: `id${idx}` }));
      },
    };

    const created = await service.createServerResolverTestItemMany([{ title: "Alpha" }, { title: "Beta" }]);

    expect(steps).toEqual(["write"]);
    expect(writes).toEqual([
      [
        { title: "Alpha", parentPreCreate: true, childPreCreate: true },
        { title: "Beta", parentPreCreate: true, childPreCreate: true },
      ],
    ]);
    expect(created.map(({ id, title }) => ({ id, title }))).toEqual([
      { id: "id0", title: "Alpha" },
      { id: "id1", title: "Beta" },
    ]);
    expect(created.every((doc) => doc.parentPostCreate && doc.childPostCreate)).toBe(true);
    expect(await service.createServerResolverTestItemMany([])).toEqual([]);
    expect(steps).toEqual(["write"]);
  });

  test("creates many rows on SQLite in one commit before any _postCreate, so a _postCreate refusing a row keeps them all", async () => {
    const driver = await ConformanceEnv.openSqlDriver("sqlite", { memory: true });
    try {
      const { instance } = await bootModel<{ __count: (query?: unknown) => Promise<number> }>(
        driver.database as unknown as FakeSqliteDatabase,
      );
      const postCreated: string[] = [];
      class RefusingPostCreateService extends serve(serverResolverTestDatabase, () => ({})) {
        override async _postCreate<Created extends { title: string }>(doc: Created) {
          postCreated.push(doc.title);
          if (doc.title === "Beta") throw new Error("serverResolverTestItem.error.postCreateRefused");
          return doc;
        }
      }
      const cascade = new CascadeRunner();
      cascade.register(serverResolverTestConstant, new DocumentSchema(), RefusingPostCreateService);
      cascade.seal(() => null as never);
      const ServiceRef = ServiceResolver.resolveDatabaseService(
        serverResolverTestDatabase,
        RefusingPostCreateService,
        cascade,
      );
      const service = new ServiceRef() as unknown as RefusingPostCreateService & {
        createServerResolverTestItemMany: (data: Record<string, unknown>[]) => Promise<unknown[]>;
      };
      Object.assign(service, { __databaseModel: instance, __database: driver.database });
      const row = { ownerId: validId, category: "news", nested: { label: "n" }, secret: "s", resolvedLabel: "r" };

      await expect(
        service.createServerResolverTestItemMany([
          { ...row, title: "Alpha" },
          { ...row, title: "Beta" },
          { ...row, title: "Gamma" },
        ]),
      ).rejects.toThrow("serverResolverTestItem.error.postCreateRefused");

      expect(postCreated).toEqual(["Alpha", "Beta"]);
      expect(await instance.__count({})).toBe(3);
    } finally {
      await driver.close();
    }
  });

  test("keeps a service's own create<Model>Many, written before the generated one existed", async () => {
    class OwnBatchService extends serve(serverResolverTestDatabase, () => ({})) {
      // @ts-expect-error A service written before the generated method takes its own arguments, and typechecks no more.
      async createServerResolverTestItemMany(num: number) {
        return Array.from({ length: num }, (_, idx) => ({ id: `own${idx}` }));
      }
    }
    const cascade = new CascadeRunner();
    cascade.register(serverResolverTestConstant, new DocumentSchema(), OwnBatchService);
    cascade.seal(() => null as never);
    const ServiceRef = ServiceResolver.resolveDatabaseService(serverResolverTestDatabase, OwnBatchService, cascade);
    const service = new ServiceRef() as unknown as OwnBatchService & { __createMany: unknown };

    expect(await service.createServerResolverTestItemMany(2)).toEqual([{ id: "own0" }, { id: "own1" }]);
    expect(typeof service.__createMany).toBe("function");
  });

  test("changes a stored document through the service in one call, typed as the document, and a service's own change<Model> stays", async () => {
    const driver = await ConformanceEnv.openSqlDriver("sqlite", { memory: true });
    const resolved = <Service>(srvRef: Parameters<typeof ServiceResolver.resolveDatabaseService>[1]) => {
      const cascade = new CascadeRunner();
      cascade.register(serverResolverTestConstant, new DocumentSchema(), srvRef);
      cascade.seal(() => null as never);
      const ServiceRef = ServiceResolver.resolveDatabaseService(serverResolverTestDatabase, srvRef, cascade);
      return new ServiceRef() as unknown as Service;
    };
    try {
      const { instance } = await bootModel(driver.database as unknown as FakeSqliteDatabase);
      class ChangingService extends serve(serverResolverTestDatabase, () => ({})) {
        async rename(id: string, title: string) {
          return await this.changeServerResolverTestItem(id, (item) => item.set({ title: `${item.title} ${title}` }));
        }
        async renameLater(id: string) {
          // @ts-expect-error A change that awaits would hold the row for as long as what it waits for takes.
          return await this.changeServerResolverTestItem(id, async (item) => await Promise.resolve(item));
        }
      }
      const service = Object.assign(resolved<ChangingService>(ChangingService), { __databaseModel: instance });
      const row = { ownerId: validId, category: "news", nested: { label: "n" }, secret: "s", resolvedLabel: "r" };
      const { id } = (await service.__databaseModel.__create({ ...row, title: "Alpha" } as never)) as { id: string };
      const changed = await Promise.all([service.rename(id, "b"), service.rename(id, "c")]);
      expect(changed.map(({ title }) => title)).toEqual(["Alpha b", "Alpha b c"]);
      await expect(service.renameLater(id)).rejects.toThrow("returns the document it was given");

      class OwnChangeService extends serve(serverResolverTestDatabase, () => ({})) {
        // @ts-expect-error A service written before the generated method takes its own arguments, and typechecks no more.
        async changeServerResolverTestItem(title: string) {
          return `own ${title}`;
        }
      }
      expect(await resolved<OwnChangeService>(OwnChangeService).changeServerResolverTestItem("one")).toBe("own one");
    } finally {
      await driver.close();
    }
  });

  test("removes several documents through the service by id, and a service's own remove<Model>Many stays", async () => {
    const driver = await ConformanceEnv.openSqlDriver("sqlite", { memory: true });
    const resolved = <Service>(srvRef: Parameters<typeof ServiceResolver.resolveDatabaseService>[1]) => {
      const cascade = new CascadeRunner();
      cascade.register(serverResolverTestConstant, new DocumentSchema(), srvRef);
      cascade.seal(() => null as never);
      const ServiceRef = ServiceResolver.resolveDatabaseService(serverResolverTestDatabase, srvRef, cascade);
      return new ServiceRef() as unknown as Service;
    };
    try {
      const { instance } = await bootModel(driver.database as unknown as FakeSqliteDatabase);
      class RemovingService extends serve(serverResolverTestDatabase, () => ({})) {
        async clear(ids: string[]) {
          return (await this.removeServerResolverTestItemMany(ids)).map(({ title }) => title);
        }
      }
      const service = Object.assign(resolved<RemovingService>(RemovingService), { __databaseModel: instance });
      Object.defineProperty(service, "__database", { value: driver.database });
      const row = { ownerId: validId, category: "news", nested: { label: "n" }, secret: "s", resolvedLabel: "r" };
      const ids: string[] = [];
      for (const title of ["Alpha", "Beta", "Gamma"])
        ids.push(((await service.__databaseModel.__create({ ...row, title } as never)) as { id: string }).id);
      const [alpha = "", beta = "", gamma = ""] = ids;
      expect(await service.clear([gamma, alpha, gamma])).toEqual(["Gamma", "Alpha"]);
      await expect(service.clear([beta, alpha])).rejects.toBeInstanceOf(NoDocumentError);
      expect(await instance.__count({})).toBe(1);

      class OwnRemoveService extends serve(serverResolverTestDatabase, () => ({})) {
        // @ts-expect-error A service written before the generated method takes its own arguments, and typechecks no more.
        async removeServerResolverTestItemMany(title: string) {
          return `own ${title}`;
        }
      }
      expect(await resolved<OwnRemoveService>(OwnRemoveService).removeServerResolverTestItemMany("one")).toBe(
        "own one",
      );
    } finally {
      await driver.close();
    }
  });

  test("keeps a create<Model>Many a lib service declares, mixed in through serve()", async () => {
    class LibBatchService extends serve(serverResolverTestDatabase, () => ({})) {
      // @ts-expect-error A service written before the generated method takes its own arguments, and typechecks no more.
      async createServerResolverTestItemMany(num: number) {
        return Array.from({ length: num }, (_, idx) => ({ id: `lib${idx}` }));
      }
    }
    class AppBatchService extends serve(serverResolverTestDatabase, () => ({}), LibBatchService) {}
    const cascade = new CascadeRunner();
    cascade.register(serverResolverTestConstant, new DocumentSchema(), AppBatchService);
    cascade.seal(() => null as never);
    const ServiceRef = ServiceResolver.resolveDatabaseService(serverResolverTestDatabase, AppBatchService, cascade);
    const service = new ServiceRef() as unknown as {
      createServerResolverTestItemMany: (num: number) => Promise<unknown>;
    };

    expect(await service.createServerResolverTestItemMany(2)).toEqual([{ id: "lib0" }, { id: "lib1" }]);
  });

  test("generates a query-level write per filter, with the patch on a terminal set()", async () => {
    const cascade = new CascadeRunner();
    cascade.register(serverResolverTestConstant, new DocumentSchema(), ServerResolverTestService);
    cascade.seal(() => null as never);
    const ServiceRef = ServiceResolver.resolveDatabaseService(
      serverResolverTestDatabase,
      ServerResolverTestService,
      cascade,
    );
    const service = new ServiceRef() as InstanceType<typeof ServiceRef> & {
      __databaseModel: Record<string, (...args: unknown[]) => Promise<unknown>>;
      removeInCategory: (...args: unknown[]) => Promise<unknown>;
      removeOneInCategory: (...args: unknown[]) => Promise<unknown>;
      purgeInCategory: (...args: unknown[]) => Promise<unknown>;
      updateInCategory: (...args: unknown[]) => { set: (update: unknown, options?: unknown) => Promise<unknown> };
      updateOneInCategory: (...args: unknown[]) => { set: (update: unknown, options?: unknown) => Promise<unknown> };
    };
    const calls: { method: string; args: unknown[] }[] = [];
    service.__databaseModel = new Proxy(
      {},
      {
        get:
          (_target, prop: string) =>
          async (...args: unknown[]) => {
            calls.push({ method: prop, args });
            return { acknowledged: true, matchedCount: 1, modifiedCount: 1 };
          },
      },
    );
    const query = { kind: "all", queries: [{ category: "news" }, { removedAt: { kind: "op", op: "empty" } }] };

    await service.removeInCategory("news");
    expect(calls.at(-1)).toEqual({ method: "__removeMany", args: [query] });
    await service.removeInCategory("news", { batches: true });
    expect(calls.at(-1)).toEqual({ method: "__removeMany", args: [query, { batches: true }] });
    await service.removeOneInCategory("news");
    expect(calls.at(-1)).toEqual({ method: "__removeOne", args: [query] });
    await service.purgeInCategory("news");
    expect(calls.at(-1)).toEqual({ method: "__purgeMany", args: [query] });
    await service.purgeInCategory("news", { limit: 3 });
    expect(calls.at(-1)).toEqual({ method: "__purgeMany", args: [query, { limit: 3 }] });
    await service.updateInCategory("news").set({ title: "Beta" });
    expect(calls.at(-1)).toEqual({ method: "__updateMany", args: [query, { title: "Beta" }] });
    await service.updateInCategory("news").set({ title: "Beta" }, { batches: true });
    expect(calls.at(-1)).toEqual({ method: "__updateMany", args: [query, { title: "Beta" }, { batches: true }] });
    await service.updateInCategory("news").set({ title: "Beta" }, { touch: false });
    expect(calls.at(-1)).toEqual({ method: "__updateMany", args: [query, { title: "Beta" }, { touch: false }] });
    await service.updateOneInCategory("news").set({ title: "Beta" });
    expect(calls.at(-1)).toEqual({ method: "__updateOne", args: [query, { title: "Beta" }] });
    const pending = service.updateInCategory("news");
    expect(calls.at(-1)?.method).toBe("__updateOne");
    await pending.set({ title: "Gamma" });
    expect(calls.at(-1)).toEqual({ method: "__updateMany", args: [query, { title: "Gamma" }] });
  });

  test("refuses a filter keyed after its own model", () => {
    expect(() => assertFilterFitsCrud("chat", "chat", "Chat")).toThrow(
      'Filter "chat" on "chat" generates removeChat/updateChat',
    );
    expect(() => assertFilterFitsCrud("chat", "inRoom", "Chat")).not.toThrow();
  });
});

describe("SignalResolver declaration contracts", () => {
  test("the fetch client calls the route the server mounts, whatever the endpoint's routing options", () => {
    class RoutedEndpoint extends endpoint(serverResolverTestServiceModel, (builder) => ({
      ingest: builder.mutation(Boolean, { guards: [Public], path: "itemDrop" }).exec(() => true),
      rooted: builder
        .query(String, { guards: [Public], path: "/rooted/:id" })
        .param("id", ID)
        .exec((id) => id),
      aliased: builder
        .query(String, { guards: [Public], prefix: "custom" })
        .param("id", ID)
        .exec((id) => id),
      token: builder
        .mutation(String, { guards: [Public], prefix: false, globalPrefix: false, path: "oauth/token" })
        .exec(() => "token"),
      plain: builder.query(String, { guards: [Public] }).exec(() => "plain"),
    })) {}
    for (const [Endpoint, instance] of [
      [ServerResolverTestEndpoint, makeTestEndpoint()],
      [RoutedEndpoint, new RoutedEndpoint()],
    ] as const) {
      const resolved = resolveWith(Endpoint, instance as never);
      const signal = FetchSerializer.serializeDatabaseSignal(ServerResolverTestSlice, Endpoint);
      const clientRoutes = Object.entries(signal.endpoint)
        .filter(([, serialized]) => serialized.type === "query" || serialized.type === "mutation")
        .map(([key, serialized]) => {
          const path = FetchClient.makeHttpUrl(key, serialized, signal.prefix, new Map());
          return [path, serialized.globalPrefix === false ? { globalPrefix: false as const } : undefined] as const;
        });
      expect(clientRoutes.map(([path]) => path).sort()).toEqual(
        Object.keys(resolved.routes ?? {}).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
      );
      for (const [path, option] of clientRoutes) expect(resolved.routeOptions?.[path]).toEqual(option);
    }
  });

  test("turns endpoint declarations into HTTP and websocket route handlers", async () => {
    resetResolverOrder();
    const { registry, websocket } = withFakeWebsocket();

    const resolved = resolveWith(ServerResolverTestEndpoint, makeTestEndpoint(), {
      registry,
      middleware: new Map([["serverResolverTestMiddleware", ServerResolverTestMiddleware]]),
    });

    expect(Object.keys(resolved.routes ?? {}).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))).toEqual([
      "/getTitle/:id",
      "/serverResolverTestItem/updateTitle/:id",
    ]);
    expect(resolved.routeOptions?.["/getTitle/:id"]).toEqual({ globalPrefix: false });

    const response = await (
      resolved.routes?.["/getTitle/:id"] as { GET?: (req: Bun.BunRequest) => Promise<Response> }
    )?.GET?.(makeHttpRequest({ url: `http://localhost/getTitle/${validId}?suffix=ok`, params: { id: validId } }));
    expect(await response?.json()).toBe(`${validId}:ok:public`);
    expect(resolverOrder).toEqual([
      "global-before",
      "global-before",
      `query:${validId}:ok`,
      "global-after",
      "global-after",
    ]);

    const mutationResponse = await (
      resolved.routes?.["/serverResolverTestItem/updateTitle/:id"] as {
        POST?: (req: Bun.BunRequest) => Promise<Response>;
      }
    )?.POST?.(
      makeHttpRequest({
        url: `http://localhost/updateTitle/${validId}`,
        params: { id: validId },
        body: {
          data: {
            ownerId: "65f0a1b2c3d4e5f6a7b8c9d0",
            category: "news",
            title: "Alpha",
            count: 1,
            tags: ["featured"],
            nested: { label: "Nested" },
          },
        },
      }),
    );
    expect(await mutationResponse?.json()).toMatchObject({
      id: validId,
      category: "news",
      title: "Alpha",
    });

    const ws = makeWs();
    const ack = await resolved.wsRoutes?.roomFeed?.(ws, [validId], "subscribe");
    expect(ack).toEqual({
      type: "sub",
      roomId: `roomFeed-${validId}`,
      requestRoomId: `roomFeed-${validId}`,
      subscribe: true,
    });
    expect(ws.subscribed).toEqual([`roomFeed-${validId}`]);
    expect(websocket.instance.calls).toContainEqual({ method: "joinRoom", args: [ws, `roomFeed-${validId}`] });

    const message = await resolved.wsRoutes?.echoMessage?.(ws, ["hello"], "message");
    expect(message).toEqual({ type: "msg", key: "echoMessage", data: "echo:hello" });
  });

  test("mounts a query and a mutation that share a custom path, and refuses a duplicated method", () => {
    class SharedPathEndpoint extends endpoint(serverResolverTestServiceModel, (builder) => ({
      readRow: builder.query(String, { guards: [Public], prefix: false, path: "rest/v1/item" }).exec(() => "read"),
      writeRow: builder.mutation(String, { guards: [Public], prefix: false, path: "rest/v1/item" }).exec(() => "write"),
    })) {}
    const resolved = resolveWith(SharedPathEndpoint, new SharedPathEndpoint());
    expect(Object.keys(resolved.routes?.["/rest/v1/item"] ?? {}).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))).toEqual([
      "GET",
      "POST",
    ]);

    class DoubledPathEndpoint extends endpoint(serverResolverTestServiceModel, (builder) => ({
      readRow: builder.query(String, { guards: [Public], prefix: false, path: "rest/v1/item" }).exec(() => "read"),
      readRowAgain: builder.query(String, { guards: [Public], prefix: false, path: "rest/v1/item" }).exec(() => "read"),
    })) {}
    expect(() => resolveWith(DoubledPathEndpoint, new DoubledPathEndpoint())).toThrow(
      "Route conflict: GET /rest/v1/item is declared more than once",
    );
  });

  test("mounts a mutation under the verb it declares", () => {
    class VerbEndpoint extends endpoint(serverResolverTestServiceModel, (builder) => ({
      createRow: builder
        .mutation(String, { guards: [Public], prefix: false, path: "rest/v1/item" })
        .exec(() => "create"),
      patchRow: builder
        .mutation(String, { guards: [Public], prefix: false, path: "rest/v1/item", method: "PATCH" })
        .exec(() => "patch"),
    })) {}
    const resolved = resolveWith(VerbEndpoint, new VerbEndpoint());
    expect(Object.keys(resolved.routes?.["/rest/v1/item"] ?? {}).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))).toEqual([
      "PATCH",
      "POST",
    ]);
  });

  test("folds two endpoint classes into one table and refuses a path both of them serve", () => {
    const table = {} as NonNullable<ReturnType<typeof SignalResolver.resolveEndpoint>["routes"]>;
    SignalResolver.mergeHttpRoutes(table, { "/rest/v1/item": { GET: () => new Response("read") } });
    SignalResolver.mergeHttpRoutes(table, { "/rest/v1/item": { POST: () => new Response("write") } });
    expect(Object.keys(table["/rest/v1/item"] ?? {}).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))).toEqual([
      "GET",
      "POST",
    ]);
    expect(() =>
      SignalResolver.mergeHttpRoutes(table, { "/rest/v1/item": { POST: () => new Response("write") } }),
    ).toThrow("Route conflict: POST /rest/v1/item is declared more than once");
    expect(
      thrownBy(() => SignalResolver.mergeHttpRoutes(table, { "/rest/v1/item": { POST: () => new Response("write") } })),
    ).toMatchObject({ code: "routeConflict", statusCode: 500 });
  });

  test("guards a pubsub subscribe and revokes the room once the socket loses access", async () => {
    resetResolverOrder();
    const { registry, websocket } = withFakeWebsocket();
    const resolved = resolveWith(ServerResolverTestEndpoint, makeTestEndpoint(), { registry });
    const roomId = `guardedRoomFeed-${validId}`;

    const anonymous = makeWs();
    await expect(resolved.wsRoutes?.guardedRoomFeed?.(anonymous, [validId], "subscribe")).rejects.toThrow(
      "Access denied by guard: ServerResolverTestRoomGuard",
    );

    const member = makeWs();
    member.data.account = { role: "member" };
    const ack = await resolved.wsRoutes?.guardedRoomFeed?.(member, [validId], "subscribe");
    expect(ack).toEqual({ type: "sub", roomId, requestRoomId: roomId, subscribe: true });
    expect(member.subscribed).toEqual([roomId]);
    expect(await SignalResolver.revalidateWsRooms(member, registry)).toEqual([]);

    member.data.account = { role: "guest" };
    expect(await SignalResolver.revalidateWsRooms(member, registry)).toEqual([roomId]);
    expect(member.unsubscribed).toEqual([roomId]);
    expect(websocket.instance.calls).toContainEqual({ method: "leaveRoom", args: [member, roomId] });
    expect(await SignalResolver.revalidateWsRooms(member, registry)).toEqual([]);
  });

  test("a guard that fails rather than refuses keeps the room on the hourly check, and loses it on one asked for", async () => {
    const { registry } = withFakeWebsocket();
    let isAway = false;
    class AwayGuard {
      static name = "AwayGuard";
      static scope = "account" as const;
      canPass(): boolean {
        if (isAway) throw new Error("the database is away");
        return true;
      }
    }
    class AwayRoomEndpoint extends endpoint(serverResolverTestServiceModel, (builder) => ({
      awayRoom: builder.pubsub(Int, { guards: [AwayGuard] }).room("roomId", ID),
    })) {}
    const { awayRoom } = resolveWith(AwayRoomEndpoint, new AwayRoomEndpoint(), { registry }).wsRoutes;
    const member = makeWs();
    await awayRoom(member, [validId], "subscribe");
    isAway = true;
    expect(await SignalResolver.revalidateWsRooms(member, registry, undefined, { failOpen: true })).toEqual([]);
    expect(await SignalResolver.revalidateWsRooms(member, registry)).toEqual([`awayRoom-${validId}`]);
  });

  test("a subscribe still running when the rooms are checked again answers to what the check found changed", async () => {
    const { registry } = withFakeWebsocket();
    const entered = Promise.withResolvers<void>();
    const held = Promise.withResolvers<void>();
    class SlowRoomEndpoint extends endpoint(serverResolverTestServiceModel, (builder) => ({
      slowRoom: builder
        .pubsub(Int, { guards: [ServerResolverTestRoomGuard] })
        .room("roomId", ID)
        .exec(async () => {
          entered.resolve();
          await held.promise;
        }),
    })) {}
    const { slowRoom } = resolveWith(SlowRoomEndpoint, new SlowRoomEndpoint(), { registry }).wsRoutes;
    const member = makeWs();
    member.data.account = { role: "member" };
    const subscribing = slowRoom(member, [validId], "subscribe");
    await entered.promise;
    member.data.account = { role: "guest" };
    expect(await SignalResolver.revalidateWsRooms(member, registry)).toEqual([]);
    held.resolve();
    await expect(subscribing).rejects.toMatchObject({ statusCode: 403 });
    expect(member.subscribed).toEqual([]);
  });

  test("a pubsub with no exec runs its guards, parses its room, joins it and receives what is published", async () => {
    const { registry, websocket } = withFakeWebsocket();
    const localPublishes: { roomId: string; data: unknown }[] = [];
    SignalResolver.setLocalPublish((roomId, data) => localPublishes.push({ roomId, data }), websocket.instance);
    class PlainRoomEndpoint extends endpoint(serverResolverTestServiceModel, (builder) => ({
      plainRoom: builder.pubsub(Int, { guards: [ServerResolverTestRoomGuard] }).room("roomId", ID),
    })) {}
    const { plainRoom } = resolveWith(PlainRoomEndpoint, new PlainRoomEndpoint(), { registry }).wsRoutes;
    const roomId = `plainRoom-${validId}`;

    const anonymous = makeWs();
    await expect(plainRoom(anonymous, [validId], "subscribe")).rejects.toThrow(
      "Access denied by guard: ServerResolverTestRoomGuard",
    );
    expect(anonymous.subscribed).toEqual([]);

    const member = makeWs();
    member.data.account = { role: "member" };
    await expect(plainRoom(member, ["not-an-id"], "subscribe")).rejects.toMatchObject({ statusCode: 400 });
    expect(await plainRoom(member, [validId], "subscribe")).toEqual({
      type: "sub",
      roomId,
      requestRoomId: roomId,
      subscribe: true,
    });
    expect(member.subscribed).toEqual([roomId]);

    class PlainRoomSignal extends serverSignal(
      PlainRoomEndpoint,
      internal(serverResolverTestServiceModel, () => ({})),
    ) {}
    const live = getDefaultLiveRegistry();
    const PlainRoomSignalRef = SignalResolver.resolveServerSignal(PlainRoomSignal, { registry, live });
    const publisher = new PlainRoomSignalRef() as InstanceType<typeof PlainRoomSignal>;
    await publisher.plainRoom(validId, 3);
    expect(localPublishes).toEqual([{ roomId, data: 3 }]);
  });

  test("a live slice's query gets the query helper, not a socket, after its own arguments", async () => {
    const seen: unknown[] = [];
    class HelperSlice extends slice(
      serverResolverTestServiceModel,
      { guards: { root: Public, get: Public, cru: Public } },
      (init) => ({
        inCategory: init({ guards: [Public] })
          .search("category", String)
          .live()
          .exec(function (...args: unknown[]) {
            seen.push(...args);
            return this.serverResolverTestItemService.queryInCategory("news");
          }),
      }),
    ) {}
    await resolveLiveRoute(HelperSlice).route(makeWs(), ["news"], "subscribe");
    expect(seen).toEqual(["news", documentQueryHelper]);
  });

  test("a machine token reaches a pubsub room's guards, and the room goes once the socket drops it", async () => {
    const saved = { ...process.env };
    Object.assign(process.env, {
      AKAN_PUBLIC_APP_NAME: "fleet",
      AKAN_PUBLIC_REPO_NAME: "akan",
      AKAN_PUBLIC_SERVE_DOMAIN: "example.com",
      AKAN_PUBLIC_ENV: "main",
      AKAN_MACHINE_PRIVATE_KEY: Ed25519Key.generate().privatePem,
    });
    resetEnvCache();
    try {
      class KioskOnly {
        static name = "KioskOnly";
        static scope = "account" as const;
        canPass(context: SignalContext): boolean {
          return context.get<{ machine?: MachineIdentity }>("account")?.machine?.kind === "kiosk";
        }
      }
      class MachineRoomEndpoint extends endpoint(serverResolverTestServiceModel, (builder) => ({
        commandOfPc: builder
          .pubsub(String, { guards: [KioskOnly] })
          .room("pcId", ID)
          .exec(() => undefined),
      })) {}
      const { registry } = withFakeWebsocket();
      const resolved = resolveWith(
        MachineRoomEndpoint,
        Object.assign(new MachineRoomEndpoint(), { serverResolverTestItemService: new ServerResolverTestService() }),
        { registry, middleware: new Map([[MachineAccount.refName, MachineAccount]]) },
      );
      const roomId = `commandOfPc-${validId}`;
      const token = MachineToken.issue({ kind: "kiosk", id: validId, version: 1 });

      const device = makeWs();
      device.data.headers = new Headers({ authorization: `Bearer ${token}` });
      await resolved.wsRoutes?.commandOfPc?.(device, [validId], "subscribe");
      expect(device.subscribed).toEqual([roomId]);
      expect(await SignalResolver.revalidateWsRooms(device, registry)).toEqual([]);
      (device.data.headers as Headers).delete("authorization");
      expect(await SignalResolver.revalidateWsRooms(device, registry)).toEqual([roomId]);

      const claimed = makeWs();
      claimed.data.headers = new Headers();
      claimed.data.account = { machine: { kind: "kiosk", id: validId, version: 1 } };
      await expect(resolved.wsRoutes?.commandOfPc?.(claimed, [validId], "subscribe")).rejects.toThrow(
        "Access denied by guard: KioskOnly",
      );
    } finally {
      for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
      Object.assign(process.env, saved);
      resetEnvCache();
    }
  });

  test("a resubscribe gets what it missed ahead of its ack, and an ack that says so", async () => {
    resetResolverOrder();
    const { registry, websocket } = withFakeWebsocket();
    const replay = new RoomReplay({ vouches: true });
    SignalResolver.setLocalPublish(() => undefined, websocket.instance, undefined, replay);
    try {
      const resolved = resolveWith(ServerResolverTestEndpoint, makeTestEndpoint(), { registry });
      const roomId = `roomFeed-${validId}`;
      const first = makeWs();
      const firstAck = (await resolved.wsRoutes?.roomFeed?.(first, [validId], "subscribe")) as WebsocketSubscribeAck;
      expect(firstAck.cursor).toMatchObject({ seq: 0 });
      for (const n of [1, 2, 3]) replay.frameOf({ type: "pub", roomId, data: { n } }, true);

      const sent: string[] = [];
      const back = Object.assign(makeWs(), { send: (frame: string) => void sent.push(frame) });
      const since = { epoch: firstAck.cursor?.epoch ?? "", seq: 1 };
      const ack = (await resolved.wsRoutes?.roomFeed?.(back, [validId], "subscribe", {
        since,
      })) as WebsocketSubscribeAck;
      expect(sent.map((frame) => JSON.parse(frame).seq)).toEqual([2, 3]);
      expect(ack).toMatchObject({ replayed: true, cursor: { seq: 3 } });

      const lost = await resolved.wsRoutes?.roomFeed?.(makeWs(), [validId], "subscribe", {
        since: { epoch: "restarted", seq: 1 },
      });
      expect(lost).toMatchObject({ replayed: false });

      const late = (await resolved.wsRoutes.roomFeed(makeWs(), [validId], "subscribe")) as WebsocketSubscribeAck;
      const peeked: string[] = [];
      const peek = Object.assign(makeWs(), { send: (frame: string) => void peeked.push(frame) });
      const earlier = await resolved.wsRoutes.roomFeed(peek, [validId], "subscribe", {
        since: { epoch: late.cursor?.epoch ?? "", seq: 0 },
      });
      expect(peeked).toEqual([]);
      expect(earlier).toMatchObject({ replayed: false });
    } finally {
      SignalResolver.setLocalPublish(() => undefined, websocket.instance);
    }
  });

  test("what is published to a room nobody can hear is not read, and what somebody may still ask for is", async () => {
    const { registry, websocket } = withFakeWebsocket();
    const live = getDefaultLiveRegistry();
    const published: string[] = [];
    const sentAcross = () =>
      websocket.instance.calls.filter((call: { method: string }) => call.method === "publish").length;
    const resolving = spyOn(ReturnResolver, "resolveReturn");
    const Signal = SignalResolver.resolveServerSignal(ServerResolverTestServerSignal, { registry, live });
    const signal = new Signal() as unknown as { roomFeed: (roomId: string, data: unknown) => Promise<void> };
    const item = { id: validId, title: "Alpha", category: "news", createdAt: new Date(0), updatedAt: new Date(0) };
    const readsOf = async (replay: RoomReplay | null, data: unknown = item) => {
      SignalResolver.setLocalPublish((roomId) => void published.push(roomId), websocket.instance, undefined, replay);
      resolving.mockClear();
      await signal.roomFeed(validId, data);
      return resolving.mock.calls.length;
    };
    try {
      const replay = new RoomReplay({ vouches: true });
      expect(await readsOf(replay)).toBe(0);
      expect([published.length, sentAcross()]).toEqual([0, 0]);
      await expect(readsOf(replay, null)).rejects.toThrow("published null, but its return is not nullable");

      replay.watch(`roomFeed-${validId}`);
      expect(await readsOf(replay)).toBeGreaterThan(0);
      expect(await readsOf(new RoomReplay({ vouches: false }))).toBeGreaterThan(0);
      expect(await readsOf(null)).toBeGreaterThan(0);
      expect([published.length, sentAcross()]).toEqual([3, 3]);
    } finally {
      resolving.mockRestore();
      SignalResolver.setLocalPublish(() => undefined, websocket.instance);
    }
  });

  test("a live room left empty resyncs its resubscribe, since nothing was routed to it meanwhile", async () => {
    const { registry, live, route } = resolveLiveCategoryRoute();
    const replay = new RoomReplay({ vouches: true });
    SignalResolver.setLocalPublish(() => undefined, makeFakeWebsocket().instance, live, replay);
    try {
      const first = makeWs();
      const firstAck = (await route(first, ["news"], "subscribe")) as WebsocketSubscribeAck;
      replay.frameOf({ type: "pub", roomId: firstAck.roomId, data: { op: "enter", id: validId } }, true);
      const since = { epoch: firstAck.cursor?.epoch ?? "", seq: 1 };

      const kept = makeWs();
      await route(kept, ["news"], "subscribe");
      await SignalResolver.handleWsClose(first, registry, live);
      const back = makeWs();
      expect(await route(back, ["news"], "subscribe", { since })).toMatchObject({ replayed: true });

      await SignalResolver.handleWsClose(kept, registry, live);
      await SignalResolver.handleWsClose(back, registry, live);
      expect(live.syncHub.roomCountOf("serverResolverTestItem")).toBe(0);
      expect(await route(makeWs(), ["news"], "subscribe", { since })).toMatchObject({ replayed: false });
    } finally {
      SignalResolver.setLocalPublish(() => undefined, makeFakeWebsocket().instance);
    }
  });

  test("once the cross-server link returns, a live room held here is invalidated and any other room told to resync", async () => {
    const { registry, live, route } = resolveLiveCategoryRoute();
    let recover: ((rooms: string[]) => void) | undefined;
    const websocket = Object.assign(makeFakeWebsocket().instance, {
      onRecovered: (handler: (rooms: string[]) => void) => {
        recover = handler;
      },
    });
    const published: { roomId: string; data: unknown }[] = [];
    const resyncs: string[] = [];
    const publish = (roomId: string, data: unknown) => void published.push({ roomId, data });
    SignalResolver.setLocalPublish(publish, websocket, live, null, (roomId) => resyncs.push(roomId));
    const ws = makeWs();
    try {
      const ack = (await route(ws, ["news"], "subscribe")) as WebsocketSubscribeAck;
      recover?.([ack.roomId, "roomStream-ch1"]);
      expect(published).toEqual([{ roomId: ack.roomId, data: { op: "invalidate", id: "" } }]);
      expect(resyncs).toEqual(["roomStream-ch1"]);
    } finally {
      await SignalResolver.handleWsClose(ws, registry, live);
      SignalResolver.setLocalPublish(() => undefined, makeFakeWebsocket().instance);
    }
  });

  test("a binary room acks no cursor, so its resubscribe resyncs: its frames go out unnumbered", async () => {
    const { registry, websocket } = withFakeWebsocket();
    const replay = new RoomReplay({ vouches: true });
    SignalResolver.setLocalPublish(() => undefined, websocket.instance, undefined, replay);
    try {
      const resolved = resolveWith(ServerResolverTestEndpoint, makeTestEndpoint(), { registry });
      const ack = await resolved.wsRoutes.roomStream(makeWs(), ["ch1"], "subscribe");
      expect(ack).toEqual({ type: "sub", roomId: "roomStream-ch1", requestRoomId: "roomStream-ch1", subscribe: true });
      expect(replay.cursor("roomStream-ch1")).toBeNull();
      const back = await resolved.wsRoutes.roomStream(makeWs(), ["ch1"], "subscribe", {
        since: { epoch: "old", seq: 0 },
      });
      expect(back).toMatchObject({ replayed: false });
    } finally {
      SignalResolver.setLocalPublish(() => undefined, websocket.instance);
    }
  });

  test("runs ws cleanup on unsubscribe and close, from a message handler as well as a room", async () => {
    const cleaned: string[] = [];
    class LifecycleEndpoint extends endpoint(serverResolverTestServiceModel, (builder) => ({
      lifecycleRoom: builder
        .pubsub(ServerResolverTestLight, { guards: [Public] })
        .room("roomId", ID)
        .with(Ws)
        .exec((roomId, ws) => {
          ws.on("unsubscribe", () => {
            cleaned.push(`unsubscribe:${roomId as string}`);
          });
          ws.on("disconnect", () => {
            cleaned.push(`disconnect:${roomId as string}`);
          });
        }),
      lifecycleMessage: builder
        .message(String, { guards: [Public] })
        .msg("text", String)
        .with(Ws)
        .exec((text, ws) => {
          ws.on("disconnect", () => {
            cleaned.push(`disconnect:${text as string}`);
          });
          return `ok:${text as string}`;
        }),
    })) {}
    const { registry } = withFakeWebsocket();
    const resolved = resolveWith(LifecycleEndpoint, new LifecycleEndpoint(), { registry });

    const unsubscribed = makeWs();
    await resolved.wsRoutes?.lifecycleRoom?.(unsubscribed, [validId], "subscribe");
    expect(await resolved.wsRoutes?.lifecycleMessage?.(unsubscribed, ["chat"], "message")).toEqual({
      type: "msg",
      key: "lifecycleMessage",
      data: "ok:chat",
    });
    await resolved.wsRoutes?.lifecycleRoom?.(unsubscribed, [validId], "unsubscribe");
    expect(cleaned).toEqual([`unsubscribe:${validId}`]);

    await SignalResolver.handleWsClose(unsubscribed, registry);
    expect(cleaned).toEqual([`unsubscribe:${validId}`, "disconnect:chat"]);

    cleaned.length = 0;
    const closed = makeWs();
    await resolved.wsRoutes?.lifecycleRoom?.(closed, [validId], "subscribe");
    await resolved.wsRoutes?.lifecycleMessage?.(closed, ["chat"], "message");
    await SignalResolver.handleWsClose(closed, registry);
    expect(cleaned).toEqual([`unsubscribe:${validId}`, `disconnect:${validId}`, "disconnect:chat"]);

    cleaned.length = 0;
    const reclosed = makeWs();
    await SignalResolver.handleWsClose(reclosed, registry);
    expect(cleaned).toEqual([]);
  });

  test("runs the cleanup of a subscribe or a message whose socket closed while its handler ran", async () => {
    const cleaned: string[] = [];
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    class LateEndpoint extends endpoint(serverResolverTestServiceModel, (builder) => ({
      lateRoom: builder
        .pubsub(ServerResolverTestLight, { guards: [Public] })
        .room("roomId", ID)
        .with(Ws)
        .exec(async (roomId, ws) => {
          ws.on("disconnect", () => {
            cleaned.push(`room:${roomId as string}`);
          });
          await held;
        }),
      lateMessage: builder
        .message(String, { guards: [Public] })
        .msg("text", String)
        .with(Ws)
        .exec(async (text, ws) => {
          ws.on("disconnect", () => {
            cleaned.push(`message:${text as string}`);
          });
          await held;
          return `ok:${text as string}`;
        }),
    })) {}
    const { registry, websocket } = withFakeWebsocket();
    const resolved = resolveWith(LateEndpoint, new LateEndpoint(), { registry });

    const ws = makeWs();
    const subscribing = resolved.wsRoutes?.lateRoom?.(ws, [validId], "subscribe");
    const messaging = resolved.wsRoutes?.lateMessage?.(ws, ["chat"], "message");
    await SignalResolver.handleWsClose(ws, registry);
    expect(cleaned).toEqual([]);
    release();
    await Promise.all([subscribing, messaging]);
    expect(cleaned.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))).toEqual(["message:chat", `room:${validId}`]);
    expect(ws.subscribed).toEqual([]);
    expect(websocket.instance.calls).not.toContainEqual(expect.objectContaining({ method: "joinRoom" }));
  });

  test("runs the unsubscribe cleanup of a subscribe its client unsubscribed while its handler ran", async () => {
    const cleaned: string[] = [];
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    class UnsubscribedEndpoint extends endpoint(serverResolverTestServiceModel, (builder) => ({
      leftRoom: builder
        .pubsub(ServerResolverTestLight, { guards: [Public] })
        .room("roomId", ID)
        .with(Ws)
        .exec(async (roomId, ws) => {
          ws.on("unsubscribe", () => {
            cleaned.push(`unsubscribe:${roomId as string}`);
          });
          ws.on("disconnect", () => {
            cleaned.push(`disconnect:${roomId as string}`);
          });
          await held;
        }),
    })) {}
    const { registry, websocket } = withFakeWebsocket();
    const resolved = resolveWith(UnsubscribedEndpoint, new UnsubscribedEndpoint(), { registry });

    const ws = makeWs();
    const subscribing = resolved.wsRoutes?.leftRoom?.(ws, [validId], "subscribe");
    await Bun.sleep(1);
    await resolved.wsRoutes?.leftRoom?.(ws, [validId], "unsubscribe");
    expect(cleaned).toEqual([]);
    release();
    expect(await subscribing).toMatchObject({ type: "sub", subscribe: false });
    expect(cleaned).toEqual([`unsubscribe:${validId}`]);
    expect(ws.subscribed).toEqual([]);
    expect(websocket.instance.calls).not.toContainEqual(expect.objectContaining({ method: "joinRoom" }));
    await SignalResolver.handleWsClose(ws, registry);
    expect(cleaned).toEqual([`unsubscribe:${validId}`]);

    const eager = makeWs();
    const eagerSubscribing = resolved.wsRoutes?.leftRoom?.(eager, [validId], "subscribe");
    await resolved.wsRoutes?.leftRoom?.(eager, [validId], "unsubscribe");
    await eagerSubscribing;
    await SignalResolver.handleWsClose(eager, registry);
    expect(cleaned).toEqual([`unsubscribe:${validId}`, `unsubscribe:${validId}`]);
  });

  test("runs the cleanup of every subscribe to a room taken twice, and of one that could not be joined", async () => {
    const cleaned: number[] = [];
    let taken = 0;
    class TakenEndpoint extends endpoint(serverResolverTestServiceModel, (builder) => ({
      takenRoom: builder
        .pubsub(ServerResolverTestLight, { guards: [Public] })
        .room("roomId", ID)
        .with(Ws)
        .exec((_roomId, ws) => {
          const turn = ++taken;
          const leave = () => void cleaned.push(turn);
          ws.on("unsubscribe", leave);
          ws.on("disconnect", leave);
        }),
    })) {}
    const { registry, websocket } = withFakeWebsocket();
    const { takenRoom } = resolveWith(TakenEndpoint, new TakenEndpoint(), { registry }).wsRoutes ?? {};

    const ws = makeWs();
    await takenRoom?.(ws, [validId], "subscribe");
    await takenRoom?.(ws, [validId], "subscribe");
    expect(cleaned).toEqual([]);
    await takenRoom?.(ws, [validId], "unsubscribe");
    expect(cleaned.toSorted()).toEqual([1, 2]);

    await takenRoom?.(ws, [validId], "subscribe");
    await takenRoom?.(ws, [validId], "subscribe");
    await SignalResolver.handleWsClose(ws, registry);
    expect(cleaned.toSorted()).toEqual([1, 2, 3, 4]);

    websocket.instance.joinRoom = () => Promise.reject(new Error("the broker is away"));
    await expect(Promise.resolve(takenRoom?.(makeWs(), [validId], "subscribe"))).rejects.toThrow("the broker is away");
    expect(cleaned.toSorted()).toEqual([1, 2, 3, 4, 5]);
  });

  test("runs an unsubscribe cleanup once when its socket closes while the cleanup runs", async () => {
    const cleaned: string[] = [];
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    class SlowCleanupEndpoint extends endpoint(serverResolverTestServiceModel, (builder) => ({
      slowCleanupRoom: builder
        .pubsub(ServerResolverTestLight, { guards: [Public] })
        .room("roomId", ID)
        .with(Ws)
        .exec((roomId, ws) => {
          ws.on("unsubscribe", async () => {
            cleaned.push(`unsubscribe:${roomId as string}`);
            await held;
          });
          ws.on("disconnect", () => {
            cleaned.push(`disconnect:${roomId as string}`);
          });
        }),
    })) {}
    const { registry } = withFakeWebsocket();
    const resolved = resolveWith(SlowCleanupEndpoint, new SlowCleanupEndpoint(), { registry });

    const ws = makeWs();
    await resolved.wsRoutes.slowCleanupRoom(ws, [validId], "subscribe");
    const unsubscribing = resolved.wsRoutes.slowCleanupRoom(ws, [validId], "unsubscribe");
    while (!cleaned.length) await Bun.sleep(1);
    const closing = SignalResolver.handleWsClose(ws, registry);
    release();
    await Promise.all([unsubscribing, closing]);
    expect(cleaned).toEqual([`unsubscribe:${validId}`]);
  });

  test("keeps a room its socket joined again while the cleanup of its unsubscribe ran", async () => {
    const cleaned: string[] = [];
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    class RejoinEndpoint extends endpoint(serverResolverTestServiceModel, (builder) => ({
      rejoinRoom: builder
        .pubsub(ServerResolverTestLight, { guards: [Public] })
        .room("roomId", ID)
        .with(Ws)
        .exec((roomId, ws) => {
          ws.on("unsubscribe", async () => {
            cleaned.push(`unsubscribe:${roomId as string}`);
            await held;
          });
        }),
    })) {}
    const { registry, websocket } = withFakeWebsocket();
    const resolved = resolveWith(RejoinEndpoint, new RejoinEndpoint(), { registry });

    const ws = makeWs();
    await resolved.wsRoutes.rejoinRoom(ws, [validId], "subscribe");
    const unsubscribing = resolved.wsRoutes.rejoinRoom(ws, [validId], "unsubscribe");
    while (!cleaned.length) await Bun.sleep(1);
    await resolved.wsRoutes.rejoinRoom(ws, [validId], "subscribe");
    release();
    await unsubscribing;
    expect(websocket.instance.calls.map((call: { method: string }) => call.method)).toEqual([
      "joinRoom",
      "leaveRoom",
      "joinRoom",
    ]);
    await SignalResolver.handleWsClose(ws, registry);
    expect(cleaned).toEqual([`unsubscribe:${validId}`, `unsubscribe:${validId}`]);
  });

  test("acks a subscribe once the adaptor has joined, and answers one left meanwhile as unsubscribed", async () => {
    class HeldJoinEndpoint extends endpoint(serverResolverTestServiceModel, (builder) => ({
      heldRoom: builder
        .pubsub(ServerResolverTestLight, { guards: [Public] })
        .room("roomId", ID)
        .exec(() => undefined),
    })) {}
    const { registry, websocket } = withFakeWebsocket();
    const resolved = resolveWith(HeldJoinEndpoint, new HeldJoinEndpoint(), { registry });
    const joinAll = holdJoins(websocket.instance);
    const roomId = `heldRoom-${validId}`;

    const ws = makeWs();
    let acked: unknown = null;
    const subscribing = (async () => {
      acked = await resolved.wsRoutes.heldRoom(ws, [validId], "subscribe");
    })();
    await Bun.sleep(5);
    expect(ws.subscribed).toEqual([]);
    expect(acked).toBeNull();
    joinAll();
    await subscribing;
    expect(acked).toMatchObject({ type: "sub", roomId, subscribe: true });
    expect(ws.subscribed).toEqual([roomId]);

    const leaving = makeWs();
    const leftSubscribing = resolved.wsRoutes.heldRoom(leaving, [validId], "subscribe");
    await Bun.sleep(5);
    expect(await resolved.wsRoutes.heldRoom(leaving, [validId], "unsubscribe")).toMatchObject({ subscribe: false });
    joinAll();
    expect(await leftSubscribing).toEqual({ type: "sub", roomId, requestRoomId: roomId, subscribe: false });
    expect(leaving.subscribed).toEqual([]);

    const again = makeWs();
    const superseded = resolved.wsRoutes.heldRoom(again, [validId], "subscribe");
    await Bun.sleep(5);
    await resolved.wsRoutes.heldRoom(again, [validId], "unsubscribe");
    const resubscribing = resolved.wsRoutes.heldRoom(again, [validId], "subscribe");
    await Bun.sleep(5);
    joinAll();
    expect(await superseded).toMatchObject({ subscribe: false });
    expect(await resubscribing).toMatchObject({ roomId, subscribe: true });
    expect(again.subscribed).toEqual([roomId]);
  });

  test("names a room revoked while its join waits by the client's own label, and never subscribes its socket", async () => {
    resetResolverOrder();
    const { registry, websocket } = withFakeWebsocket();
    const resolved = resolveWith(ServerResolverTestEndpoint, makeTestEndpoint(), { registry });
    const joinAll = holdJoins(websocket.instance);
    const member = makeWs();
    member.data.account = { role: "member" };
    const subscribing = resolved.wsRoutes.guardedRoomFeed(member, [validId], "subscribe");
    await Bun.sleep(5);
    member.data.account = { role: "guest" };
    expect(await SignalResolver.revalidateWsRooms(member, registry)).toEqual([`guardedRoomFeed-${validId}`]);
    joinAll();
    expect(await subscribing).toMatchObject({ subscribe: false });
    expect(member.subscribed).toEqual([]);
  });

  test("names a live room revoked while its join waits by the label the client keys it by", async () => {
    class GuardedLiveSlice extends slice(
      serverResolverTestServiceModel,
      { guards: { root: Public, get: Public, cru: Public } },
      (init) => ({
        inCategory: init({ guards: [ServerResolverTestRoomGuard] })
          .search("category", String)
          .live()
          .exec(function (category) {
            return this.serverResolverTestItemService.queryInCategory(category ?? "all");
          }),
      }),
    ) {}
    const SliceEndpoint = SignalResolver.resolveSlice(GuardedLiveSlice);
    const sliceEndpoint = new SliceEndpoint() as InstanceType<typeof SliceEndpoint> & Record<string, unknown>;
    sliceEndpoint.serverResolverTestItemService = { queryInCategory: (category: string) => ({ category }) };
    const { registry, websocket } = withFakeWebsocket();
    const live = getDefaultLiveRegistry();
    const resolved = resolveWith(SliceEndpoint, sliceEndpoint as never, { registry, live });
    const joinAll = holdJoins(websocket.instance);
    const rooms = live.syncHub.roomCountOf("serverResolverTestItem");
    const member = makeWs();
    member.data.account = { role: "member" };
    const subscribing = resolved.wsRoutes.serverResolverTestItemLiveInCategory(member, ["news"], "subscribe");
    await Bun.sleep(5);
    expect(live.syncHub.roomCountOf("serverResolverTestItem")).toBe(rooms + 1);
    member.data.account = { role: "guest" };
    expect(await SignalResolver.revalidateWsRooms(member, registry, live)).toEqual([
      "serverResolverTestItemLiveInCategory-news",
    ]);
    joinAll();
    expect(await subscribing).toMatchObject({ subscribe: false });
    expect(member.subscribed).toEqual([]);
    expect(live.syncHub.roomCountOf("serverResolverTestItem")).toBe(rooms);
  });

  test("runs a cleanup registered for both endings once when the socket closes subscribed", async () => {
    const cleaned: string[] = [];
    class SharedCleanupEndpoint extends endpoint(serverResolverTestServiceModel, (builder) => ({
      sharedRoom: builder
        .pubsub(ServerResolverTestLight, { guards: [Public] })
        .room("roomId", ID)
        .with(Ws)
        .exec((roomId, ws) => {
          const leave = () => {
            cleaned.push(`left:${roomId as string}`);
          };
          ws.on("unsubscribe", leave);
          ws.on("disconnect", leave);
        }),
    })) {}
    const { registry } = withFakeWebsocket();
    const resolved = resolveWith(SharedCleanupEndpoint, new SharedCleanupEndpoint(), { registry });

    const ws = makeWs();
    await resolved.wsRoutes?.sharedRoom?.(ws, [validId], "subscribe");
    await SignalResolver.handleWsClose(ws, registry);

    expect(cleaned).toEqual([`left:${validId}`]);
  });

  test("keeps a throwing cleanup handler from skipping the socket teardown", async () => {
    class ThrowingLifecycleEndpoint extends endpoint(serverResolverTestServiceModel, (builder) => ({
      throwingRoom: builder
        .pubsub(ServerResolverTestLight, { guards: [Public] })
        .room("roomId", ID)
        .with(Ws)
        .exec((_roomId, ws) => {
          ws.on("disconnect", () => {
            throw new Error("cleanup exploded");
          });
        }),
    })) {}
    const { registry, websocket } = withFakeWebsocket();
    const resolved = resolveWith(ThrowingLifecycleEndpoint, new ThrowingLifecycleEndpoint(), { registry });

    const ws = makeWs();
    await resolved.wsRoutes?.throwingRoom?.(ws, [validId], "subscribe");
    await SignalResolver.handleWsClose(ws, registry);

    expect(websocket.instance.calls).toContainEqual({ method: "unregisterSocket", args: [ws] });
  });

  test("gives a live slice a room, routes a change into it, and lets it go when the socket does", async () => {
    class LiveTestSlice extends slice(
      serverResolverTestServiceModel,
      { guards: { root: Public, get: Public, cru: Public } },
      (init) => ({
        inCategory: init({ guards: [Public] })
          .search("category", String)
          .live()
          .exec(function (category) {
            return this.serverResolverTestItemService.queryInCategory(category ?? "all");
          }),
      }),
    ) {}

    const SliceEndpoint = SignalResolver.resolveSlice(LiveTestSlice);
    expect(Object.keys(SliceEndpoint[ENDPOINT_META])).toContain("serverResolverTestItemLiveInCategory");

    const sliceEndpoint = new SliceEndpoint() as InstanceType<typeof SliceEndpoint> & Record<string, unknown>;
    sliceEndpoint.serverResolverTestItemService = { queryInCategory: (category: string) => ({ category }) };

    const { registry, websocket } = withFakeWebsocket();
    const live = getDefaultLiveRegistry();
    live.sliceCls.set(LiveTestSlice.baseName, LiveTestSlice as never);
    const listeners: ((doc: unknown, type: string, previous?: unknown) => void)[] = [];
    live.service.set("serverResolverTestItem", {
      listenPost: (_type: string, listener: (doc: unknown, type: string, previous?: unknown) => void) =>
        listeners.push(listener),
      __databaseModel: { __store: makeTextStore() },
    } as never);

    const published: { roomId: string; data: unknown }[] = [];
    SignalResolver.setLocalPublish((roomId, data) => published.push({ roomId, data }), websocket.instance, live);
    const liveKeys = SignalResolver.registerLiveSync(LiveTestSlice, { registry, live });
    expect(liveKeys).toEqual(["serverResolverTestItemLiveInCategory"]);
    expect(listeners).toHaveLength(3);

    await listeners[0]({ id: validId, category: "news", createdAt: dayjs(1000), updatedAt: dayjs(1000) }, "create");
    expect(websocket.instance.calls.filter((call: { method: string }) => call.method === "publishChange")).toHaveLength(
      1,
    );
    expect(published).toEqual([]);
    websocket.instance.calls.length = 0;

    const resolved = resolveWith(SliceEndpoint, sliceEndpoint as never, { registry, live });

    const ws = makeWs();
    const ack = (await resolved.wsRoutes?.serverResolverTestItemLiveInCategory?.(
      ws,
      ["news"],
      "subscribe",
    )) as WebsocketSubscribeAck;
    expect(ack).toMatchObject({
      type: "sub",
      requestRoomId: "serverResolverTestItemLiveInCategory-news",
      subscribe: true,
    });
    expect(ack.roomId).toMatch(/^serverResolverTestItemLiveInCategory-news::[0-9a-f]{32}$/);
    const liveRoomId = ack.roomId;
    expect(live.syncHub.roomCountOf("serverResolverTestItem")).toBe(1);
    expect(websocket.instance.joinOptions).toEqual([{ live: "serverResolverTestItem" }]);

    const inRoom = { id: validId, category: "news", title: "Alpha", createdAt: dayjs(1000), updatedAt: dayjs(1000) };
    await listeners[0](inRoom, "create", undefined);
    expect(published).toHaveLength(1);
    expect(published[0].roomId).toBe(liveRoomId);
    expect(published[0].data).toMatchObject({ op: "enter", id: validId });
    expect(websocket.instance.calls.map((call: { method: string }) => call.method)).toEqual([
      "joinRoom",
      "publishChange",
    ]);

    published.length = 0;
    const elsewhere = { ...inRoom, id: "5f5f5f5f5f5f5f5f5f5f5f5f", title: "Beta" };
    websocket.receiveChange({ refName: "serverResolverTestItem", next: JSON.stringify(elsewhere) });
    await Bun.sleep(0);
    expect(published).toEqual([
      {
        roomId: liveRoomId,
        data: expect.objectContaining({ op: "enter", id: elsewhere.id }),
      },
    ]);

    published.length = 0;
    const left = { ...inRoom, category: "sports", title: "Gamma" };
    await listeners[1](left, "update", inRoom);
    expect(published.map(({ data }) => data)).toEqual([{ op: "leave", id: validId, light: null }]);

    published.length = 0;
    await listeners[1]({ ...left, title: "B" }, "update", left);
    expect(published).toEqual([]);

    const crowd = Array.from({ length: 99 }, () => makeWs());
    for (const viewer of crowd)
      await resolved.wsRoutes?.serverResolverTestItemLiveInCategory?.(viewer, ["news"], "subscribe");
    await listeners[0]({ ...inRoom, id: "6f6f6f6f6f6f6f6f6f6f6f6f" }, "create", undefined);
    expect(published[0].data).toMatchObject({ op: "enter", viewers: 100 });
    published.length = 0;
    await SignalResolver.handleWsClose(crowd[0], registry, live);
    await listeners[0]({ ...inRoom, id: "7f7f7f7f7f7f7f7f7f7f7f7f" }, "create", undefined);
    expect(published[0].data).not.toHaveProperty("viewers");
    for (const viewer of crowd.slice(1)) await SignalResolver.handleWsClose(viewer, registry, live);

    await SignalResolver.handleWsClose(ws, registry, live);
    expect(live.syncHub.roomCountOf("serverResolverTestItem")).toBe(0);
  });

  test("reports the models it holds live rooms for when a model gains its first room or loses its last", async () => {
    class LiveModelsSlice extends slice(
      serverResolverTestServiceModel,
      { guards: { root: Public, get: Public, cru: Public } },
      (init) => ({
        inCategory: init({ guards: [Public] })
          .search("category", String)
          .live()
          .exec(function (category) {
            return this.serverResolverTestItemService.queryInCategory(category ?? "all");
          }),
      }),
    ) {}
    const SliceEndpoint = SignalResolver.resolveSlice(LiveModelsSlice);
    const sliceEndpoint = new SliceEndpoint() as InstanceType<typeof SliceEndpoint> & Record<string, unknown>;
    sliceEndpoint.serverResolverTestItemService = { queryInCategory: (category: string) => ({ category }) };
    const { registry, websocket } = withFakeWebsocket();
    const reported: string[][] = [];
    Object.assign(websocket.instance, { reportLiveModels: (models: string[]) => void reported.push(models) });
    const live = getDefaultLiveRegistry();
    live.sliceCls.set(LiveModelsSlice.baseName, LiveModelsSlice as never);
    SignalResolver.setLocalPublish(() => undefined, websocket.instance, live);

    const resolved = resolveWith(SliceEndpoint, sliceEndpoint as never, { registry, live });
    const ws = makeWs();
    await resolved.wsRoutes?.serverResolverTestItemLiveInCategory?.(ws, ["news"], "subscribe");
    await SignalResolver.handleWsClose(ws, registry, live);
    expect(reported).toEqual([[], ["serverResolverTestItem"], []]);
  });

  test("takes a live slice with two optional arguments, which a URL could not", () => {
    class TwoSearchLiveSlice extends slice(
      serverResolverTestServiceModel,
      { guards: { root: Public, get: Public } },
      (init) => ({
        inCategory: init({ guards: [Public] })
          .search("category", String)
          .search("title", String)
          .live()
          .exec(function (category) {
            return this.serverResolverTestItemService.queryInCategory(category ?? "all");
          }),
      }),
    ) {}
    const SliceEndpoint = SignalResolver.resolveSlice(TwoSearchLiveSlice);
    const live = SliceEndpoint[ENDPOINT_META].serverResolverTestItemLiveInCategory;
    // Room args are a positional array with explicit nulls: without the nullable flag an absent one fails to parse.
    expect(live.args.map((arg) => [arg.type, arg.name, arg.option?.nullable])).toEqual([
      ["room", "category", true],
      ["room", "title", true],
    ]);
  });

  test("gates a live room with the slice's own guards, not the single-document read guard", async () => {
    class NeedsItemId {
      static name = "User";
      static scope = "resource" as const;
      canPass(context: SignalContext) {
        return !!context.getArg<string>("id");
      }
    }
    class GuardedLiveSlice extends slice(
      serverResolverTestServiceModel,
      { guards: { root: Public, get: NeedsItemId, cru: Public } },
      (init) => ({
        inCategory: init({ guards: [Public] })
          .search("category", String)
          .live()
          .exec(function (category) {
            return this.serverResolverTestItemService.queryInCategory(category ?? "all");
          }),
      }),
    ) {}

    const SliceEndpoint = SignalResolver.resolveSlice(GuardedLiveSlice);
    const liveInfo = SliceEndpoint[ENDPOINT_META].serverResolverTestItemLiveInCategory;
    expect(liveInfo.signalOption.guards).toEqual([Public]);
    expect(SliceEndpoint[ENDPOINT_META].serverResolverTestItem.signalOption.guards).toEqual([NeedsItemId]);

    const sliceEndpoint = new SliceEndpoint() as InstanceType<typeof SliceEndpoint> & Record<string, unknown>;
    sliceEndpoint.serverResolverTestItemService = { queryInCategory: (category: string) => ({ category }) };
    const { registry } = withFakeWebsocket();
    const live = getDefaultLiveRegistry();
    live.sliceCls.set(GuardedLiveSlice.baseName, GuardedLiveSlice as never);
    live.service.set("serverResolverTestItem", {
      listenPost: () => undefined,
      __databaseModel: { __store: makeTextStore() },
    } as never);
    SignalResolver.registerLiveSync(GuardedLiveSlice, { registry, live });
    const resolved = resolveWith(SliceEndpoint, sliceEndpoint as never, { registry, live });

    const ack = await resolved.wsRoutes?.serverResolverTestItemLiveInCategory?.(makeWs(), ["news"], "subscribe");
    expect(ack).toMatchObject({ type: "sub", subscribe: true });
    expect(live.syncHub.roomCountOf("serverResolverTestItem")).toBe(1);
  });

  test("keeps another socket's live room when a socket leaves a room it does not hold", async () => {
    const { live, route } = resolveLiveCategoryRoute();
    const [reader, other] = [makeWs(), makeWs()];
    await route(reader, ["news"], "subscribe");
    await route(other, ["news"], "subscribe");
    await route(other, ["sports"], "subscribe");
    await route(other, ["news"], "unsubscribe");
    await route(other, ["news"], "unsubscribe");
    expect(live.syncHub.roomIds().map((roomId) => roomId.split("::")[0])).toEqual([
      "serverResolverTestItemLiveInCategory-news",
      "serverResolverTestItemLiveInCategory-sports",
    ]);
  });

  test("keeps another socket's live room when a socket's auth recheck overlaps its unsubscribe or its close", async () => {
    let gate: Promise<void> | null = null;
    class MemberOnly {
      static name = "MemberOnly";
      static scope = "account" as const;
      async canPass(context: SignalContext) {
        if (gate) await gate;
        return context.get<{ role?: string }>("account")?.role === "member";
      }
    }
    class MemberLiveSlice extends slice(
      serverResolverTestServiceModel,
      { guards: { root: Public, get: Public, cru: Public } },
      (init) => ({
        inCategory: init({ guards: [MemberOnly] })
          .search("category", String)
          .live()
          .exec(function (category) {
            return this.serverResolverTestItemService.queryInCategory(category ?? "all");
          }),
      }),
    ) {}
    const { registry, live, route } = resolveLiveRoute(MemberLiveSlice);
    for (const [category, overlap] of [
      ["news", "unsubscribe"],
      ["sports", "close"],
    ] as const) {
      const [signedOut, other] = [makeWs(), makeWs()];
      for (const ws of [signedOut, other]) {
        ws.data.account = { role: "member" };
        await route(ws, [category], "subscribe");
      }
      signedOut.data.account = { role: "guest" };
      let open: () => void = () => undefined;
      gate = new Promise<void>((resolve) => {
        open = resolve;
      });
      const revalidating = SignalResolver.revalidateWsRooms(signedOut, registry, live);
      if (overlap === "unsubscribe") await route(signedOut, [category], "unsubscribe");
      else await SignalResolver.handleWsClose(signedOut, registry, live);
      open();
      gate = null;
      expect(await revalidating).toEqual([]);
      expect(live.syncHub.roomIds().map((roomId) => roomId.split("::")[0])).toContain(
        `serverResolverTestItemLiveInCategory-${category}`,
      );
    }
  });

  test("leaves a live room by the id it was joined with, though its internal arguments read differently now", async () => {
    const cleaned: string[] = [];
    class WsLiveSlice extends slice(
      serverResolverTestServiceModel,
      { guards: { root: Public, get: Public, cru: Public } },
      (init) => ({
        inCategory: init({ guards: [Public] })
          .search("category", String)
          .with(Ws)
          .live()
          .exec(function (category, ws) {
            ws.on("unsubscribe", () => {
              cleaned.push(`unsubscribe:${category}`);
            });
            return this.serverResolverTestItemService.queryInCategory(category ?? "all");
          }),
      }),
    ) {}
    class AccountLiveSlice extends slice(
      serverResolverTestServiceModel,
      { guards: { root: Public, get: Public, cru: Public } },
      (init) => ({
        inCategory: init({ guards: [Public] })
          .search("category", String)
          .with(CallerAccount)
          .live()
          .exec(function (category) {
            return this.serverResolverTestItemService.queryInCategory(category ?? "all");
          }),
      }),
    ) {}
    for (const LiveSlice of [WsLiveSlice, AccountLiveSlice]) {
      const { live, route, websocket } = resolveLiveRoute(LiveSlice);
      const ws = makeWs();
      ws.data.account = { role: "member", exp: 1 };
      const joined = (await route(ws, ["news"], "subscribe")) as WebsocketSubscribeAck;
      ws.data.account = { role: "member", exp: 2 };
      expect(await route(ws, ["news"], "unsubscribe")).toEqual({
        type: "sub",
        roomId: joined.roomId,
        requestRoomId: joined.requestRoomId,
        subscribe: false,
      });
      expect(ws.unsubscribed).toEqual([joined.roomId]);
      expect(websocket.instance.calls).toContainEqual({ method: "leaveRoom", args: [ws, joined.roomId] });
      expect(live.syncHub.roomIds()).toEqual([]);
    }
    expect(cleaned).toEqual(["unsubscribe:news"]);
  });

  test("joins no room for a subscribe still running when its socket closes", async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { registry, live, route, websocket } = resolveLiveCategoryRoute({
      queryInCategory: async (category) => {
        await held;
        return { category };
      },
    });
    const ws = makeWs();
    const subscribing = route(ws, ["news"], "subscribe");
    await SignalResolver.handleWsClose(ws, registry, live);
    release();
    expect(await subscribing).toMatchObject({ type: "sub", subscribe: false });
    expect(live.syncHub.roomIds()).toEqual([]);
    expect(ws.subscribed).toEqual([]);
    expect(websocket.instance.calls).not.toContainEqual(expect.objectContaining({ method: "joinRoom" }));
  });

  test("joins no live room for a subscribe its client unsubscribed while it ran, and joins one sent again", async () => {
    let gate: Promise<void> | null = null;
    const hold = () => {
      let open: () => void = () => undefined;
      gate = new Promise<void>((resolve) => {
        open = resolve;
      });
      return open;
    };
    const { live, route, websocket } = resolveLiveCategoryRoute({
      queryInCategory: async (category) => {
        const waiting = gate;
        gate = null;
        if (waiting) await waiting;
        return { category };
      },
    });
    const ws = makeWs();
    const open = hold();
    const subscribing = route(ws, ["news"], "subscribe");
    while (gate) await Bun.sleep(1);
    expect(await route(ws, ["news"], "unsubscribe")).toMatchObject({ type: "sub", subscribe: false });
    open();
    expect(await subscribing).toMatchObject({ type: "sub", subscribe: false });
    expect(live.syncHub.roomIds()).toEqual([]);
    expect(ws.subscribed).toEqual([]);
    expect(websocket.instance.calls).not.toContainEqual(expect.objectContaining({ method: "joinRoom" }));

    const resubscribing = makeWs();
    const openFirst = hold();
    const first = route(resubscribing, ["news"], "subscribe");
    while (gate) await Bun.sleep(1);
    await route(resubscribing, ["news"], "unsubscribe");
    const again = (await route(resubscribing, ["news"], "subscribe")) as { roomId: string; subscribe: boolean };
    openFirst();
    expect(await first).toMatchObject({ type: "sub", subscribe: false });
    expect(again.subscribe).toBe(true);
    expect(live.syncHub.roomIds()).toEqual([again.roomId]);
    expect(resubscribing.subscribed).toEqual([again.roomId]);
  });

  test("lets a live room go when a socket that subscribed to it twice closes", async () => {
    const { registry, live, route } = resolveLiveCategoryRoute();
    const ws = makeWs();
    await route(ws, ["news"], "subscribe");
    await route(ws, ["news"], "subscribe");
    await SignalResolver.handleWsClose(ws, registry, live);
    expect(live.syncHub.roomIds()).toEqual([]);
  });

  test("refuses a live room past a socket's cap with 429 liveRoomLimit, and the rooms it holds keep routing", async () => {
    LiveRoomLimit.configure({ roomsPerSocket: 2 });
    try {
      const { live, route } = resolveLiveCategoryRoute();
      const ws = makeWs();
      await route(ws, ["news"], "subscribe");
      await route(ws, ["sports"], "subscribe");
      await route(ws, ["news"], "subscribe");
      await expect(route(ws, ["music"], "subscribe")).rejects.toMatchObject({
        message: "base.error.liveRoomLimit",
        code: "liveRoomLimit",
        statusCode: 429,
        data: { limit: 2, per: "socket" },
      });
      expect(ws.subscribed.map((roomId) => roomId.split("::")[0])).toEqual([
        "serverResolverTestItemLiveInCategory-news",
        "serverResolverTestItemLiveInCategory-sports",
        "serverResolverTestItemLiveInCategory-news",
      ]);
      const doc = (category: string) => ({ id: validId, category, createdAt: dayjs(1000), updatedAt: dayjs(1000) });
      expect(live.syncHub.route("serverResolverTestItem", doc("sports"))).toHaveLength(1);
      expect(live.syncHub.route("serverResolverTestItem", doc("music"))).toEqual([]);
      const other = makeWs();
      await route(other, ["music"], "subscribe");
      expect(live.syncHub.roomCountOf("serverResolverTestItem")).toBe(3);
    } finally {
      LiveRoomLimit.reset();
    }
  });

  test("frees a place under a socket's live room cap when it unsubscribes, and all of them when it closes", async () => {
    LiveRoomLimit.configure({ roomsPerSocket: 1 });
    try {
      const { registry, live, route } = resolveLiveCategoryRoute();
      const ws = makeWs();
      await route(ws, ["news"], "subscribe");
      await expect(route(ws, ["sports"], "subscribe")).rejects.toBeInstanceOf(LiveRoomLimitError);
      await route(ws, ["news"], "unsubscribe");
      expect(await route(ws, ["sports"], "subscribe")).toMatchObject({ type: "sub", subscribe: true });
      await SignalResolver.handleWsClose(ws, registry, live);
      expect(live.syncHub.roomIds()).toEqual([]);
      const reopened = makeWs();
      expect(await route(reopened, ["music"], "subscribe")).toMatchObject({ type: "sub", subscribe: true });
    } finally {
      LiveRoomLimit.reset();
    }
  });

  test("counts every room a socket holds against its cap, live or not", async () => {
    LiveRoomLimit.configure({ roomsPerSocket: 2 });
    try {
      const { registry, route } = resolveLiveCategoryRoute();
      resetResolverOrder();
      const feed = resolveWith(ServerResolverTestEndpoint, makeTestEndpoint(), { registry }).wsRoutes.roomFeed;
      const [first, second, third] = ["507f1f77bcf86cd799439012", "507f1f77bcf86cd799439013", validId];
      const ws = makeWs();
      await feed(ws, [first], "subscribe");
      await feed(ws, [second], "subscribe");
      await feed(ws, [first], "subscribe");
      await expect(feed(ws, [third], "subscribe")).rejects.toMatchObject({
        code: "liveRoomLimit",
        statusCode: 429,
        data: { limit: 2, per: "socket" },
      });
      await expect(route(ws, ["news"], "subscribe")).rejects.toBeInstanceOf(LiveRoomLimitError);
      await feed(ws, [second], "unsubscribe");
      expect(await route(ws, ["news"], "subscribe")).toMatchObject({ type: "sub", subscribe: true });
    } finally {
      LiveRoomLimit.reset();
    }
  });

  test("takes back the rooms a caller had on a server that ended, up to twice what it may newly open", async () => {
    LiveRoomLimit.configure({ roomsPerCaller: 2 });
    try {
      const { route } = resolveLiveCategoryRoute();
      const socket = () => Object.assign(makeWs(), { remoteAddress: "192.0.2.77", data: {} });
      const refused = { code: "liveRoomLimit", statusCode: 429, data: { limit: 2, per: "caller" } };
      await route(socket(), ["news"], "subscribe");
      await route(socket(), ["sports"], "subscribe");
      await expect(route(socket(), ["music"], "subscribe")).rejects.toMatchObject(refused);
      for (const category of ["music", "film"])
        expect(await route(socket(), [category], "subscribe", { rejoin: true })).toMatchObject({ subscribe: true });
      await expect(route(socket(), ["food"], "subscribe", { rejoin: true })).rejects.toMatchObject(refused);
    } finally {
      LiveRoomLimit.reset();
    }
  });

  test("counts a caller's rooms across its sockets, by account else address, and frees them as its sockets leave", async () => {
    LiveRoomLimit.configure({ roomsPerCaller: 2 });
    try {
      const { registry, live, route } = resolveLiveCategoryRoute();
      const socketOf = (account: object | undefined, address: string) =>
        Object.assign(makeWs(), { remoteAddress: address, data: { account } });
      const tab = socketOf({ sid: "caller-rooms" }, "198.51.100.20");
      const otherTab = socketOf({ sid: "caller-rooms" }, "203.0.113.20");
      await route(tab, ["news"], "subscribe");
      await route(otherTab, ["sports"], "subscribe");
      await route(tab, ["news"], "subscribe");
      await expect(route(otherTab, ["music"], "subscribe")).rejects.toMatchObject({
        code: "liveRoomLimit",
        statusCode: 429,
        data: { limit: 2, per: "caller" },
      });
      expect(await route(socketOf({ sid: "someone-else" }, "198.51.100.20"), ["music"], "subscribe")).toMatchObject({
        subscribe: true,
      });
      const visitor = socketOf(undefined, "192.0.2.20");
      await route(visitor, ["news"], "subscribe");
      await route(socketOf(undefined, "192.0.2.20"), ["sports"], "subscribe");
      await expect(route(visitor, ["music"], "subscribe")).rejects.toBeInstanceOf(LiveRoomLimitError);
      await route(socketOf(undefined, "2001:db8:5:6::1"), ["news"], "subscribe");
      await route(socketOf(undefined, "2001:db8:5:6::2"), ["sports"], "subscribe");
      await expect(route(socketOf(undefined, "2001:db8:5:6::3"), ["music"], "subscribe")).rejects.toMatchObject({
        data: { per: "caller" },
      });
      await route(socketOf(undefined, "2001:db8:5:7::1"), ["music"], "subscribe");

      await route(tab, ["news"], "unsubscribe");
      expect(await route(otherTab, ["music"], "subscribe")).toMatchObject({ subscribe: true });
      await expect(route(tab, ["news"], "subscribe")).rejects.toBeInstanceOf(LiveRoomLimitError);
      await SignalResolver.handleWsClose(otherTab, registry, live);
      expect(await route(tab, ["news"], "subscribe")).toMatchObject({ subscribe: true });
    } finally {
      LiveRoomLimit.reset();
    }
  });

  test("lets a room go when joining it fails, so it holds no place under the caps and no live room", async () => {
    LiveRoomLimit.configure({ roomsPerSocket: 1, roomsPerCaller: 1 });
    try {
      const { live, route, websocket } = resolveLiveCategoryRoute();
      const { joinRoom } = websocket.instance;
      websocket.instance.joinRoom = async () => {
        throw new Error("pubsub unreachable");
      };
      const ws = Object.assign(makeWs(), { remoteAddress: "198.51.100.30", data: { account: { sid: "join-fails" } } });
      await expect(route(ws, ["news"], "subscribe")).rejects.toThrow("pubsub unreachable");
      expect(live.syncHub.roomIds()).toEqual([]);
      expect(websocket.instance.calls.filter(({ method }: { method: string }) => method === "leaveRoom")).toHaveLength(
        1,
      );
      websocket.instance.joinRoom = joinRoom;
      expect(await route(ws, ["sports"], "subscribe")).toMatchObject({ type: "sub", subscribe: true });
      expect(live.syncHub.roomCountOf("serverResolverTestItem")).toBe(1);
    } finally {
      LiveRoomLimit.reset();
    }
  });

  test("reads the live room limits from the env over what option.ts set, and lifts one set off", () => {
    try {
      const limits = () => [LiveRoomLimit.roomsPerSocket, LiveRoomLimit.roomsPerCaller, LiveRoomLimit.roomsPerModel];
      LiveRoomLimit.configure({ roomsPerSocket: 10, roomsPerCaller: 30, roomsPerModel: 20 });
      LiveRoomLimit.applyEnv({ AKAN_LIVE_ROOMS_PER_SOCKET: "512", AKAN_LIVE_ROOMS_PER_CALLER: "4000" });
      expect(limits()).toEqual([512, 4_000, 20]);
      LiveRoomLimit.applyEnv({
        AKAN_LIVE_ROOMS_PER_SOCKET: "off",
        AKAN_LIVE_ROOMS_PER_CALLER: "off",
        AKAN_LIVE_ROOMS_PER_MODEL: "0",
      });
      expect(limits()).toEqual([null, null, null]);
      LiveRoomLimit.reset();
      expect(limits()).toEqual([256, 2_000, 50_000]);
    } finally {
      LiveRoomLimit.reset();
    }
  });

  test("pauses a live room while a declared argument carries a value", async () => {
    class PausedLiveSlice extends slice(
      serverResolverTestServiceModel,
      { guards: { root: Public, get: Public, cru: Public } },
      (init) => ({
        inCategory: init({ guards: [Public] })
          .param("category", String)
          .search("text", String)
          .live({ pauseOn: ["text"] })
          .exec(function (category) {
            return this.serverResolverTestItemService.queryInCategory(category);
          }),
      }),
    ) {}

    const SliceEndpoint = SignalResolver.resolveSlice(PausedLiveSlice);
    expect(SliceEndpoint[ENDPOINT_META].serverResolverTestItemLiveInCategory.signalOption.live).toMatchObject({
      pauseOn: ["text"],
    });

    const sliceEndpoint = new SliceEndpoint() as InstanceType<typeof SliceEndpoint> & Record<string, unknown>;
    sliceEndpoint.serverResolverTestItemService = { queryInCategory: (category: string) => ({ category }) };
    const { registry } = withFakeWebsocket();
    const live = getDefaultLiveRegistry();
    live.sliceCls.set(PausedLiveSlice.baseName, PausedLiveSlice as never);
    live.service.set("serverResolverTestItem", {
      listenPost: () => undefined,
      __databaseModel: { __store: makeTextStore() },
    } as never);
    SignalResolver.registerLiveSync(PausedLiveSlice, { registry, live });
    const resolved = resolveWith(SliceEndpoint, sliceEndpoint as never, { registry, live });
    const subscribeTo = async (args: unknown[]) =>
      await resolved.wsRoutes?.serverResolverTestItemLiveInCategory?.(makeWs(), args, "subscribe");

    expect(await subscribeTo(["news", null])).toMatchObject({ type: "sub", subscribe: true });
    expect(live.syncHub.roomCountOf("serverResolverTestItem")).toBe(1);

    await expect(subscribeTo(["news", "lovelace"])).rejects.toThrow(/paused while "text" carries a value/);
    expect(live.syncHub.roomCountOf("serverResolverTestItem")).toBe(1);
  });

  test("refuses a subscribe by its account guards before it reads an argument", async () => {
    const { registry } = withFakeWebsocket();
    const resolved = resolveWith(ServerResolverTestEndpoint, makeTestEndpoint(), { registry });
    await expect(resolved.wsRoutes.guardedRoomFeed(makeWs(), ["not-an-id"], "subscribe")).rejects.toThrow(
      "Access denied by guard: ServerResolverTestRoomGuard",
    );

    const queried: string[] = [];
    class PausedMemberSlice extends slice(
      serverResolverTestServiceModel,
      { guards: { root: Public, get: Public, cru: Public } },
      (init) => ({
        inCategory: init({ guards: [ServerResolverTestRoomGuard] })
          .search("category", String)
          .live({ pauseOn: ["category"] })
          .exec(function (category) {
            return this.serverResolverTestItemService.queryInCategory(category ?? "all");
          }),
      }),
    ) {}
    const { route } = resolveLiveRoute(PausedMemberSlice, (category) => {
      queried.push(category);
      return { category };
    });
    await expect(route(makeWs(), ["news"], "subscribe")).rejects.toThrow(
      "Access denied by guard: ServerResolverTestRoomGuard",
    );
    const member = makeWs();
    member.data.account = { role: "member" };
    await expect(route(member, ["news"], "subscribe")).rejects.toThrow(/paused while "category" carries a value/);
    await expect(route(member, ["news"], "subscribe")).rejects.toMatchObject({ code: "livePaused", statusCode: 409 });
    expect(queried).toEqual([]);
  });

  test("joins a live room with the payload its slice declares", async () => {
    class IdLiveSlice extends slice(
      serverResolverTestServiceModel,
      { guards: { root: Public, get: Public, cru: Public } },
      (init) => ({
        inCategory: init({ guards: [Public] })
          .param("category", String)
          .live({ payload: "id" })
          .exec(function (category) {
            return this.serverResolverTestItemService.queryInCategory(category);
          }),
      }),
    ) {}
    const SliceEndpoint = SignalResolver.resolveSlice(IdLiveSlice);
    const sliceEndpoint = new SliceEndpoint() as InstanceType<typeof SliceEndpoint> & Record<string, unknown>;
    sliceEndpoint.serverResolverTestItemService = { queryInCategory: (category: string) => ({ category }) };
    const { registry } = withFakeWebsocket();
    const live = getDefaultLiveRegistry();
    live.sliceCls.set(IdLiveSlice.baseName, IdLiveSlice as never);
    live.service.set("serverResolverTestItem", {
      listenPost: () => undefined,
      __databaseModel: { __store: makeTextStore() },
    } as never);
    SignalResolver.registerLiveSync(IdLiveSlice, { registry, live });
    const join = spyOn(live.syncHub, "join");
    const resolved = resolveWith(SliceEndpoint, sliceEndpoint as never, { registry, live });
    await resolved.wsRoutes?.serverResolverTestItemLiveInCategory?.(makeWs(), ["news"], "subscribe");
    expect(join.mock.calls[0]?.[0]).toMatchObject({ payload: "id" });
  });

  test("refuses a pauseOn naming an unknown argument or a required one", () => {
    const build = (pauseOn: string[]) =>
      class extends slice(serverResolverTestServiceModel, { guards: { root: Public, get: Public } }, (init) => ({
        inCategory: init({ guards: [Public] })
          .param("category", String)
          .search("text", String)
          .live({ pauseOn: pauseOn as never })
          .exec(function (category) {
            return this.serverResolverTestItemService.queryInCategory(category);
          }),
      })) {};

    expect(() => SignalResolver.resolveSlice(build(["nope"]))).toThrow(/not one of its arguments/);
    expect(thrownBy(() => SignalResolver.resolveSlice(build(["nope"])))).toMatchObject({ code: "invalidSignal" });
    expect(() => SignalResolver.resolveSlice(build(["category"]))).toThrow(/always present/);
    expect(() => SignalResolver.resolveSlice(build(["text"]))).not.toThrow();
  });

  test("a live sort on a field the client orders as SQL does resolves without a warning", () => {
    const warn = spyOn(SignalResolver.logger, "warn");
    try {
      SignalResolver.resolveSlice(
        class extends slice(serverResolverTestServiceModel, { guards: { root: Public, get: Public } }, (init) => ({
          inCategory: init({ guards: [Public] })
            .param("category", String)
            .live({ sort: ["titleAsc"] })
            .exec(function (category) {
              return this.serverResolverTestItemService.queryInCategory(category);
            }),
        })) {},
      );
      expect(warn.mock.calls.filter(([message]) => String(message).startsWith("Live slice"))).toEqual([]);
    } finally {
      warn.mockRestore();
    }
  });

  test("refuses a live root slice and a live sort the model does not have", () => {
    expect(() =>
      SignalResolver.resolveSlice(
        class extends slice(serverResolverTestServiceModel, { guards: { root: Public, get: Public } }, (init) => ({
          inCategory: init({ guards: [Public] })
            .search("category", String)
            .live({ sort: ["noSuchSort"] })
            .exec(function (category) {
              return this.serverResolverTestItemService.queryInCategory(category ?? "all");
            }),
        })) {},
      ),
    ).toThrow(/which the model does not have/);
  });

  test("mounts no generated verb whose guards are false or name none, and tells the client which", () => {
    const resolve = (guards: Parameters<typeof slice>[1]["guards"]) => {
      class GatedSlice extends slice(serverResolverTestServiceModel, { guards }, () => ({})) {}
      const keys = Object.keys(SignalResolver.resolveSlice(GatedSlice)[ENDPOINT_META]);
      const signal = FetchSerializer.serializeDatabaseSignal(GatedSlice, ServerResolverTestEndpoint);
      const synthesized = Object.keys(GeneratedEndpoints.crud("serverResolverTestItem", signal));
      return { keys, crud: signal.crud, synthesized };
    };
    const generated = (verbs: string[]) =>
      verbs.map((verb) => (verb === "get" ? "serverResolverTestItem" : `${verb}ServerResolverTestItem`));

    const cruOff = resolve({ root: Public, get: Public, cru: false });
    expect(cruOff.keys).toEqual(expect.arrayContaining(generated(["get", "light"])));
    expect(cruOff.keys).not.toEqual(expect.arrayContaining(generated(["create"])));
    expect(cruOff.keys.filter((key) => /^(create|update|remove)/.test(key))).toEqual([]);
    expect(cruOff.crud).toEqual({ create: false, update: false, remove: false });
    expect(cruOff.synthesized.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))).toEqual(
      generated(["get", "light"]).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    );

    const createOff = resolve({ root: Public, get: Public, cru: Public, create: false });
    expect(createOff.keys).toEqual(expect.arrayContaining(generated(["update", "remove"])));
    expect(createOff.keys).not.toContain("createServerResolverTestItem");
    expect(createOff.crud).toEqual({ create: false });
    expect(createOff.synthesized).not.toContain("createServerResolverTestItem");
    expect(createOff.synthesized).toContain("updateServerResolverTestItem");

    const unguarded = resolve({ root: Public });
    expect(unguarded.keys.filter((key) => !/List|Insight/.test(key))).toEqual([]);
    expect(unguarded.crud).toEqual({ get: false, create: false, update: false, remove: false });
    expect(unguarded.synthesized).toEqual([]);
  });

  test("mounts no root list or insight for an omitted root and boots, but refuses to boot an empty one", () => {
    const keys = ["NODE_ENV", "AKAN_UNGUARDED_ENDPOINTS", "AKAN_PUBLIC_ENV", "AKAN_PUBLIC_OPERATION_MODE"] as const;
    const saved = keys.map((key) => [key, process.env[key]] as const);
    try {
      process.env.NODE_ENV = "production";
      for (const key of keys.slice(1)) delete process.env[key];
      class NoRootSlice extends slice(serverResolverTestServiceModel, { guards: { get: Public } }, (init) => ({
        inCategory: init({ guards: [Public] })
          .param("category", String)
          .exec(function (category) {
            return this.serverResolverTestItemService.queryInCategory(category);
          }),
      })) {}
      const NoRootEndpoint = SignalResolver.resolveSlice(NoRootSlice);
      expect(Object.keys(NoRootEndpoint[ENDPOINT_META]).filter((key) => /List|Insight/.test(key))).toEqual([
        "serverResolverTestItemListInCategory",
        "serverResolverTestItemInsightInCategory",
      ]);
      expect(() => resolveWith(NoRootEndpoint, new NoRootEndpoint() as never)).not.toThrow();
      const signal = FetchSerializer.serializeDatabaseSignal(NoRootSlice, ServerResolverTestEndpoint);
      expect(Object.keys(signal.slice ?? {})).toEqual(["inCategory"]);

      class EmptyRootSlice extends slice(
        serverResolverTestServiceModel,
        { guards: { root: [], get: Public } },
        () => ({}),
      ) {}
      const EmptyRootEndpoint = SignalResolver.resolveSlice(EmptyRootSlice);
      expect(() => resolveWith(EmptyRootEndpoint, new EmptyRootEndpoint() as never)).toThrow(
        "serverResolverTestItemList, serverResolverTestItemInsight declare no guards",
      );
    } finally {
      for (const [key, value] of saved)
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    }
  });

  test("warns locally about every endpoint that declares no guards, and refuses to boot one elsewhere", async () => {
    class OpenEndpoint extends endpoint(serverResolverTestServiceModel, ({ query }) => ({
      openRead: query(String).exec(() => "open"),
      publicRead: query(String, { guards: [Public] }).exec(() => "public"),
    })) {}
    const warn = spyOn(SignalResolver.logger, "warn");
    const keys = ["NODE_ENV", "AKAN_UNGUARDED_ENDPOINTS", "AKAN_PUBLIC_ENV", "AKAN_PUBLIC_OPERATION_MODE"] as const;
    const saved = keys.map((key) => [key, process.env[key]] as const);
    try {
      const routes = resolveWith(OpenEndpoint, new OpenEndpoint()).routes as Record<
        string,
        Record<string, (req: Bun.BunRequest) => Promise<Response>>
      >;
      const lines = warn.mock.calls.map(([line]) => String(line));
      expect(lines.some((line) => line.startsWith("openRead declares no guards, so every call"))).toBe(true);
      expect(lines.some((line) => line.includes("publicRead"))).toBe(false);
      const openPath = Object.keys(routes).find((path) => path.includes("openRead")) ?? "";
      const refused = await routes[openPath]?.GET?.(
        Object.assign(new Request(`http://localhost${openPath}`), { params: {} }) as unknown as Bun.BunRequest,
      );
      expect(refused?.status).toBe(403);

      process.env.NODE_ENV = "production";
      delete process.env.AKAN_PUBLIC_ENV;
      delete process.env.AKAN_PUBLIC_OPERATION_MODE;
      expect(() => resolveWith(OpenEndpoint, new OpenEndpoint())).toThrow("openRead declares no guards");
      expect(thrownBy(() => resolveWith(OpenEndpoint, new OpenEndpoint()))).toMatchObject({
        code: "unguardedEndpoint",
      });
      process.env.AKAN_UNGUARDED_ENDPOINTS = "open";
      expect(() => resolveWith(OpenEndpoint, new OpenEndpoint())).toThrow("openRead declares no guards");
    } finally {
      for (const [key, value] of saved)
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      warn.mockRestore();
    }
  });

  test("refuses to boot with an endpoint that has no exec, a pubsub aside", () => {
    // @ts-expect-error -- "unhandled has no .exec()"
    class UnhandledEndpoint extends endpoint(serverResolverTestServiceModel, ({ query, pubsub }) => ({
      unhandled: query(String, { guards: [Public] }),
      handled: query(String, { guards: [Public] }).exec(() => "handled"),
      room: pubsub(String, { guards: [Public] }).room("roomId", String),
    })) {}
    class RoomOnlyEndpoint extends endpoint(serverResolverTestServiceModel, ({ pubsub }) => ({
      room: pubsub(String, { guards: [Public] }).room("roomId", String),
    })) {}
    expect(thrownBy(() => resolveWith(UnhandledEndpoint, new UnhandledEndpoint()))).toMatchObject({
      code: "missingHandler",
      message: "unhandled: declared with no .exec(). Add the handler; only a pubsub may go without one.",
    });
    expect(() => resolveWith(RoomOnlyEndpoint, new RoomOnlyEndpoint())).not.toThrow();
  });

  test("warns at boot about a declared error no dictionary defines", () => {
    class ErringEndpoint extends endpoint(serverResolverTestServiceModel, ({ query }) => ({
      erring: query(String, {
        guards: [Public],
        errors: { 404: ["resolverErrors.error.known", "resolverErrors.error.unknown"] },
      }).exec(() => "erring"),
    })) {}
    DictionaryRegistry.register({ en: { resolverErrors: { error: { known: { t: "Known" } } } } }, {});
    const warn = spyOn(SignalResolver.logger, "warn");
    try {
      resolveWith(ErringEndpoint, new ErringEndpoint());
      expect(warn.mock.calls.map(([line]) => String(line))).toEqual([
        "erring → resolverErrors.error.unknown: declared in `errors`, defined in no dictionary's `.error({})`. Add the key, or drop it from the declaration.",
      ]);
    } finally {
      warn.mockRestore();
    }
  });

  test("turns slice declarations into CRUD/list/insight endpoint declarations", async () => {
    const SliceEndpoint = SignalResolver.resolveSlice(ServerResolverTestSlice);
    const endpointMeta = SliceEndpoint[ENDPOINT_META];

    expect(Object.keys(endpointMeta).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))).toEqual([
      "createServerResolverTestItem",
      "lightServerResolverTestItem",
      "removeServerResolverTestItem",
      "serverResolverTestItem",
      "serverResolverTestItemInsight",
      "serverResolverTestItemInsightInCategory",
      "serverResolverTestItemList",
      "serverResolverTestItemListInCategory",
      "updateServerResolverTestItem",
    ]);

    const sliceEndpoint = new SliceEndpoint() as InstanceType<typeof SliceEndpoint> & {
      serverResolverTestItemService: Record<string, (...args: unknown[]) => Promise<unknown>>;
    };
    const calls: { method: string; args: unknown[] }[] = [];
    sliceEndpoint.serverResolverTestItemService = new Proxy(
      {
        queryInCategory: (category: string) => ({ category }),
      },
      {
        get:
          (_target, prop: string) =>
          async (...args: unknown[]) => {
            if (prop === "queryInCategory") return { category: args[0] };
            calls.push({ method: prop, args });
            return prop === "__list" ? [] : prop === "__insight" ? { total: 0 } : { id: args[0] ?? "created-1" };
          },
      },
    );

    await endpointMeta.serverResolverTestItemListInCategory.execFn?.call(sliceEndpoint, "news", 2, 10, "titleAsc");
    expect(calls.at(-1)).toEqual({
      method: "__list",
      args: [
        { category: "news" },
        {
          skip: 2,
          limit: 10,
          sort: "titleAsc",
          select: {
            id: true,
            title: true,
            category: true,
            createdAt: true,
            updatedAt: true,
            removedAt: true,
          },
        },
      ],
    });

    const listedLimit = async (key: string, ...args: unknown[]) => {
      await endpointMeta[key].execFn?.call(sliceEndpoint, ...args);
      return (calls.at(-1)?.args[1] as { limit: number } | undefined)?.limit;
    };
    const warn = spyOn(SignalResolver.logger, "warn");
    try {
      expect(await listedLimit("serverResolverTestItemListInCategory", "news", 0, 0, "titleAsc")).toBe(500);
      expect(await listedLimit("serverResolverTestItemListInCategory", "news", 0, 0, "titleAsc")).toBe(500);
      expect(await listedLimit("serverResolverTestItemList", undefined, undefined, 0, 9999, "latest")).toBe(500);
      expect(await listedLimit("serverResolverTestItemList", undefined, undefined, 0, 0, "latest")).toBe(500);
      expect(await listedLimit("serverResolverTestItemListInCategory", "news", 0, null, "titleAsc")).toBe(20);
      expect(await listedLimit("serverResolverTestItemListInCategory", "news", 0, undefined, "titleAsc")).toBe(20);
      expect(await listedLimit("serverResolverTestItemListInCategory", "news", 0, 500, "titleAsc")).toBe(500);
      expect(await listedLimit("serverResolverTestItemListInCategory", "news", 0, 9999, "titleAsc")).toBe(500);
      const capped = warn.mock.calls.map(([message]) => String(message)).filter((m) => m.includes("was asked for"));
      expect(capped).toHaveLength(2);
      expect(capped[0]).toContain("serverResolverTestItemListInCategory was asked for limit: 0 and served at most 500");
      expect(capped[1]).toContain("serverResolverTestItemList was asked for limit: 9999 and served at most 500");
      expect(capped[1]).toContain("st.do.loadMoreOfServerResolverTestItem() while hasMoreOfServerResolverTestItem");
    } finally {
      warn.mockRestore();
    }

    await endpointMeta.serverResolverTestItemInsightInCategory.execFn?.call(sliceEndpoint, "news");
    expect(calls.at(-1)).toEqual({ method: "__insight", args: [{ category: "news" }] });

    await endpointMeta.serverResolverTestItemList.execFn?.call(sliceEndpoint, "byOwner", [validId], 0, 20, "latest");
    expect((calls.at(-1) as { args: unknown[] }).args[0]).toEqual({ ownerId: validId });
    await endpointMeta.serverResolverTestItemList.execFn?.call(sliceEndpoint, undefined, undefined, 0, 20, "latest");
    expect((calls.at(-1) as { args: unknown[] }).args[0]).toEqual({ removedAt: { empty: true } });

    await endpointMeta.serverResolverTestItem.execFn?.call(sliceEndpoint, validId);
    expect(calls.at(-1)).toEqual({ method: "getServerResolverTestItem", args: [validId] });
    await endpointMeta.createServerResolverTestItem.execFn?.call(sliceEndpoint, { title: "Alpha" });
    expect(calls.at(-1)).toEqual({ method: "__create", args: [{ title: "Alpha" }] });
    await endpointMeta.updateServerResolverTestItem.execFn?.call(sliceEndpoint, validId, { title: "Beta" });
    expect(calls.at(-1)).toEqual({ method: "__update", args: [validId, { title: "Beta" }] });
    await endpointMeta.removeServerResolverTestItem.execFn?.call(sliceEndpoint, validId);
    expect(calls.at(-1)).toEqual({ method: "__remove", args: [validId] });
  });

  test("logs a generated by-id read missing its own id at debug, any other missing document at warn, and leaves a 5xx to the context", async () => {
    const endpointMeta = SignalResolver.resolveSlice(ServerResolverTestSlice)[ENDPOINT_META];
    const ownerId = "507f191e810c19729de860ea";
    const missing = (refName: string, id: string) =>
      new NoDocumentError(`No Document (${refName}): ${id}`, { lookup: { refName, id } });
    const service = {
      getServerResolverTestItem: async (id: string) => {
        if (id === validId) throw missing("serverResolverTestItem", id);
        if (id === ownerId) throw missing("user", "507f191e810c19729de860eb");
        if (id === "byQuery") throw new NoDocumentError('No Document (serverResolverTestItem): {"slug":"x"}');
        throw new Error("SQLITE_BUSY: database is locked");
      },
      __update: async (id: string) => {
        throw missing("serverResolverTestItem", id);
      },
      __remove: async (id: string) => {
        throw missing("serverResolverTestItem", id);
      },
    };
    const custom = buildEndpoint
      .query(String, { guards: [Public] })
      .param("itemId", ID)
      .exec((itemId) => {
        throw missing("serverResolverTestItem", itemId);
      });
    const logging = await new Logging().use();
    const levelOf = async (key: string, endpointInfo: EndpointInfo, ...args: unknown[]) => {
      const lines: [string, string][] = [];
      const logger = {
        debug: (line: string) => lines.push(["debug", line]),
        warn: (line: string) => lines.push(["warn", line]),
        error: (line: string) => lines.push(["error", line]),
      };
      const context = { endpointInfo, key, args, adaptor: { logger }, isBodyReadFailure: () => false };
      const exec = async () => await endpointInfo.execFn?.call({ serverResolverTestItemService: service }, ...args);
      await logging(context as never, exec).catch(() => undefined);
      return lines.filter(([, line]) => line.startsWith("Error ")).map(([level]) => level);
    };

    const debugOn = spyOn(Logger, "shouldLog").mockReturnValue(true);
    try {
      const { serverResolverTestItem: get, lightServerResolverTestItem: getLight } = endpointMeta;
      expect(await levelOf("serverResolverTestItem", get, validId)).toEqual(["debug"]);
      expect(await levelOf("lightServerResolverTestItem", getLight, validId)).toEqual(["debug"]);
      expect(await levelOf("serverResolverTestItem", get, ownerId)).toEqual(["warn"]);
      expect(await levelOf("serverResolverTestItem", get, "byQuery")).toEqual(["warn"]);
      expect(await levelOf("serverResolverTestItem", get, "busy")).toEqual([]);
      const update = endpointMeta.updateServerResolverTestItem;
      expect(await levelOf("updateServerResolverTestItem", update, validId, { title: "Beta" })).toEqual(["warn"]);
      const remove = endpointMeta.removeServerResolverTestItem;
      expect(await levelOf("removeServerResolverTestItem", remove, validId)).toEqual(["warn"]);
      expect(await levelOf("itemByTitle", custom, validId)).toEqual(["warn"]);
    } finally {
      debugOn.mockRestore();
    }
  });

  test("turns server signal declarations into pubsub publishers and process queue clients", async () => {
    const { registry, websocket } = withFakeWebsocket();
    const live = getDefaultLiveRegistry();
    const localPublishes: { roomId: string; data: unknown }[] = [];
    SignalResolver.setLocalPublish((roomId, data) => localPublishes.push({ roomId, data }), websocket.instance);

    const ServerSignalRef = SignalResolver.resolveServerSignal(ServerResolverTestServerSignal, { registry, live });
    const queueCalls: { key: string; args: unknown[]; options: unknown }[] = [];
    const serverSignal = Object.assign(new ServerSignalRef(), {
      queue: {
        registerProcessQueue: async (key: string, args: unknown[], options?: unknown) => {
          queueCalls.push({ key, args, options });
          return { id: "job-1", name: key, data: args, opts: options, attemptsMade: 0 };
        },
      },
    }) as InstanceType<typeof ServerSignalRef> & {
      roomFeed: (roomId: string, data: unknown) => Promise<void>;
      roomStream: (channel: string, data: Uint8Array) => Promise<void>;
      roomQueuedStream: (channel: string, data: Uint8Array) => Promise<void>;
      processItem: (itemId: string, options?: unknown) => Promise<unknown>;
    };

    await serverSignal.roomFeed(validId, {
      id: validId,
      title: "Alpha",
      category: "news",
      createdAt: new Date(0),
      updatedAt: new Date(0),
      removedAt: null,
    });
    expect(websocket.instance.calls.at(-1)).toEqual({
      method: "publish",
      args: [
        `roomFeed-${validId}`,
        {
          category: "news",
          createdAt: new Date(0),
          id: validId,
          removedAt: null,
          title: "Alpha",
          updatedAt: new Date(0),
        },
      ],
    });
    expect(localPublishes.at(-1)?.roomId).toBe(`roomFeed-${validId}`);

    const packet = new Uint8Array([2, 148, 1, 2, 63]);
    await serverSignal.roomStream("ch1", packet);
    expect(websocket.instance.calls.at(-1)).toEqual({ method: "publish", args: ["roomStream-ch1", packet] });
    expect(localPublishes.at(-1)).toEqual({ roomId: "roomStream-ch1", data: packet });

    await serverSignal.roomStream("ch1", "ApQBAj8=" as unknown as Uint8Array);
    const last = localPublishes.at(-1)?.data;
    expect(last).toBeInstanceOf(Uint8Array);
    expect([...(last as Uint8Array)]).toEqual([2, 148, 1, 2, 63]);

    expect(SignalResolver.coalescesRoom("roomStream-ch1")).toBe(true);
    expect(SignalResolver.coalescesRoom("roomQueuedStream-ch1")).toBe(false);
    expect(SignalResolver.coalescesRoom("roomFeed-anything")).toBe(false);

    await serverSignal.roomQueuedStream("ch1", packet);
    expect(localPublishes.at(-1)?.roomId).toBe("roomQueuedStream-ch1");

    await serverSignal.processItem(validId, { delay: 10 });
    expect(queueCalls).toEqual([{ key: "processItem", args: [validId], options: { delay: 10 } }]);
  });

  test("keeps argument lists that join to one label in separate rooms, and publishes into the subscribed one", async () => {
    const { registry, websocket } = withFakeWebsocket();
    const localPublishes: { roomId: string; data: unknown }[] = [];
    SignalResolver.setLocalPublish((roomId, data) => localPublishes.push({ roomId, data }), websocket.instance);
    class PairEndpoint extends endpoint(serverResolverTestServiceModel, (builder) => ({
      pairFeed: builder
        .pubsub(String, { guards: [Public] })
        .room("left", String)
        .room("right", String)
        .exec(() => undefined),
    })) {}
    class PairServerSignal extends serverSignal(
      PairEndpoint,
      internal(serverResolverTestServiceModel, () => ({})),
    ) {}
    const route = resolveWith(PairEndpoint, new PairEndpoint() as never, { registry }).wsRoutes.pairFeed;
    const [first, second] = [makeWs(), makeWs()];
    const firstAck = (await route(first, ["a-b", "c"], "subscribe")) as WebsocketSubscribeAck;
    const secondAck = (await route(second, ["a", "b-c"], "subscribe")) as WebsocketSubscribeAck;
    expect([firstAck.requestRoomId, secondAck.requestRoomId]).toEqual(["pairFeed-a-b-c", "pairFeed-a-b-c"]);
    expect([firstAck.roomId, secondAck.roomId]).toEqual(["pairFeed-a%2Db-c", "pairFeed-a-b%2Dc"]);
    expect([first.subscribed, second.subscribed]).toEqual([[firstAck.roomId], [secondAck.roomId]]);

    const ServerSignalRef = SignalResolver.resolveServerSignal(PairServerSignal, {
      registry,
      live: getDefaultLiveRegistry(),
    });
    const publisher = new ServerSignalRef() as InstanceType<typeof ServerSignalRef> & {
      pairFeed: (left: string, right: string, data: string) => Promise<void>;
    };
    await publisher.pairFeed("a", "b-c", "for the second");
    expect(localPublishes).toEqual([{ roomId: secondAck.roomId, data: "for the second" }]);
  });

  test("gives subscribers whose live queries differ separate rooms, though their arguments read the same", async () => {
    let tenant = "first";
    const { live, route } = resolveLiveCategoryRoute({ queryInCategory: (category) => ({ category, tenant }) });
    const [firstWs, secondWs] = [makeWs(), makeWs()];
    const first = (await route(firstWs, ["news"], "subscribe")) as WebsocketSubscribeAck;
    tenant = "second";
    const second = (await route(secondWs, ["news"], "subscribe")) as WebsocketSubscribeAck;
    expect(first.requestRoomId).toBe(second.requestRoomId);
    expect(first.roomId).not.toBe(second.roomId);
    expect(live.syncHub.roomIds()).toEqual([first.roomId, second.roomId]);
  });

  test("publishes a falsy value and a nullable null, and refuses null on a non-nullable return", async () => {
    const { registry, websocket } = withFakeWebsocket();
    const localPublishes: { roomId: string; data: unknown }[] = [];
    SignalResolver.setLocalPublish((roomId, data) => localPublishes.push({ roomId, data }), websocket.instance);
    class FalsyEndpoint extends endpoint(serverResolverTestServiceModel, (builder) => ({
      countFeed: builder
        .pubsub(Int)
        .room("roomId", ID)
        .exec(() => undefined),
      flagFeed: builder
        .pubsub(Boolean)
        .room("roomId", ID)
        .exec(() => undefined),
      noteFeed: builder
        .pubsub(String)
        .room("roomId", ID)
        .exec(() => undefined),
      maybeFeed: builder
        .pubsub(Int, { nullable: true })
        .room("roomId", ID)
        .exec(() => undefined),
      maybeItemFeed: builder
        .pubsub(ServerResolverTestLight, { nullable: true })
        .room("roomId", ID)
        .exec(() => undefined),
      anyFeed: builder
        .pubsub(Any)
        .room("roomId", ID)
        .exec(() => undefined),
    })) {}
    class FalsyServerSignal extends serverSignal(
      FalsyEndpoint,
      internal(serverResolverTestServiceModel, () => ({})),
    ) {}
    const ServerSignalRef = SignalResolver.resolveServerSignal(FalsyServerSignal, {
      registry,
      live: getDefaultLiveRegistry(),
    });
    const publisher = new ServerSignalRef() as InstanceType<typeof ServerSignalRef> &
      Record<
        "countFeed" | "flagFeed" | "noteFeed" | "maybeFeed" | "maybeItemFeed" | "anyFeed",
        (roomId: string, data: unknown) => Promise<void>
      >;
    const warn = spyOn(publisher.logger, "warn").mockImplementation(() => undefined);
    try {
      await publisher.countFeed(validId, 0);
      await publisher.flagFeed(validId, false);
      await publisher.noteFeed(validId, "");
      await publisher.maybeFeed(validId, null);
      await publisher.maybeFeed(validId, undefined);
      await publisher.maybeItemFeed(validId, null);
      await publisher.anyFeed(validId, null);
      await expect(publisher.countFeed(validId, null)).rejects.toThrow(
        "pubsub countFeed published null, but its return is not nullable",
      );
      await expect(publisher.flagFeed(validId, undefined)).rejects.toThrow(
        "pubsub flagFeed published undefined, but its return is not nullable",
      );

      const published = [
        { roomId: `countFeed-${validId}`, data: 0 },
        { roomId: `flagFeed-${validId}`, data: false },
        { roomId: `noteFeed-${validId}`, data: "" },
        { roomId: `maybeFeed-${validId}`, data: null },
        { roomId: `maybeFeed-${validId}`, data: null },
        { roomId: `maybeItemFeed-${validId}`, data: null },
        { roomId: `anyFeed-${validId}`, data: null },
      ];
      expect(websocket.instance.calls.filter((call: { method: string }) => call.method === "publish")).toEqual(
        published.map(({ roomId, data }) => ({ method: "publish", args: [roomId, data] })),
      );
      expect(localPublishes).toEqual(published);
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  test("registers schedule declarations with operation and server mode filtering", () => {
    process.env.AKAN_PUBLIC_APP_NAME = "serverResolver";
    process.env.AKAN_PUBLIC_REPO_NAME = "akan";
    process.env.AKAN_PUBLIC_SERVE_DOMAIN = "example.com";
    process.env.AKAN_PUBLIC_ENV = "local";
    process.env.AKAN_PUBLIC_OPERATION_MODE = "local";
    resetResolverOrder();
    class ScheduleInternal extends internal(serverResolverTestServiceModel, (builder) => ({
      initLocal: builder.initialize({ operationMode: ["local"] }).exec(() => {
        resolverOrder.push("initLocal");
      }),
      destroyBatchOnly: builder.destroy({ serverMode: "batch" }).exec(() => {
        resolverOrder.push("destroyBatchOnly");
      }),
      intervalFederation: builder.interval(1000, { serverMode: "federation", lock: false }).exec(() => {
        resolverOrder.push("intervalFederation");
      }),
      processAll: builder.process(Boolean).exec(() => true),
      processDisabled: builder.process(Boolean, { enabled: false }).exec(() => true),
    })) {}
    const internalInstance = Object.assign(new ScheduleInternal(), {
      schedule: makeFakeSchedule(),
      queue: makeFakeQueue(),
    });

    SignalResolver.resolveSchedule(ScheduleInternal, internalInstance as unknown as Internal, "federation");

    expect(internalInstance.schedule.calls.map((call) => call.method)).toEqual(["registerInit", "registerInterval"]);
    expect(internalInstance.queue.calls.map((call) => call.method)).toEqual(["registerProcessWorker"]);
    expect(internalInstance.queue.calls[0]?.args[0]).toBe("processAll");
    expect(internalInstance.schedule.calls[1]).toMatchObject({
      method: "registerInterval",
      args: ["intervalFederation", 1000, expect.any(Function), { lock: false }],
    });
  });

  test("hands a cron's wake option to the scheduler, a function bound to the internal", async () => {
    class WakeInternal extends internal(serverResolverTestServiceModel, (builder) => ({
      everyTick: builder.cron("* * * * *").exec(() => undefined),
      whileUp: builder.cron("* * * * *", { wake: false }).exec(() => undefined),
      whenDue: builder
        .cron("* * * * *", {
          wake(this: { dueAt: Date }) {
            return this.dueAt;
          },
        })
        .exec(() => undefined),
    })) {}
    const dueAt = new Date(86_400_000);
    const internalInstance = Object.assign(new WakeInternal(), {
      schedule: makeFakeSchedule(),
      queue: makeFakeQueue(),
      dueAt,
    });

    SignalResolver.resolveSchedule(WakeInternal, internalInstance as unknown as Internal, "all");

    const wakes = Object.fromEntries(
      internalInstance.schedule.calls.map(({ args }) => [args[0], (args[3] as { wake?: unknown }).wake]),
    );
    expect(wakes.everyTick).toBeUndefined();
    expect(wakes.whileUp).toBe(false);
    expect(await (wakes.whenDue as () => unknown)()).toBe(dueAt);
  });

  test("hands a cron's time zone to the scheduler", () => {
    class ZonedInternal extends internal(serverResolverTestServiceModel, (builder) => ({
      settle: builder.cron("0 0 * * *", { timeZone: "Asia/Seoul" }).exec(() => undefined),
    })) {}
    const internalInstance = Object.assign(new ZonedInternal(), {
      schedule: makeFakeSchedule(),
      queue: makeFakeQueue(),
    });

    SignalResolver.resolveSchedule(ZonedInternal, internalInstance as unknown as Internal, "all");

    expect(internalInstance.schedule.calls[0]?.args[3]).toMatchObject({ timeZone: "Asia/Seoul" });
  });

  test("calls process workers with the declared msg args, then the job", async () => {
    resetResolverOrder();
    const execArgs: unknown[][] = [];
    class ProcessInternal extends internal(serverResolverTestServiceModel, (builder) => ({
      handleItem: builder
        .process(Boolean)
        .msg("itemId", ID)
        .msg("at", Date)
        .exec(((...args: unknown[]) => {
          execArgs.push(args);
          return true;
        }) as never),
    })) {}
    const internalInstance = Object.assign(new ProcessInternal(), {
      schedule: makeFakeSchedule(),
      queue: makeFakeQueue(),
    });

    SignalResolver.resolveSchedule(ProcessInternal, internalInstance as unknown as Internal, "all");

    const handler = internalInstance.queue.calls[0]?.args[1] as (job: AkanJob) => Promise<void>;
    const job: AkanJob = {
      id: "job-1",
      name: "handleItem",
      // a queue round-trips the payload through JSON, so the declared Date arrives as a string
      data: [validId, "2026-07-26T00:00:00.000Z"],
      attemptsMade: 1,
    };
    await handler(job);

    expect(execArgs).toHaveLength(1);
    const [itemId, at, passedJob] = execArgs[0] as [string, Dayjs, AkanJob];
    expect(itemId).toBe(validId);
    expect(dayjs.isDayjs(at)).toBe(true);
    expect(at.toISOString()).toBe("2026-07-26T00:00:00.000Z");
    expect(passedJob).toBe(job);
  });

  test("hands the queue an onFailed that rejects, never throws, when the hook throws at once", async () => {
    class DeadLetterInternal extends internal(serverResolverTestServiceModel, (builder) => ({
      deliver: builder
        .process(Boolean, {
          onFailed: () => {
            throw new Error("dead letter exploded");
          },
        })
        .exec(() => true),
    })) {}
    const options: { onFailed?: (job: AkanJob, error: unknown) => Promise<void> | void }[] = [];
    const internalInstance = Object.assign(new DeadLetterInternal(), {
      schedule: makeFakeSchedule(),
      queue: {
        registerProcessWorker: (_key: string, _handler: unknown, option: (typeof options)[number]) =>
          void options.push(option),
      },
    });

    SignalResolver.resolveSchedule(DeadLetterInternal, internalInstance as unknown as Internal, "all");

    const job: AkanJob = { id: "job-1", name: "deliver", data: [], attemptsMade: 1 };
    let failed: unknown;
    expect(() => {
      failed = options[0]?.onFailed?.(job, new Error("boom"));
    }).not.toThrow();
    await expect(failed as Promise<void>).rejects.toThrow("dead letter exploded");
  });

  test("runs an enqueued job end-to-end through the solid queue", async () => {
    resetResolverOrder();
    const filePath = path.join(tmpdir(), `solid-queue-test-${Date.now()}-${Math.random().toString(36).slice(2)}.db`);
    const queue = Object.assign(new SolidQueue(), {
      config: getSolidConfig({ solid: { filePath, queuePollIntervalMs: 20 } }),
      queueName: "queue-test",
      workerId: "worker-test",
    });
    await queue.onInit();

    const ran: unknown[][] = [];
    class QueuedInternal extends internal(serverResolverTestServiceModel, (builder) => ({
      archiveItem: builder
        .process(Boolean)
        .msg("itemId", ID)
        .exec(((...args: unknown[]) => {
          ran.push(args);
          return true;
        }) as never),
    })) {}
    const internalInstance = Object.assign(new QueuedInternal(), { schedule: makeFakeSchedule(), queue });

    SignalResolver.resolveSchedule(QueuedInternal, internalInstance as unknown as Internal, "all");
    await queue.registerProcessQueue("archiveItem", [validId]);

    const startedAt = Date.now();
    while (!ran.length && Date.now() - startedAt < 10_000) await new Promise((resolve) => setTimeout(resolve, 10));

    expect(ran).toHaveLength(1);
    const [itemId, job] = ran[0] as [string, AkanJob];
    expect(itemId).toBe(validId);
    expect(job.name).toBe("archiveItem");

    await queue.onDestroy();
    for (const suffix of ["", "-wal", "-shm"]) {
      try {
        rmSync(`${filePath}${suffix}`);
      } catch {
        // ignore missing files
      }
    }
  });
});

const makeTextStore = () => ({
  serialize: (doc: object) => JSON.stringify(doc),
  deserialize: (text: string) => {
    const doc = JSON.parse(text) as Record<string, unknown>;
    return { ...doc, createdAt: dayjs(doc.createdAt as string), updatedAt: dayjs(doc.updatedAt as string) };
  },
});

const makeFakeWebsocket = () => {
  class FakeWebsocket extends adapt("solidPubsub") {}
  let changeHandler: ((change: LiveChange) => void) | null = null;
  const calls: { method: string; args: unknown[] }[] = [];
  const joinOptions: (WebsocketJoinOption | undefined)[] = [];
  const rec = (method: string, args: unknown[]) => void calls.push({ method, args });
  const instance = Object.assign(new FakeWebsocket(), {
    calls,
    joinOptions,
    publish: (roomId: string, data: unknown) => rec("publish", [roomId, data]),
    publishChange: (change: LiveChange) => rec("publishChange", [change]),
    onChange(handler: (change: LiveChange) => void) {
      changeHandler = handler;
    },
    setEventHandler: (handler: unknown) => rec("setEventHandler", [handler]),
    joinRoom: (ws: unknown, roomId: string, option?: WebsocketJoinOption) => {
      joinOptions.push(option);
      rec("joinRoom", [ws, roomId]);
    },
    leaveRoom: (ws: unknown, roomId: string) => rec("leaveRoom", [ws, roomId]),
    registerSocket: (ws: unknown) => rec("registerSocket", [ws]),
    unregisterSocket: (ws: unknown) => rec("unregisterSocket", [ws]),
  }) as InstanceType<typeof FakeWebsocket> &
    WebsocketAdaptor & {
      calls: { method: string; args: unknown[] }[];
      joinOptions: (WebsocketJoinOption | undefined)[];
    };
  return { cls: FakeWebsocket, instance, receiveChange: (change: LiveChange) => changeHandler?.(change) };
};

const holdJoins = (websocket: WebsocketAdaptor) => {
  const pending: (() => void)[] = [];
  websocket.joinRoom = () =>
    new Promise<void>((resolve) => {
      pending.push(resolve);
    });
  return () => {
    for (const resolve of pending.splice(0)) resolve();
  };
};

const makeWs = () => {
  const recorded = { subscribed: [] as string[], unsubscribed: [] as string[] };
  return {
    data: {} as Record<string, unknown>,
    ...recorded,
    subscribe(roomId: string) {
      recorded.subscribed.push(roomId);
    },
    unsubscribe(roomId: string) {
      recorded.unsubscribed.push(roomId);
    },
  } as unknown as Bun.ServerWebSocket<{ kind?: string }> & {
    data: Record<string, unknown>;
    subscribed: string[];
    unsubscribed: string[];
  };
};

const withFakeWebsocket = () => {
  const registry = getDefaultInjectRegistry();
  const websocket = makeFakeWebsocket();
  registry.adaptor.set(SolidPubSub, websocket.instance);
  return { registry, websocket };
};

const resolveLiveCategoryRoute = ({
  queryInCategory = (category: string): unknown => ({ category }),
}: {
  queryInCategory?: (category: string) => unknown;
} = {}) => {
  class LiveCategorySlice extends slice(
    serverResolverTestServiceModel,
    { guards: { root: Public, get: Public, cru: Public } },
    (init) => ({
      inCategory: init({ guards: [Public] })
        .search("category", String)
        .live()
        .exec(function (category) {
          return this.serverResolverTestItemService.queryInCategory(category ?? "all");
        }),
    }),
  ) {}
  return resolveLiveRoute(LiveCategorySlice, queryInCategory);
};

const resolveLiveRoute = (LiveSlice: SliceCls, queryInCategory = (category: string): unknown => ({ category })) => {
  const SliceEndpoint = SignalResolver.resolveSlice(LiveSlice);
  const sliceEndpoint = new SliceEndpoint() as InstanceType<typeof SliceEndpoint> & Record<string, unknown>;
  sliceEndpoint.serverResolverTestItemService = { queryInCategory };
  const { registry, websocket } = withFakeWebsocket();
  const live = getDefaultLiveRegistry();
  live.sliceCls.set(LiveSlice.baseName, LiveSlice);
  live.service.set("serverResolverTestItem", {
    listenPost: () => undefined,
    __databaseModel: { __store: makeTextStore() },
  } as never);
  SignalResolver.registerLiveSync(LiveSlice, { registry, live });
  const route = resolveWith(SliceEndpoint, sliceEndpoint as never, { registry, live }).wsRoutes
    .serverResolverTestItemLiveInCategory;
  return { registry, live, route, websocket };
};

const resolveWith = (
  Endpoint: Parameters<typeof SignalResolver.resolveEndpoint>[0],
  instance: Parameters<typeof SignalResolver.resolveEndpoint>[1],
  {
    registry = getDefaultInjectRegistry(),
    live = getDefaultLiveRegistry(),
    middleware = new Map(),
  }: Partial<Parameters<typeof SignalResolver.resolveEndpoint>[2]> = {},
) => SignalResolver.resolveEndpoint(Endpoint, instance, { registry, env: makeEnv(), live, middleware });

const makeTestEndpoint = () =>
  Object.assign(new ServerResolverTestEndpoint(), { serverResolverTestItemService: new ServerResolverTestService() });

const makeFakeSchedule = () => ({
  calls: [] as { method: string; args: unknown[] }[],
  registerInit(key: string, callback: () => Promise<void>) {
    this.calls.push({ method: "registerInit", args: [key, callback] });
  },
  registerDestroy(key: string, callback: () => Promise<void>) {
    this.calls.push({ method: "registerDestroy", args: [key, callback] });
  },
  registerInterval(key: string, ms: number, callback: () => Promise<void>, option?: unknown) {
    this.calls.push({ method: "registerInterval", args: [key, ms, callback, option] });
  },
  registerTimeout(key: string, ms: number, callback: () => Promise<void>) {
    this.calls.push({ method: "registerTimeout", args: [key, ms, callback] });
  },
  registerCron(key: string, cron: string, callback: () => Promise<void>, option?: unknown) {
    this.calls.push({ method: "registerCron", args: [key, cron, callback, option] });
  },
});

const makeFakeQueue = () => ({
  calls: [] as { method: string; args: unknown[] }[],
  registerProcessWorker(key: string, handler: unknown) {
    this.calls.push({ method: "registerProcessWorker", args: [key, handler] });
    return { close: async () => undefined };
  },
});
