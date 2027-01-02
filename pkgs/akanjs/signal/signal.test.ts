import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import {
  AkanError,
  Any,
  Binary,
  type Dayjs,
  dayjs,
  ENDPOINT_META,
  ID,
  INJECT_META,
  Int,
  INTERNAL_META,
  SLICE_META,
  Upload,
} from "akanjs/base";
import { Err, Logger, type LoggerSinkEntry, type LogRecord, resolveFileUploadCapability } from "akanjs/common";
import { ConstantRegistry, via } from "akanjs/constant";
import { by, type DatabaseCls, DatabaseRegistry, from, into, type ModelCls, NoDocumentError } from "akanjs/document";
import {
  adapt,
  type CacheAdaptor,
  CacheAdaptorRole,
  type DatabaseService,
  EndpointCacheControl,
  EndpointCacheKeys,
  getDefaultInjectRegistry,
  getDefaultLiveRegistry,
  type InjectRegistry,
  type LiveRegistry,
  serve,
  type Service,
  ServiceModel,
} from "akanjs/service";
import { ByIdRead } from "./byIdRead";
import { endpoint } from "./endpoint";
import { buildEndpoint, type EndpInfoServerArgs, type EndpointInfo } from "./endpointInfo";
import { Exception } from "./exception";
import { type Guard, guard, type GuardCls, type GuardScope } from "./guard";
import { None, Public } from "./guards";
import { type Internal, internal } from "./internal";
import type { InternalArg } from "./internalArg";
import { Ws } from "./internalArg";
import { buildInternal } from "./internalInfo";
import { Logging, middleware, Timeout } from "./middleware";
import { ReturnResolver } from "./returnResolver";
import { FetchSerializer } from "./serializer";
import { serverSignal } from "./serverSignal";
import { SignalContext } from "./signalContext";
import { SignalDeclarationError } from "./signalDeclarationError";
import { SignalRegistry } from "./signalRegistry";
import { slice } from "./slice";
import { buildSlice } from "./sliceInfo";
import { setCanonicalLineMode } from "./trace";

const recordsNamed = (...names: string[]) => {
  const records: LogRecord[] = [];
  const remove = Logger.addSink(
    (entry) => {
      if (names.includes(entry.record.name)) records.push(entry.record);
    },
    { minLevel: "warn" },
  );
  return { records, remove };
};

const SignalTestNested = via((f) => ({
  label: f(String),
}));
ConstantRegistry.buildScalar("signalTestNested", SignalTestNested, { SignalTestNested });

const SignalTestInput = via((f) => ({
  ownerId: f(ID),
  title: f(String),
  count: f(Int, { default: 0 }),
  nested: f(SignalTestNested),
}));
const SignalTestObject = via(SignalTestInput, (f) => ({
  hiddenMemo: f.hidden(String),
  secret: f.secret(String),
  relatedId: f(ID, { ref: "signalTestRelated" }).optional(),
  relatedIds: f([ID], { ref: "signalTestRelated" }),
}));
const SignalTestLight = via(SignalTestObject, ["title"] as const, () => ({}));
const SignalTestFull = via(SignalTestObject, SignalTestLight, (f) => ({
  resolvedLabel: f(String),
}));
const SignalTestInsight = via(SignalTestFull, (f) => ({
  total: f(Int, { default: 0, accumulate: {} }),
}));
const signalTestConstant = ConstantRegistry.buildModel(
  "signalTestItem",
  SignalTestInput,
  SignalTestObject,
  SignalTestFull,
  SignalTestLight,
  SignalTestInsight,
  { SignalTestInput, SignalTestObject, SignalTestFull, SignalTestLight, SignalTestInsight },
);

const SignalTestRelatedInput = via((f) => ({
  title: f(String),
}));
const SignalTestRelatedObject = via(SignalTestRelatedInput, (f) => ({
  memo: f(String).optional(),
}));
const SignalTestRelatedLight = via(SignalTestRelatedObject, ["title"] as const, () => ({}));
const SignalTestRelatedFull = via(SignalTestRelatedObject, SignalTestRelatedLight, () => ({}));
const SignalTestRelatedInsight = via(SignalTestRelatedFull, (f) => ({
  total: f(Int, { default: 0, accumulate: {} }),
}));
ConstantRegistry.buildModel(
  "signalTestRelated",
  SignalTestRelatedInput,
  SignalTestRelatedObject,
  SignalTestRelatedFull,
  SignalTestRelatedLight,
  SignalTestRelatedInsight,
  {
    SignalTestRelatedInput,
    SignalTestRelatedObject,
    SignalTestRelatedFull,
    SignalTestRelatedLight,
    SignalTestRelatedInsight,
  },
);

const SignalTestAttachment = via((f) => ({
  label: f(String),
  related: f(SignalTestRelatedFull),
}));
ConstantRegistry.buildScalar("signalTestAttachment", SignalTestAttachment, { SignalTestAttachment });

const SignalTestHolderInput = via((f) => ({
  label: f(String),
  related: f(SignalTestRelatedFull).optional(),
  relateds: f([SignalTestRelatedFull]),
  optionalRelateds: f([SignalTestRelatedFull]).optional(),
  requiredRelated: f(SignalTestRelatedFull),
  attachment: f(SignalTestAttachment).optional(),
  attachments: f([SignalTestAttachment]),
}));
const SignalTestHolderObject = via(SignalTestHolderInput, () => ({}));
const SignalTestHolderLight = via(SignalTestHolderObject, ["label"] as const, () => ({}));
const SignalTestHolderFull = via(SignalTestHolderObject, SignalTestHolderLight, () => ({}));
const SignalTestHolderInsight = via(SignalTestHolderFull, (f) => ({
  total: f(Int, { default: 0, accumulate: {} }),
}));
ConstantRegistry.buildModel(
  "signalTestHolder",
  SignalTestHolderInput,
  SignalTestHolderObject,
  SignalTestHolderFull,
  SignalTestHolderLight,
  SignalTestHolderInsight,
  {
    SignalTestHolderInput,
    SignalTestHolderObject,
    SignalTestHolderFull,
    SignalTestHolderLight,
    SignalTestHolderInsight,
  },
);

const SignalTestCachedInput = via((f) => ({
  title: f(String),
  counts: f(Map, { of: Int }),
  openedAt: f(Date),
  nested: f(SignalTestNested),
}));
const SignalTestCachedObject = via(SignalTestCachedInput, (f) => ({
  memo: f.hidden(String).optional(),
}));
class SignalTestScope extends via((field) => ({
  limits: field(Map, { of: Int }),
})) {}
class SignalTestCachedLight extends via(SignalTestCachedObject, ["title", "counts", "openedAt"] as const, () => ({})) {
  label() {
    return `${this.title}@${this.openedAt.format("YYYY-MM-DD")}#${this.counts.get("views") ?? 0}`;
  }
}
const SignalTestCachedFull = via(SignalTestCachedObject, SignalTestCachedLight, (r) => ({
  summary: r(String),
}));
const SignalTestCachedInsight = via(SignalTestCachedFull, (f) => ({
  total: f(Int, { default: 0, accumulate: {} }),
}));
ConstantRegistry.buildModel(
  "signalTestCached",
  SignalTestCachedInput,
  SignalTestCachedObject,
  SignalTestCachedFull,
  SignalTestCachedLight,
  SignalTestCachedInsight,
  {
    SignalTestCachedInput,
    SignalTestCachedObject,
    SignalTestCachedFull,
    SignalTestCachedLight,
    SignalTestCachedInsight,
  },
);

class SignalTestFilter extends from(SignalTestFull, (filter) => ({
  query: {
    byOwner: filter()
      .arg("ownerId", ID, { ref: "user" })
      .query((ownerId) => ({ ownerId })),
  },
  sort: {
    titleAsc: { title: 1 },
  },
})) {}

class SignalTestDoc extends by(SignalTestFull) {}
class SignalTestModel extends into(
  SignalTestDoc,
  SignalTestFilter,
  signalTestConstant,
  () => ({}),
  class SignalTestModelMixin {} as unknown as ModelCls,
) {}
const signalTestDatabase = DatabaseRegistry.buildModel(
  "signalTestItem",
  SignalTestInput as unknown as DatabaseCls<InstanceType<typeof SignalTestInput>>,
  SignalTestDoc,
  SignalTestModel,
  SignalTestObject,
  SignalTestInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  SignalTestFilter,
);

class SignalTestService extends serve(signalTestDatabase, () => ({})) {
  queryToOwner(ownerId: string) {
    return { ownerId };
  }
}
class SignalTestAuxService extends serve("signalTestAux" as const, () => ({})) {
  ping() {
    return "pong";
  }
}
const signalTestServiceModel = ServiceModel.fromModel(SignalTestService, signalTestConstant, signalTestDatabase).with(
  ServiceModel.from(SignalTestAuxService),
);

class TestAdmin implements Guard {
  static name = "TestAdmin";
  static scope: GuardScope = "account";
  canPass() {
    return true;
  }
}
class TestDeny implements Guard {
  static name = "TestDeny";
  static scope: GuardScope = "account";
  canPass() {
    return false;
  }
}
class TestInternalArg implements InternalArg<string> {
  getArg() {
    return "internal-value";
  }
}
class MissingInternalArg implements InternalArg<null> {
  getArg() {
    return null;
  }
}
class GlobalMiddleware extends middleware("global") {
  override async use() {
    return async (_context: SignalContext, next: () => Promise<unknown>) => {
      signalTestOrder.push("global:before");
      const result = await next();
      signalTestOrder.push("global:after");
      return result;
    };
  }
}
class EndpointMiddleware extends middleware("endpoint") {
  override async use() {
    return async (_context: SignalContext, next: () => Promise<unknown>) => {
      signalTestOrder.push("endpoint:before");
      const result = await next();
      signalTestOrder.push("endpoint:after");
      return result;
    };
  }
}
let signalTestOrder: string[] = [];

const makeHttpRequest = ({
  url = "http://localhost/api?ownerId=u1&ids=a&ids=b",
  params = { id: "123" },
  body,
  headers = {},
}: {
  url?: string;
  params?: Record<string, string>;
  body?: Record<string, unknown>;
  headers?: Record<string, string>;
} = {}) =>
  ({
    url,
    params,
    body: body ? {} : undefined,
    // `CrossSiteGuard` refuses a JSON body without this content type.
    headers: new Headers(body ? { "content-type": "application/json", ...headers } : headers),
    json: async () => body ?? {},
  }) as unknown as Bun.BunRequest;

const makeSignalContext = ({
  endpointInfo = buildEndpoint.query(String, { guards: [Public] }).exec(() => "ok"),
  request = makeHttpRequest(),
  adaptor = new (adapt("signalTestContextAdaptor"))(),
  live = getDefaultLiveRegistry(),
  middlewareMap = new Map(),
  registry = getDefaultInjectRegistry(),
}: {
  endpointInfo?: EndpointInfo;
  request?: Bun.BunRequest;
  adaptor?: InstanceType<ReturnType<typeof adapt>>;
  live?: LiveRegistry;
  middlewareMap?: Map<string, typeof GlobalMiddleware>;
  registry?: InjectRegistry;
} = {}) =>
  new SignalContext("contextKey", request, {
    endpointInfo,
    adaptor,
    registry,
    env: {} as never,
    live,
    middleware: middlewareMap,
  });

const controlOf = (cache: Partial<CacheAdaptor>) =>
  Object.assign(new EndpointCacheControl(), {
    cache,
    database: { afterCommit: async (run: () => Promise<void>) => await run() },
  });

class FakeCacheAdaptor {
  readonly store = new Map<string, string>();
  readonly expiries = new Map<string, Dayjs | undefined>();
  async get<T>(topic: string, key: string) {
    return this.store.get(`${topic}:${key}`) as T | undefined;
  }
  async set(topic: string, key: string, value: string | number | Buffer, option?: { expireAt?: Dayjs }) {
    this.store.set(`${topic}:${key}`, String(value));
    this.expiries.set(`${topic}:${key}`, option?.expireAt);
  }
  async delete(topic: string, key: string) {
    this.store.delete(`${topic}:${key}`);
  }
  async setIfAbsent(topic: string, key: string, value: string | number | Buffer, option?: { expireAt?: Dayjs }) {
    if (this.store.has(`${topic}:${key}`)) return false;
    this.store.set(`${topic}:${key}`, String(value));
    this.expiries.set(`${topic}:${key}`, option?.expireAt);
    return true;
  }
  async acquireLease(topic: string, key: string, owner: string) {
    const holder = this.store.get(`${topic}:${key}`);
    if (holder !== undefined && holder !== owner) return false;
    this.store.set(`${topic}:${key}`, owner);
    return true;
  }
  async renewLease(topic: string, key: string, owner: string) {
    return this.store.get(`${topic}:${key}`) === owner;
  }
  async releaseLease(topic: string, key: string, owner: string) {
    if (this.store.get(`${topic}:${key}`) === owner) this.store.delete(`${topic}:${key}`);
  }
}

const makeCacheRegistry = (cache: FakeCacheAdaptor) => {
  const registry = getDefaultInjectRegistry();
  registry.adaptor.set(CacheAdaptorRole as never, cache as never);
  return registry;
};

describe("signal metadata builders", () => {
  test("builds endpoint metadata, paths, nullable search args, and validation errors", () => {
    const endpointInfo = buildEndpoint
      .query([SignalTestFull], {
        nullable: true,
        partial: ["title"] as never,
        guards: [Public],
        path: "custom/items/:id",
      })
      .param("id", ID, { example: "abc" })
      .search("tags", [String], { example: "tag" })
      .body("input", SignalTestInput, { nullable: true })
      .with(TestInternalArg)
      .exec(() => []);

    expect(endpointInfo.type).toBe("query");
    expect(endpointInfo.argNames).toEqual(["id", "tags", "input"]);
    expect(endpointInfo.args.map((arg) => [arg.type, arg.name, arg.arrDepth, arg.option?.nullable])).toEqual([
      ["param", "id", 0, undefined],
      ["search", "tags", 1, true],
      ["body", "input", 0, true],
    ]);
    expect(endpointInfo.returns.returnRef as unknown).toBe(SignalTestFull);
    expect(endpointInfo.returns.arrDepth).toBe(1);
    expect(endpointInfo.returns.nullable).toBe(true);
    expect(endpointInfo.signalOption.partial).toEqual(["title"]);
    expect(endpointInfo.getPath("fallback")).toBe("/custom/items/:id");
    expect(
      buildEndpoint
        .query(String, { guards: [Public] })
        .param("id", ID)
        .getPath("getOne"),
    ).toBe("/getOne/:id");
    expect(buildEndpoint.query(String, { guards: [Public], name: "renamed" }).getPath("getOne")).toBe("/renamed");
    expect(() =>
      buildEndpoint
        .query(String, { guards: [Public] })
        .body("maybe", String, { nullable: true })
        .param("id", ID),
    ).toThrow("Last argument is nullable");
    expect(() => endpointInfo.param("late", String)).toThrow("Query function is already set");
    expect(() => endpointInfo.param("late", String)).toThrow(SignalDeclarationError);
    expect(() =>
      buildEndpoint
        .query(String, { guards: [Public] })
        .exec(() => "ok")
        .exec(() => "again"),
    ).toThrow("Query function is already set");
  });

  test("builds slice metadata with query, internal args, and nullable search args", () => {
    const sliceInfo = buildSlice(
      "signalTestItem",
      // A `via()` input does not line up with the `Input` `buildSlice` infers, as in `DatabaseRegistry.buildModel`.
      SignalTestInput as unknown as Parameters<typeof buildSlice>[1],
      SignalTestFull,
      SignalTestLight,
      SignalTestInsight,
      SignalTestFilter,
    )({ guards: [TestAdmin], path: "items/custom" })
      .param("ownerId", ID)
      .search("q", String)
      .with(TestInternalArg, { nullable: true })
      .exec((ownerId, q) => ({ ownerId, q }));

    expect(sliceInfo.refName).toBe("signalTestItem");
    expect(sliceInfo.args.map((arg) => [arg.type, arg.name, arg.option?.nullable])).toEqual([
      ["param", "ownerId", undefined],
      ["search", "q", true],
    ]);
    expect(sliceInfo.internalArgs[0]?.argRef).toBe(TestInternalArg);
    expect(sliceInfo.internalArgs[0]?.option?.nullable).toBe(true);
    expect(sliceInfo.signalOption.path).toBe("items/custom");
    expect(sliceInfo.execFn?.("u1", "search", null)).toEqual({ ownerId: "u1", q: "search" });
    expect(() =>
      buildSlice(
        "signalTestItem",
        SignalTestInput as unknown as Parameters<typeof buildSlice>[1],
        SignalTestFull,
        SignalTestLight,
        SignalTestInsight,
        SignalTestFilter,
      )({})
        .search("maybe", String)
        .param("id", ID),
    ).toThrow("Last argument is nullable");
  });

  test("builds internal scheduling metadata and default args", () => {
    const interval = buildInternal.interval(5000, { serverMode: "batch" });
    const cron = buildInternal.cron("0 * * * *", { operationMode: ["cloud"] });
    const timeout = buildInternal.timeout(1000);
    const init = buildInternal.initialize();
    const destroy = buildInternal.destroy();
    const process = buildInternal
      .process(Boolean)
      .msg("force", Boolean)
      .exec(() => true);
    const resolveField = buildInternal
      .resolveField(String)
      .with(MissingInternalArg)
      .exec((parent) => `${parent}`);

    expect(interval.signalOption).toMatchObject({
      enabled: true,
      lock: true,
      scheduleType: "interval",
      scheduleTime: 5000,
    });
    expect(cron.signalOption).toMatchObject({
      enabled: true,
      lock: true,
      scheduleType: "cron",
      scheduleCron: "0 * * * *",
    });
    expect(timeout.signalOption).toMatchObject({
      enabled: true,
      lock: true,
      scheduleType: "timeout",
      scheduleTime: 1000,
    });
    expect(init.signalOption).toMatchObject({ enabled: true, scheduleType: "init" });
    expect(destroy.signalOption).toMatchObject({ enabled: true, lock: true, scheduleType: "destroy" });
    expect(process.type).toBe("process");
    expect(process.defaultArgs).toEqual(["Job"]);
    expect(process.args[0]?.name).toBe("force");
    expect(resolveField.defaultArgs).toEqual(["Parent"]);
    expect(resolveField.internalArgs[0]?.option?.nullable).toBe(true);
  });
});

describe("signal class factories and composition", () => {
  test("creates endpoint classes and merges lib endpoint metadata and services", () => {
    class LibEndpoint extends endpoint(ServiceModel.from(SignalTestAuxService), (builder) => ({
      ping: builder.query(String).exec(() => "pong"),
    })) {}
    class MainEndpoint extends endpoint(
      signalTestServiceModel,
      (builder) => ({
        getTitle: builder
          .query(String, { guards: [Public] })
          .param("id", ID)
          .exec((id) => id),
        publish: builder
          .pubsub(SignalTestLight)
          .room("ownerId", ID)
          .exec(() => undefined),
      }),
      LibEndpoint,
    ) {}

    expect(MainEndpoint.baseName).toBe("signalTestItem");
    expect(Object.keys(MainEndpoint[ENDPOINT_META]).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))).toEqual([
      "getTitle",
      "ping",
      "publish",
    ]);
    expect(MainEndpoint[ENDPOINT_META].getTitle?.args[0]?.name).toBe("id");
    expect(MainEndpoint[ENDPOINT_META].publish?.type).toBe("pubsub");
    expect(Object.keys(MainEndpoint.srv.srvMap).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))).toEqual([
      "signalTestAuxService",
      "signalTestItemService",
    ]);
    const mainInjects = MainEndpoint[INJECT_META] as Record<string, { type: string }>;
    expect(mainInjects.signalTestItemService?.type).toBe("service");
    expect(mainInjects.signalTestAuxService?.type).toBe("service");
  });

  test("names a query's body argument at declaration, since fetch sends a query as GET without a body", () => {
    const entries: LoggerSinkEntry[] = [];
    const removeSink = Logger.addSink((entry) => void entries.push(entry), { minLevel: "warn" });
    try {
      class QueryBodyEndpoint extends endpoint(ServiceModel.from(SignalTestAuxService), (builder) => ({
        lookup: builder
          .query(String)
          .body("filter", String)
          .exec((filter) => filter),
        save: builder
          .mutation(String)
          .body("data", String)
          .exec((data) => data),
      })) {}
      expect(Object.keys(QueryBodyEndpoint[ENDPOINT_META]).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))).toEqual([
        "lookup",
        "save",
      ]);
      const warnings = entries.map((entry) => entry.message).filter((message) => message.includes("never arrives"));
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain("signalTestAux.lookup");
      expect(warnings[0]).toContain('"filter"');
    } finally {
      removeSink();
    }
  });

  test("creates internal classes and merges lib internals", () => {
    class LibInternal extends internal(ServiceModel.from(SignalTestAuxService), (builder) => ({
      auxProcess: builder.process(String).exec(() => "queued"),
    })) {}
    class MainInternal extends internal(
      signalTestServiceModel,
      (builder) => ({
        hourly: builder.cron("0 * * * *").exec(() => undefined),
        resolveLabel: builder.resolveField(String).exec((parent) => (parent as { title: string }).title),
      }),
      LibInternal,
    ) {}

    expect(MainInternal.refName).toBe("signalTestItemInternal");
    expect(Object.keys(MainInternal[INTERNAL_META]).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))).toEqual([
      "auxProcess",
      "hourly",
      "resolveLabel",
    ]);
    expect(MainInternal[INTERNAL_META].hourly?.signalOption.scheduleType).toBe("cron");
    expect(MainInternal[INTERNAL_META].auxProcess?.type).toBe("process");
    expect(Object.keys(MainInternal.srv.srvMap).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))).toEqual([
      "signalTestAuxService",
      "signalTestItemService",
    ]);
    expect((MainInternal[INJECT_META] as unknown as Record<string, { type: string }>).schedule?.type).toBe("plug");
    expect((MainInternal[INJECT_META] as unknown as Record<string, { type: string }>).queue?.type).toBe("plug");
  });

  test("creates slice classes with default root slice, guards, and lib slice metadata", () => {
    class LibSlice extends slice(
      signalTestServiceModel,
      { guards: { root: Public, get: None, cru: Public } },
      (init) => ({
        libOwner: init()
          .param("ownerId", ID)
          .exec((ownerId) => ({ ownerId })),
      }),
    ) {}
    class MainSlice extends slice(
      signalTestServiceModel,
      { guards: { root: TestAdmin, get: [Public, None], cru: [TestAdmin] }, prefix: "customPrefix" },
      (init) => ({
        byOwner: init()
          .param("ownerId", ID)
          .search("q", String)
          .exec((ownerId, q) => ({ ownerId, q })),
      }),
      LibSlice,
    ) {}

    expect(Object.keys(MainSlice[SLICE_META]).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))).toEqual([
      "",
      "byOwner",
      "libOwner",
    ]);
    expect(MainSlice[SLICE_META][""]?.args.map((arg) => arg.name)).toEqual(["queryKey", "args"]);
    expect(MainSlice[SLICE_META][""]?.args.every((arg) => arg.option?.nullable)).toBe(true);
    expect(MainSlice.getGuards.map((guard) => guard.name)).toEqual(["Public", "None"]);
    expect(MainSlice.cruGuards.map((guard) => guard.name)).toEqual(["TestAdmin"]);
    expect(Object.keys(MainSlice.srv.srvMap).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))).toEqual([
      "signalTestAuxService",
      "signalTestItemService",
    ]);
    expect(() => slice(ServiceModel.from(SignalTestAuxService), {}, () => ({}))).toThrow("cnst and db are required");
  });

  test("keeps an app's own root and named slices over a lib's, so the app's filter keys resolve", () => {
    class AppFilter extends from(
      SignalTestFull,
      (filter) => ({
        query: { inReview: filter().query(() => ({ title: "review" })) },
        sort: {},
      }),
      SignalTestFilter,
    ) {}
    const appServiceModel = ServiceModel.fromModel(SignalTestService, signalTestConstant, {
      ...signalTestDatabase,
      filter: AppFilter as unknown as typeof SignalTestFilter,
    });
    const libInOwner = (ownerId: string) => ({ ownerId, from: "lib" });
    const appInOwner = (ownerId: string) => ({ ownerId, from: "app" });
    class LibSlice extends slice(signalTestServiceModel, { guards: { root: Public } }, (init) => ({
      inOwner: init().param("ownerId", ID).exec(libInOwner),
      libOnly: init().exec(() => ({})),
    })) {}
    class AppSlice extends slice(
      appServiceModel,
      { guards: { root: TestAdmin } },
      (init) => ({
        inOwner: init().param("ownerId", ID).exec(appInOwner),
      }),
      LibSlice,
    ) {}

    const resolveRoot = AppSlice[SLICE_META][""]?.execFn as (queryKey: string, args: unknown[]) => unknown;
    expect(resolveRoot("inReview", [])).toEqual({ title: "review" });
    expect(resolveRoot("byOwner", ["507f1f77bcf86cd799439011"])).toEqual({ ownerId: "507f1f77bcf86cd799439011" });
    expect(AppSlice[SLICE_META][""]?.signalOption.guards?.map((guard) => guard.name)).toEqual(["TestAdmin"]);
    expect(AppSlice[SLICE_META].inOwner?.execFn).toBe(appInOwner);
    expect(Object.keys(AppSlice[SLICE_META]).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))).toEqual([
      "",
      "inOwner",
      "libOnly",
    ]);
  });
});

describe("signal serialization and registry", () => {
  class RegistryEndpoint extends endpoint(signalTestServiceModel, (builder) => ({
    list: builder
      .query([SignalTestLight], {
        guards: [Public],
        partial: ["title"] as never,
        path: "items/list",
      })
      .search("ownerId", ID, { example: "user-1" })
      .exec(() => []),
    mutate: builder
      .mutation(SignalTestFull, { nullable: true })
      .body("input", SignalTestInput)
      .exec((input) => input as never),
  })) {}
  class RegistryInternal extends internal(signalTestServiceModel, (builder) => ({
    processItem: builder
      .process(Boolean)
      .msg("force", Boolean)
      .exec(() => true),
  })) {}
  class RegistrySlice extends slice(
    signalTestServiceModel,
    { guards: { root: Public, get: None, cru: [None] } },
    (init) => ({
      byOwner: init()
        .param("ownerId", ID)
        .exec((ownerId) => ({ ownerId })),
    }),
  ) {}
  class RegistryServerSignal extends serverSignal(RegistryEndpoint, RegistryInternal) {}

  test("ships a model with no list as a model: an empty slice map, never none", () => {
    class Listless extends slice(signalTestServiceModel, { guards: { get: false, cru: false } }, () => ({})) {}
    expect(FetchSerializer.serializeDatabaseSignal(Listless, RegistryEndpoint).slice).toEqual({});
  });

  test("resolves the mcp map the way it resolves the guards map, and ships only what is off", () => {
    class McpSlice extends slice(
      signalTestServiceModel,
      { guards: { root: Public, get: Public, cru: Public }, mcp: { cru: false, update: true, root: false } },
      (init) => ({}),
    ) {}
    expect(McpSlice.mcp).toEqual({ get: true, create: false, update: true, remove: false });
    const serialized = FetchSerializer.serializeDatabaseSignal(McpSlice, RegistryEndpoint);
    expect(serialized.mcp).toEqual({ create: false, remove: false });
    expect(serialized.slice?.[""]?.mcp).toBe(false);

    class QuietSlice extends slice(signalTestServiceModel, { guards: { root: Public }, mcp: false }, () => ({})) {}
    expect(QuietSlice.mcp).toEqual({ get: false, create: false, update: false, remove: false });
  });

  test("tells the browser whether an upload takes a pick of files whole or one by one", () => {
    const sendsEachOf = (fileUpload: true | "each") => {
      const uploading = endpoint(signalTestServiceModel, (builder) => ({
        addFiles: builder.mutation(String, { guards: [Public], fileUpload }).exec(() => "ok"),
      }));
      return resolveFileUploadCapability({ file: FetchSerializer.serializeServiceSignal(uploading) })?.sendsEach;
    };
    expect([sendsEachOf(true), sendsEachOf("each")]).toEqual([false, true]);
  });

  test("ships an agent-only verb, root and endpoint as `agent`, and an explicit true as nothing", () => {
    class AgentSlice extends slice(
      signalTestServiceModel,
      { guards: { root: Public, get: Public, cru: Public }, mcp: { cru: "agent", get: true, remove: false } },
      (init) => ({ byAgent: init({ mcp: "agent" }).exec(() => ({})) }),
    ) {}
    expect(AgentSlice.mcp).toEqual({ get: true, create: "agent", update: "agent", remove: false });
    const declaring = endpoint(signalTestServiceModel, (builder) => ({
      agentOnly: builder.query(String, { guards: [Public], mcp: "agent" }).exec(() => "agent"),
      listed: builder.query(String, { guards: [Public], mcp: true }).exec(() => "listed"),
    }));
    const serialized = FetchSerializer.serializeDatabaseSignal(AgentSlice, declaring);
    expect(serialized.mcp).toEqual({ create: "agent", update: "agent", remove: false });
    expect(serialized.slice?.[""]?.mcp).toBeUndefined();
    expect(serialized.slice?.byAgent?.mcp).toBe("agent");
    expect(serialized.endpoint.agentOnly?.mcp).toBe("agent");
    expect(serialized.endpoint.listed && "mcp" in serialized.endpoint.listed).toBe(false);

    class AgentRootSlice extends slice(
      signalTestServiceModel,
      { guards: { root: Public }, mcp: "agent" },
      () => ({}),
    ) {}
    expect(AgentRootSlice.mcp).toEqual({ get: "agent", create: "agent", update: "agent", remove: "agent" });
    expect(FetchSerializer.serializeDatabaseSignal(AgentRootSlice, RegistryEndpoint).slice?.[""]?.mcp).toBe("agent");
  });

  describe("a slice extending a lib's", () => {
    class Admin implements Guard {
      static name = "Admin";
      static scope: GuardScope = "account";
      canPass() {
        return true;
      }
    }
    class LibSlice extends slice(
      signalTestServiceModel,
      { guards: { root: Public, get: Public, cru: Admin, create: [Admin, Public] }, mcp: { cru: false, root: false } },
      () => ({}),
    ) {}

    test("takes its own guards whole, and ships a None-only list as `['None']`", () => {
      class AppSlice extends slice(
        signalTestServiceModel,
        { guards: { root: Public, get: Public, cru: None } },
        () => ({}),
        LibSlice,
      ) {}
      expect(AppSlice.createGuards.map((guard) => guard.name)).toEqual(["None"]);
      const serialized = FetchSerializer.serializeDatabaseSignal(AppSlice, RegistryEndpoint);
      expect(serialized.cruGuards).toEqual(["None"]);
      expect(serialized.createGuards).toBeUndefined();
      expect(serialized.getGuards).toEqual(["Public"]);
    });

    test("keeps the lib's off mcp verbs and root when it declares no map of its own", () => {
      class AppSlice extends slice(
        signalTestServiceModel,
        { guards: { root: Public, get: Public, cru: Admin } },
        () => ({}),
        LibSlice,
      ) {}
      expect(AppSlice.mcp).toEqual({ get: true, create: false, update: false, remove: false });
      const serialized = FetchSerializer.serializeDatabaseSignal(AppSlice, RegistryEndpoint);
      expect(serialized.mcp).toEqual({ create: false, update: false, remove: false });
      expect(serialized.slice?.[""]?.mcp).toBe(false);
    });

    test("takes its own mcp map over the lib's when it declares one", () => {
      class AppSlice extends slice(
        signalTestServiceModel,
        { guards: { root: Public, get: Public, cru: Admin }, mcp: { remove: false } },
        () => ({}),
        LibSlice,
      ) {}
      expect(AppSlice.mcp).toEqual({ get: true, create: true, update: true, remove: false });
      const serialized = FetchSerializer.serializeDatabaseSignal(AppSlice, RegistryEndpoint);
      expect(serialized.mcp).toEqual({ remove: false });
      expect(serialized.slice?.[""]?.mcp).toBeUndefined();
    });

    test("keeps the narrowest of its libs' shelves, off before agent-only before listed", () => {
      class AgentLibSlice extends slice(
        signalTestServiceModel,
        { guards: { root: Public, get: Public, cru: Admin }, mcp: { cru: "agent", get: "agent", root: "agent" } },
        () => ({}),
      ) {}
      class OpenLibSlice extends slice(signalTestServiceModel, { guards: { root: Public } }, () => ({})) {}
      class AppSlice extends slice(
        signalTestServiceModel,
        { guards: { root: Public, get: Public, cru: Admin } },
        () => ({}),
        LibSlice,
        AgentLibSlice,
        OpenLibSlice,
      ) {}
      expect(AppSlice.mcp).toEqual({ get: "agent", create: false, update: false, remove: false });
      expect(FetchSerializer.serializeDatabaseSignal(AppSlice, RegistryEndpoint).slice?.[""]?.mcp).toBe(false);
      class AgentAppSlice extends slice(
        signalTestServiceModel,
        { guards: { root: Public, get: Public, cru: Admin } },
        () => ({}),
        AgentLibSlice,
        OpenLibSlice,
      ) {}
      expect(AgentAppSlice.mcp).toEqual({ get: "agent", create: "agent", update: "agent", remove: "agent" });
      expect(FetchSerializer.serializeDatabaseSignal(AgentAppSlice, RegistryEndpoint).slice?.[""]?.mcp).toBe("agent");
    });
  });

  test("ships an endpoint's errors declaration with it, and nothing for one that declares none", () => {
    const declaring = endpoint(signalTestServiceModel, (builder) => ({
      lock: builder
        .mutation(Boolean, { guards: [Public], errors: { 409: ["signalTestItem.error.locked"] } })
        .exec(() => true),
      plain: builder.query(String, { guards: [Public] }).exec(() => "ok"),
    }));
    const serialized = FetchSerializer.serializeDatabaseSignal(RegistrySlice, declaring);
    expect(serialized.endpoint.lock?.errors).toEqual({ 409: ["signalTestItem.error.locked"] });
    expect(serialized.endpoint.plain && "errors" in serialized.endpoint.plain).toBe(false);
  });

  test("serializes database and service signals", () => {
    const databaseSignal = FetchSerializer.serializeDatabaseSignal(RegistrySlice, RegistryEndpoint);
    const serviceEndpoint = endpoint(ServiceModel.from(SignalTestAuxService), (builder) => ({
      ping: builder.query(String).exec(() => "pong"),
    }));
    const serviceSignal = FetchSerializer.serializeServiceSignal(serviceEndpoint);

    expect(databaseSignal.prefix).toBe("signalTestItem");
    expect(databaseSignal.slice?.byOwner?.args[0]).toMatchObject({ type: "param", name: "ownerId", refName: "ID" });
    expect(databaseSignal.endpoint.list).toMatchObject({
      type: "query",
      path: "/signalTestItem/items/list",
      guards: ["Public"],
      returns: { refName: "signalTestItem", modelType: "light", arrDepth: 1, partial: ["title"] },
    });
    expect(databaseSignal.endpoint.list?.args[0]).toMatchObject({
      type: "search",
      name: "ownerId",
      refName: "ID",
      nullable: true,
      example: "user-1",
    });
    expect(databaseSignal.endpoint.mutate?.returns).toMatchObject({
      refName: "signalTestItem",
      modelType: "full",
      nullable: true,
    });
    expect(databaseSignal.filter?.sortKeys).toEqual(["latest", "oldest", "relevance", "titleAsc"]);
    expect(databaseSignal.slice?.byOwner?.sortKeys).toEqual(["latest", "oldest", "relevance", "titleAsc"]);
    expect(databaseSignal.filter?.filter.byOwner).toEqual([
      { type: "search", refName: "ID", name: "ownerId", ref: "user" },
    ]);
    expect(databaseSignal.slice?.[""]?.args[0]).toEqual({
      type: "search",
      refName: "String",
      name: "queryKey",
      nullable: true,
      oneOf: ["any", "byOwner"],
    });
    expect(databaseSignal.getGuards).toEqual(["None"]);
    expect(databaseSignal.cruGuards).toEqual(["None"]);
    expect(serviceSignal).toEqual({
      endpoint: {
        ping: { type: "query", args: [], returns: { refName: "String" } },
      },
    });
  });

  test("serializes a declared timeout so the client can size its own request budget", () => {
    const TimedEndpoint = endpoint(ServiceModel.from(SignalTestAuxService), (builder) => ({
      provision: builder.mutation(String, { guards: [Public], timeout: 300_000 }).exec(() => "done"),
      ping: builder.query(String).exec(() => "pong"),
    }));

    const serialized = FetchSerializer.serializeServiceSignal(TimedEndpoint);

    expect(serialized.endpoint.provision?.timeout).toBe(300_000);
    expect(serialized.endpoint.ping).not.toHaveProperty("timeout");
  });

  test("registers signals and serializes live registry", () => {
    const databaseRegistered = SignalRegistry.registerDatabase(
      "signalTestItem" as const,
      RegistryInternal,
      RegistryEndpoint,
      RegistrySlice,
      RegistryServerSignal,
    );
    const ServiceEndpoint = endpoint(ServiceModel.from(SignalTestAuxService), (builder) => ({
      ping: builder.query(String).exec(() => "pong"),
    }));
    const ServiceInternal = internal(ServiceModel.from(SignalTestAuxService), () => ({}));
    const ServiceServer = serverSignal(ServiceEndpoint, ServiceInternal);
    const serviceRegistered = SignalRegistry.registerService(
      "signalTestAux" as const,
      ServiceInternal,
      ServiceEndpoint,
      ServiceServer,
    );
    const live = getDefaultLiveRegistry();
    live.endpointCls.set("signalTestItem", RegistryEndpoint);
    live.sliceCls.set("signalTestItem", RegistrySlice);
    live.endpointCls.set("signalTestAux", ServiceEndpoint);

    expect(SignalRegistry.getDatabase("signalTestItem")).toBe(databaseRegistered);
    expect(SignalRegistry.getService("signalTestAux")).toBe(serviceRegistered);
    expect(databaseRegistered.serializedSignal.endpoint.list?.type).toBe("query");
    expect(serviceRegistered.serializedSignal.endpoint.ping?.returns.refName).toBe("String");
    expect(FetchSerializer.serializeRegistry(live).signal.signalTestItem?.prefix).toBe("signalTestItem");
    expect(FetchSerializer.serializeRegistry(live).signal.signalTestAux?.endpoint.ping?.type).toBe("query");
    expect(() =>
      SignalRegistry.registerDatabase(
        "signalTestItem" as const,
        RegistryInternal,
        ServiceEndpoint as never,
        RegistrySlice,
        RegistryServerSignal,
      ),
    ).toThrow('Signal base mismatch: endpoint uses "signalTestAux", but registry expected "signalTestItem"');

    const brokenLive = getDefaultLiveRegistry();
    brokenLive.endpointCls.set("signalTestItem", RegistryEndpoint);
    expect(() => FetchSerializer.serializeRegistry(brokenLive)).toThrow(
      'No slice found for service signal "signalTestItem"',
    );
  });

  test("carries the registrant on the serialized signal and chains it when a later scope extends it", async () => {
    const { FetchClient } = await import("akanjs/fetch");
    const LibEndpoint = endpoint(ServiceModel.from(SignalTestAuxService), (builder) => ({
      ping: builder.query(String).exec(() => "pong"),
    }));
    const AppEndpoint = endpoint(ServiceModel.from(SignalTestAuxService), (builder) => ({
      pong: builder.query(String).exec(() => "ping"),
    }));
    const LibInternal = internal(ServiceModel.from(SignalTestAuxService), () => ({}));
    const register = (Endpoint: typeof LibEndpoint, origin: string) =>
      SignalRegistry.registerService(
        "signalTestAux" as const,
        LibInternal,
        Endpoint,
        serverSignal(Endpoint, LibInternal),
        origin,
      );
    const lib = register(LibEndpoint, "shared");
    const app = register(AppEndpoint as unknown as typeof LibEndpoint, "shop");

    expect(lib.serializedSignal.origin).toEqual(["shared"]);
    const merged = FetchClient.from(lib, app).serializedSignal.signalTestAux;
    expect(merged?.origin).toEqual(["shared", "shop"]);
    expect(Object.keys(merged?.endpoint ?? {}).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))).toEqual(["ping", "pong"]);
  });

  test("serverSignal exposes only pubsub endpoints and process internals", () => {
    class ServerEndpoint extends endpoint(signalTestServiceModel, (builder) => ({
      queryItem: builder.query(String).exec(() => "query"),
      publishItem: builder
        .pubsub(String)
        .room("roomId", String)
        .exec(() => undefined),
    })) {}
    class ServerInternal extends internal(signalTestServiceModel, (builder) => ({
      hourly: builder.cron("* * * * *").exec(() => undefined),
      queueItem: builder.process(Boolean).exec(() => true),
    })) {}
    class SignalRef extends serverSignal(ServerEndpoint, ServerInternal) {}

    expect(Object.keys(SignalRef[ENDPOINT_META])).toEqual(["publishItem"]);
    expect(Object.keys(SignalRef[INTERNAL_META])).toEqual(["queueItem"]);
    expect((SignalRef[INJECT_META] as unknown as Record<string, { type: string }>).queue?.type).toBe("plug");
  });
});

describe("SignalContext execution", () => {
  test("names the caller on a context-mode trace and times no stage", async () => {
    const endpointInfo = buildEndpoint.query(String, { guards: [TestAdmin as GuardCls] }).exec(() => "ok");
    const request = Object.assign(makeHttpRequest(), { account: { id: "u1" } }) as unknown as Bun.BunRequest;
    const context = makeSignalContext({ endpointInfo, request });

    await context.init();
    await context.exec();

    expect(context.trace?.mode).toBe("context");
    expect(context.trace?.attrs).toMatchObject({ userId: "u1" });
    expect(context.trace?.spans).toEqual([]);
  });

  test("parses HTTP params, query arrays, nullable search args, and JSON body", async () => {
    const endpointInfo = buildEndpoint
      .mutation(String, { guards: [Public] })
      .param("id", ID)
      .search("ids", [ID])
      .search("maybe", String)
      .body("title", String)
      .exec((id, ids, maybe, title) => `${id}:${(ids ?? []).join(",")}:${maybe ?? "none"}:${title}`);
    const context = makeSignalContext({
      endpointInfo,
      request: makeHttpRequest({
        url: "http://localhost/update?ids=abcdefabcdefabcdefabcdef&ids=bbbbbbbbbbbbbbbbbbbbbbbb",
        params: { id: "1234567890abcdef12345678" },
        body: { title: "Hello" },
      }),
    });

    await context.init();
    const response = (await context.exec()) as Response;

    expect(context.args).toEqual([
      "1234567890abcdef12345678",
      ["abcdefabcdefabcdefabcdef", "bbbbbbbbbbbbbbbbbbbbbbbb"],
      null,
      "Hello",
    ]);
    expect(await response.json()).toBe(
      "1234567890abcdef12345678:abcdefabcdefabcdefabcdef,bbbbbbbbbbbbbbbbbbbbbbbb:none:Hello",
    );
  });

  test("parses boolean search args sent as query text", async () => {
    const endpointInfo = buildEndpoint
      .query(String, { guards: [Public] })
      .search("archived", Boolean)
      .exec((archived) => `archived:${String(archived)}`);
    const context = makeSignalContext({
      endpointInfo,
      request: makeHttpRequest({ url: "http://localhost/items?archived=true" }),
    });

    await context.init();
    const response = (await context.exec()) as Response;

    expect(context.args).toEqual([true]);
    expect(await response.json()).toBe("archived:true");
  });

  test("parses an Any search arg as the JSON the query string carries", async () => {
    const endpointInfo = buildEndpoint
      .query(String, { guards: [Public] })
      .search("args", Any)
      .exec((args) => JSON.stringify(args));
    const contextOf = (url: string) => makeSignalContext({ endpointInfo, request: makeHttpRequest({ url }) });

    const context = contextOf(`http://localhost/items?args=${encodeURIComponent('["Alpha",7]')}`);
    await context.init();
    expect(context.args).toEqual([["Alpha", 7]]);
    expect(await ((await context.exec()) as Response).json()).toBe('["Alpha",7]');

    const empty = contextOf("http://localhost/items");
    await empty.init();
    expect(empty.args).toEqual([null]);

    const malformed = contextOf("http://localhost/items?args=not-json");
    await malformed.init();
    // Parsed inside `exec`, after the account guards; `SignalContext.try` wraps both, so a bad value answers 400.
    await expect(malformed.exec()).rejects.toMatchObject({ message: 'Invalid JSON in "args"', statusCode: 400 });
  });

  test("parses websocket message and pubsub room args", async () => {
    const messageInfo = buildEndpoint
      .message(String, { guards: [Public] })
      .msg("text", String)
      .with(Ws)
      .exec((text, ws) => `${text}:${ws.subscribe}`);
    const pubsubInfo = buildEndpoint
      .pubsub(String, { guards: [Public] })
      .room("roomId", String)
      .exec(() => undefined);
    const wsReq = {
      ws: { id: "ws-1", data: { socketId: "socket-1" } },
      data: ["hello"],
      eventType: "message",
    } as never;
    const messageContext = new SignalContext("messageKey", wsReq, {
      endpointInfo: messageInfo,
      adaptor: new (adapt("signalTestWsAdaptor"))(),
      registry: getDefaultInjectRegistry(),
      env: {} as never,
      live: getDefaultLiveRegistry(),
      middleware: new Map(),
    });
    const pubsubContext = new SignalContext(
      "roomKey",
      { ws: { id: "ws-2", data: { socketId: "socket-2" } }, data: ["room-1"], eventType: "subscribe" } as never,
      {
        endpointInfo: pubsubInfo,
        adaptor: new (adapt("signalTestPubsubAdaptor"))(),
        registry: getDefaultInjectRegistry(),
        env: {} as never,
        live: getDefaultLiveRegistry(),
        middleware: new Map(),
      },
    );

    await messageContext.init();
    await pubsubContext.init();

    expect(messageContext.args).toEqual(["hello"]);
    expect(messageContext.internalArgs).toEqual([]);
    expect(pubsubContext.args).toEqual(["room-1"]);
    expect(pubsubContext.getRoomId("roomKey")).toBe("roomKey-room%2D1");
    expect(pubsubContext.getRequestRoomId("roomKey")).toBe("roomKey-room-1");
  });

  test("hands a message handler the socket id minted at the handshake", async () => {
    const endpointInfo = buildEndpoint
      .message(String, { guards: [Public] })
      .msg("text", String)
      .with(Ws)
      .exec((text, ws) => `${text}:${ws.socketId}`);
    const context = new SignalContext(
      "messageKey",
      { ws: { data: { socketId: "socket-1" } }, data: ["hello"], eventType: "message" } as never,
      {
        endpointInfo,
        adaptor: new (adapt("signalTestWsSocketIdAdaptor"))(),
        registry: getDefaultInjectRegistry(),
        env: {} as never,
        live: getDefaultLiveRegistry(),
        middleware: new Map(),
      },
    );

    await context.init();
    const result = (await context.exec()) as unknown as string;

    expect(result).toBe("hello:socket-1");
  });

  test("registers ws cleanup through the detached on/off the Ws arg hands out", async () => {
    const cleaned: string[] = [];
    const endpointInfo = buildEndpoint
      .pubsub(String, { guards: [Public] })
      .room("roomId", String)
      .with(Ws)
      .exec((roomId, ws) => {
        const remove = () => {
          cleaned.push(`removed:${roomId as string}`);
        };
        ws.on("disconnect", remove);
        ws.on("unsubscribe", remove);
        ws.off("unsubscribe", remove);
      });
    const context = new SignalContext(
      "roomKey",
      { ws: { data: { socketId: "socket-1" } }, data: ["room-1"], eventType: "subscribe" } as never,
      {
        endpointInfo,
        adaptor: new (adapt("signalTestWsLifecycleAdaptor"))(),
        registry: getDefaultInjectRegistry(),
        env: {} as never,
        live: getDefaultLiveRegistry(),
        middleware: new Map(),
      },
    );

    await context.init();
    await context.exec();

    const wsCtx = context.getWebSocketContext();
    expect(wsCtx.onDisconnect.size).toBe(1);
    expect(wsCtx.onUnsubscribe.size).toBe(0);
    for (const handler of wsCtx.onDisconnect) await handler();
    expect(cleaned).toEqual(["removed:room-1"]);
  });

  test("runs guards, internal args, and middleware in order", async () => {
    signalTestOrder = [];
    const endpointInfo = buildEndpoint
      .query(String, { guards: [Public], middlewares: [EndpointMiddleware] })
      .with(TestInternalArg)
      .exec((internalValue) => {
        signalTestOrder.push(`exec:${internalValue}`);
        return internalValue;
      });
    const context = makeSignalContext({
      endpointInfo,
      middlewareMap: new Map([["global", GlobalMiddleware]]),
    });

    await context.init();
    const response = (await context.exec()) as Response;

    expect(await response.json()).toBe("internal-value");
    expect(signalTestOrder).toEqual([
      "global:before",
      "endpoint:before",
      "exec:internal-value",
      "endpoint:after",
      "global:after",
    ]);
  });

  test("bounds an endpoint that declared a timeout, and stands aside for one that did not", async () => {
    const slowExec = async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      return "late";
    };
    const boundedInfo = buildEndpoint.query(String, { guards: [Public], timeout: 5 }).exec(slowExec);
    const unboundedInfo = buildEndpoint.query(String, { guards: [Public] }).exec(slowExec);
    const adaptor = new (adapt("signalTestTimeoutAdaptor"))();
    const middlewareMap = new Map([["timeout", Timeout]]) as never;

    const bounded = (await SignalContext.try(adaptor, boundedInfo, "bounded", async () => {
      const context = makeSignalContext({ endpointInfo: boundedInfo, adaptor, middlewareMap });
      await context.init();
      return (await context.exec()) as Response;
    })) as Response;
    const unboundedContext = makeSignalContext({ endpointInfo: unboundedInfo, adaptor, middlewareMap });
    await unboundedContext.init();
    const unbounded = (await unboundedContext.exec()) as Response;

    expect(bounded.status).toBe(504);
    expect(await bounded.json()).toMatchObject({ error: "base.error.gatewayTimeout", statusCode: 504 });
    expect(await unbounded.json()).toBe("late");
  });

  test("clears the deadline of a call that answered in time", async () => {
    const info = buildEndpoint.query(String, { guards: [Public], timeout: 60_000 }).exec(() => "ok");
    const context = makeSignalContext({
      endpointInfo: info,
      middlewareMap: new Map([["timeout", Timeout]]) as never,
    });
    const originalClearTimeout = globalThis.clearTimeout;
    let cleared = 0;
    globalThis.clearTimeout = ((id?: number | Timer) => {
      cleared++;
      originalClearTimeout(id);
    }) as typeof clearTimeout;

    try {
      await context.init();
      expect(await ((await context.exec()) as Response).json()).toBe("ok");
    } finally {
      globalThis.clearTimeout = originalClearTimeout;
    }
    expect(cleared).toBeGreaterThan(0);
  });

  test("serves a declared cache only after the guards admitted a caller the middleware resolved", async () => {
    let runs = 0;
    let passes = 0;
    class SignedInOnly implements Guard {
      static name = "SignedInOnly";
      static scope: GuardScope = "account";
      canPass(context: SignalContext) {
        passes++;
        return context.get<{ id?: string }>("account")?.id === "user-1";
      }
    }
    class ResolveAccount extends middleware("signalTestResolveAccount") {
      override async use() {
        return async (context: SignalContext, next: () => Promise<unknown>) => {
          Object.assign(context.getHttpContext().req, { account: { id: "user-1" } });
          return await next();
        };
      }
    }
    const info = buildEndpoint.query(String, { guards: [SignedInOnly], cache: 60_000 }).exec(() => {
      runs++;
      return `run-${runs}`;
    });
    const adaptor = new (adapt("signalTestCacheAdaptor"))();
    const cache = new FakeCacheAdaptor();
    const call = async (middlewareMap: Map<string, typeof GlobalMiddleware>) =>
      (await SignalContext.try(adaptor, info, "cached", async () => {
        const context = makeSignalContext({
          endpointInfo: info,
          adaptor,
          middlewareMap,
          registry: makeCacheRegistry(cache),
        });
        await context.init();
        return (await context.exec()) as Response;
      })) as Response;
    const signedIn = new Map([["resolveAccount", ResolveAccount]]) as never;

    expect(await (await call(signedIn)).json()).toBe("run-1");
    expect(await (await call(signedIn)).json()).toBe("run-1");
    expect((await call(new Map())).status).toBe(403);
    expect(runs).toBe(1);
    expect(passes).toBe(3);
  });

  const livesAboutADay = (expireAt: Dayjs | undefined) =>
    !!expireAt && Math.abs(expireAt.diff(dayjs()) - EndpointCacheKeys.generationTtlMs) < 60_000;

  test("caps a cached answer at the generation's one-day life, however long the endpoint's TTL", async () => {
    const info = buildEndpoint.query(String, { guards: [Public], cache: 7 * 86_400_000 }).exec(() => "week");
    const cache = new FakeCacheAdaptor();
    const context = makeSignalContext({ endpointInfo: info, registry: makeCacheRegistry(cache) });
    await context.init();
    await context.exec();

    const entries = [...cache.expiries].filter(([key]) => key.startsWith(`${EndpointCacheKeys.topic}:`));
    expect(entries).toHaveLength(1);
    expect(livesAboutADay(entries[0]?.[1])).toBe(true);
  });

  test("arguments that differ only in what a Map holds, or in bytes, are kept under a key each", async () => {
    const cache = new FakeCacheAdaptor();
    const keyOf = async (arg: unknown) => await EndpointCacheKeys.entryKey(cache, "contextKey", [arg]);
    const scopeOf = (name: string) => new SignalTestScope({ limits: new Map([[name, 1]]) });

    expect(await keyOf(scopeOf("mine"))).not.toBe(await keyOf(scopeOf("theirs")));
    expect(await keyOf(scopeOf("mine"))).toBe(await keyOf(scopeOf("mine")));
    expect(await keyOf(new Uint8Array([1, 2]))).not.toBe(await keyOf({ 0: 1, 1: 2 }));
    expect(await keyOf({ status: "active" })).toEndWith(':[{"status":"active"}]');
  });

  test("drops an endpoint's cached answers before the TTL: every one, or the one for given args", async () => {
    let runs = 0;
    let holdNext = false;
    let release = () => {};
    let started = () => {};
    const info = buildEndpoint
      .query(String, { guards: [Public], cache: 60_000 })
      .param("category", String)
      .exec(async (category) => {
        runs++;
        const answer = `${category}-${runs}`;
        if (holdNext) {
          holdNext = false;
          const held = new Promise<void>((resolve) => {
            release = resolve;
          });
          started();
          await held;
        }
        return answer;
      });
    const cache = new FakeCacheAdaptor();
    const control = controlOf(cache);
    const call = async (category: string) => {
      const context = makeSignalContext({
        endpointInfo: info,
        request: makeHttpRequest({ params: { category } }),
        registry: makeCacheRegistry(cache),
      });
      await context.init();
      return await ((await context.exec()) as Response).json();
    };

    expect(await call("news")).toBe("news-1");
    expect(await call("event")).toBe("event-2");
    expect(await call("news")).toBe("news-1");
    expect(livesAboutADay(cache.expiries.get("cacheGeneration:contextKey"))).toBe(true);

    expect(await control.invalidate("contextKey", ["news"])).toBe(true);
    expect(await call("news")).toBe("news-3");
    expect(await call("event")).toBe("event-2");

    expect(await control.invalidate("contextKey")).toBe(true);
    expect(await call("news")).toBe("news-4");
    expect(await call("event")).toBe("event-5");

    holdNext = true;
    const handlerStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    const inFlight = call("sports");
    await handlerStarted;
    await control.invalidate("contextKey");
    release();
    expect(await inFlight).toBe("sports-6");
    expect(await call("sports")).toBe("sports-7");

    for (const key of cache.store.keys()) if (key.startsWith("cacheGeneration:")) cache.store.delete(key);
    expect(await call("news")).toBe("news-8");

    expect(await control.invalidate("noSuchEndpoint")).toBe(true);
    expect(livesAboutADay(cache.expiries.get("cacheGeneration:noSuchEndpoint"))).toBe(true);

    const broken = controlOf({
      set: async () => {
        throw new Error("cache down");
      },
    });
    expect(await broken.invalidate("contextKey")).toBe(false);
  });

  describe("endpoint cache single-flight", () => {
    const heldQuery = (timeout = 60_000) => {
      const held = { runs: 0, failing: false, gates: [] as Array<() => void> };
      const info = buildEndpoint
        .query(String, { guards: [Public], cache: 60_000, timeout })
        .param("category", String)
        .exec(async (category) => {
          const run = ++held.runs;
          await new Promise<void>((resolve) => held.gates.push(resolve));
          if (held.failing) throw new Exception.BadRequest("held run failed");
          return `${category}-${run}`;
        });
      const cache = new FakeCacheAdaptor();
      const control = controlOf(cache);
      const call = async (category: string, option: { headers?: Record<string, string>; timeout?: boolean } = {}) => {
        const context = makeSignalContext({
          endpointInfo: info,
          request: makeHttpRequest({ params: { category }, headers: option.headers }),
          registry: makeCacheRegistry(cache),
          middlewareMap: new Map(option.timeout ? [["timeout", Timeout]] : []) as never,
        });
        await context.init();
        return (await context.exec()) as Response;
      };
      const started = async (count: number) => {
        while (held.gates.length < count) await new Promise((resolve) => setTimeout(resolve, 0));
      };
      const release = (index: number) => held.gates[index]?.();
      const entries = () => [...cache.store.keys()].filter((key) => key.startsWith(`${EndpointCacheKeys.topic}:`));
      return { held, info, cache, control, call, started, release, entries };
    };

    test("runs the endpoint once for concurrent misses of one key, and answers every caller", async () => {
      const { held, call, started, release, entries } = heldQuery();
      const calls = Array.from({ length: 8 }, () => call("news"));
      await started(1);
      await new Promise((resolve) => setTimeout(resolve, 10));
      release(0);
      const bodies = await Promise.all((await Promise.all(calls)).map((response) => response.json()));

      expect(held.runs).toBe(1);
      expect(bodies).toEqual(Array.from({ length: 8 }, () => "news-1"));
      expect(entries()).toHaveLength(1);
      expect(await (await call("news")).json()).toBe("news-1");
      expect(held.runs).toBe(1);
    });

    test("never shares a run between callers whose arguments differ", async () => {
      const { held, call, started, release } = heldQuery();
      const news = call("news");
      const events = call("events");
      await started(2);
      release(1);
      release(0);

      expect(held.runs).toBe(2);
      expect(await (await news).json()).toBe("news-1");
      expect(await (await events).json()).toBe("events-2");
    });

    test("refuses a guarded caller that arrives while a run is in flight, rather than handing it the shared one", async () => {
      class NeedsPass implements Guard {
        static name = "NeedsPass";
        static scope: GuardScope = "account";
        canPass(context: SignalContext) {
          return context.getHttpContext().req.headers.get("x-pass") === "yes";
        }
      }
      let runs = 0;
      const gates: Array<() => void> = [];
      const info = buildEndpoint.query(String, { guards: [NeedsPass], cache: 60_000 }).exec(async () => {
        runs++;
        await new Promise<void>((resolve) => gates.push(resolve));
        return "secret";
      });
      const cache = new FakeCacheAdaptor();
      const call = async (headers: Record<string, string>) => {
        const context = makeSignalContext({
          endpointInfo: info,
          request: makeHttpRequest({ headers }),
          registry: makeCacheRegistry(cache),
        });
        await context.init();
        return (await SignalContext.try(
          context.adaptor,
          info,
          "guarded",
          async () => (await context.exec()) as Response,
        )) as Response;
      };

      const admitted = call({ "x-pass": "yes" });
      while (gates.length < 1) await new Promise((resolve) => setTimeout(resolve, 0));
      const refused = await call({});
      gates[0]?.();

      expect(refused.status).toBe(403);
      expect(await (await admitted).json()).toBe("secret");
      expect(runs).toBe(1);
    });

    test("caches no failure, rejects every waiter of the failed run, and runs again on the next call", async () => {
      const { held, call, started, release, entries } = heldQuery();
      held.failing = true;
      const waiters = [call("news"), call("news"), call("news")].map((pending) =>
        pending.then(
          () => "answered",
          () => "rejected",
        ),
      );
      await started(1);
      await new Promise((resolve) => setTimeout(resolve, 10));
      release(0);

      expect(await Promise.all(waiters)).toEqual(["rejected", "rejected", "rejected"]);
      expect(held.runs).toBe(1);
      expect(entries()).toHaveLength(0);

      held.failing = false;
      const retry = call("news");
      await started(2);
      release(1);
      expect(await (await retry).json()).toBe("news-2");
      expect(held.runs).toBe(2);
    });

    test("drops the in-flight entry when the run settles, so a cleared cache runs the endpoint again", async () => {
      const { held, cache, call, started, release } = heldQuery();
      const first = call("news");
      await started(1);
      release(0);
      expect(await (await first).json()).toBe("news-1");

      for (const key of [...cache.store.keys()])
        if (key.startsWith(`${EndpointCacheKeys.topic}:`)) cache.store.delete(key);
      const second = call("news");
      await started(2);
      release(1);
      expect(await (await second).json()).toBe("news-2");
      expect(held.runs).toBe(2);
    });

    test("keeps the shared run going for the callers still waiting when one caller's request gave up", async () => {
      const { held, call, started, release } = heldQuery(40);
      const impatient = call("news", { timeout: true }).then(
        (response) => response.status,
        () => "rejected",
      );
      await started(1);
      const patient = call("news");
      expect(await impatient).not.toBe(200);
      release(0);

      expect(held.runs).toBe(1);
      expect(await (await patient).json()).toBe("news-1");
    });

    test("gives every caller its own copy of the answer, so a middleware that edits it reaches no other caller", async () => {
      class PushWho extends middleware("signalTestPushWho") {
        override async use() {
          return async (context: SignalContext, next: () => Promise<unknown>) => {
            const answer = (await next()) as string[];
            answer.push(context.getHttpContext().req.headers.get("x-who") ?? "nobody");
            return answer;
          };
        }
      }
      const gates: Array<() => void> = [];
      let runs = 0;
      const info = buildEndpoint.query([String], { guards: [Public], cache: 60_000 }).exec(async () => {
        runs++;
        await new Promise<void>((resolve) => gates.push(resolve));
        return ["base"];
      });
      const cache = new FakeCacheAdaptor();
      const call = async (who: string) => {
        const context = makeSignalContext({
          endpointInfo: info,
          request: makeHttpRequest({ headers: { "x-who": who } }),
          registry: makeCacheRegistry(cache),
          middlewareMap: new Map([["pushWho", PushWho]]) as never,
        });
        await context.init();
        return (await context.exec()) as Response;
      };

      const alice = call("alice");
      while (gates.length < 1) await new Promise((resolve) => setTimeout(resolve, 0));
      const bob = call("bob");
      await new Promise((resolve) => setTimeout(resolve, 10));
      gates[0]?.();

      expect(await (await alice).json()).toEqual(["base", "alice"]);
      expect(await (await bob).json()).toEqual(["base", "bob"]);
      expect(await (await call("carol")).json()).toEqual(["base", "carol"]);
      expect(runs).toBe(1);
    });

    test("gives every caller its own parent to a resolveField that writes to it", async () => {
      class MutatingInternal extends internal(signalTestServiceModel, (builder) => ({
        summary: builder.resolveField(String).exec((parent) => {
          const row = parent as unknown as { title: string };
          row.title = `${row.title}!`;
          return row.title;
        }),
      })) {}
      const live = getDefaultLiveRegistry();
      live.internal.set("signalTestCachedInternal", new MutatingInternal() as unknown as Internal);
      const gates: Array<() => void> = [];
      const info = buildEndpoint.query([SignalTestCachedFull], { guards: [Public], cache: 60_000 }).exec(async () => {
        await new Promise<void>((resolve) => gates.push(resolve));
        return [
          new SignalTestCachedFull().set({
            title: "t",
            counts: new Map(),
            openedAt: dayjs("2026-10-14T00:00:00.000Z"),
            nested: new SignalTestNested().set({ label: "n" }),
          }),
        ] as never;
      });
      const cache = new FakeCacheAdaptor();
      const call = async () => {
        const context = makeSignalContext({ endpointInfo: info, live, registry: makeCacheRegistry(cache) });
        await context.init();
        return (await context.exec()) as Response;
      };

      try {
        const first = call();
        while (gates.length < 1) await new Promise((resolve) => setTimeout(resolve, 0));
        const second = call();
        await new Promise((resolve) => setTimeout(resolve, 10));
        gates[0]?.();
        const summaries = await Promise.all(
          [await first, await second].map(
            async (response) => ((await response.json()) as { summary: string }[])[0]?.summary,
          ),
        );
        expect(summaries).toEqual(["t!", "t!"]);
      } finally {
        live.internal.delete("signalTestCachedInternal");
      }
    });

    test("stops joining a run older than the endpoint's timeout, and the abandoned run overwrites nothing", async () => {
      const { held, call, started, release, entries } = heldQuery(20);
      const first = await call("news", { timeout: true }).then(
        (response) => response.status,
        () => "rejected",
      );
      expect(first).not.toBe(200);
      await new Promise((resolve) => setTimeout(resolve, 30));
      const second = call("news");
      await started(2);
      expect(held.runs).toBe(2);

      release(0);
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(entries()).toHaveLength(0);
      release(1);
      expect(await (await second).json()).toBe("news-2");
      expect(entries()).toHaveLength(1);
      expect(await (await call("news")).json()).toBe("news-2");
      expect(held.runs).toBe(2);
    });

    test("stops joining a run older than the fixed cap when the endpoint declares no timeout", async () => {
      const { held, call, started, release } = heldQuery(0);
      const realNow = performance.now.bind(performance);
      const first = call("news");
      await started(1);
      const clock = spyOn(performance, "now").mockImplementation(() => realNow() + 61_000);
      try {
        const second = call("news");
        await started(2);
        expect(held.runs).toBe(2);
        release(1);
        expect(await (await second).json()).toBe("news-2");
      } finally {
        clock.mockRestore();
      }
      release(0);
      expect(await (await first).json()).toBe("news-1");
    });

    for (const scope of ["the args", "the whole endpoint"]) {
      test(`neither joins nor lets a run that began before an invalidation of ${scope} write over it`, async () => {
        const { held, control, call, started, release } = heldQuery();
        const before = call("news");
        await started(1);

        expect(await control.invalidate("contextKey", scope === "the args" ? ["news"] : undefined)).toBe(true);
        const after = call("news");
        await started(2);
        expect(held.runs).toBe(2);

        release(1);
        expect(await (await after).json()).toBe("news-2");
        release(0);
        expect(await (await before).json()).toBe("news-1");
        expect(await (await call("news")).json()).toBe("news-2");
        expect(held.runs).toBe(2);
      });
    }
  });

  test("refuses a cache on a mutation and on a query that takes an internal argument", async () => {
    let mutations = 0;
    const mutationInfo = buildEndpoint.mutation(String, { guards: [Public], cache: 60_000 }).exec(() => {
      mutations++;
      return `mutation-${mutations}`;
    });
    const perCallerInfo = buildEndpoint
      .query(String, { guards: [Public], cache: 60_000 })
      .with(TestInternalArg)
      .exec((internalValue) => internalValue);
    const cache = new FakeCacheAdaptor();
    const call = async (endpointInfo: EndpointInfo) => {
      const context = makeSignalContext({
        endpointInfo,
        request: makeHttpRequest({ body: {} }),
        registry: makeCacheRegistry(cache),
      });
      await context.init();
      return await ((await context.exec()) as Response).json();
    };

    expect(await call(mutationInfo)).toBe("mutation-1");
    expect(await call(mutationInfo)).toBe("mutation-2");
    expect(await call(perCallerInfo)).toBe("internal-value");
    expect(cache.store.size).toBe(0);
  });

  test("answers a cache hit exactly as the miss that filled it, resolving fields from the same model", async () => {
    let runs = 0;
    const parents: unknown[] = [];
    class CachedInternal extends internal(signalTestServiceModel, (builder) => ({
      summary: builder.resolveField(String).exec((parent) => {
        parents.push(parent);
        return (parent as unknown as InstanceType<typeof SignalTestCachedFull>).label();
      }),
    })) {}
    const live = getDefaultLiveRegistry();
    live.internal.set("signalTestCachedInternal", new CachedInternal() as unknown as Internal);
    const make = (title: string, views: number) =>
      new SignalTestCachedFull().set({
        title,
        counts: new Map([["views", views]]),
        openedAt: dayjs("2026-10-14T00:00:00.000Z"),
        nested: new SignalTestNested().set({ label: `nested:${title}` }),
        memo: "server-only",
      });
    const listInfo = buildEndpoint.query([SignalTestCachedFull], { guards: [Public], cache: 60_000 }).exec(() => {
      runs++;
      return [make("first", 3), make("second", 0)] as never;
    });
    const bytesInfo = buildEndpoint.query(Binary, { guards: [Public], cache: 60_000 }).exec(() => {
      runs++;
      return new Uint8Array([0, 1, 254, 255]);
    });
    const adaptor = new (adapt("signalTestCacheRoundTripAdaptor"))();
    const call = async (endpointInfo: EndpointInfo, cache: FakeCacheAdaptor) =>
      (await SignalContext.try(adaptor, endpointInfo, "cached", async () => {
        const context = makeSignalContext({ endpointInfo, adaptor, live, registry: makeCacheRegistry(cache) });
        await context.init();
        return (await context.exec()) as Response;
      })) as Response;
    const listCache = new FakeCacheAdaptor();
    const bytesCache = new FakeCacheAdaptor();

    const miss = await call(listInfo, listCache);
    const hit = await call(listInfo, listCache);
    expect(hit.status).toBe(200);
    const missBody = (await miss.json()) as Record<string, unknown>[];
    expect(await hit.json()).toEqual(missBody);
    expect(missBody[0]).toMatchObject({ counts: { views: 3 }, summary: "first@2026-10-14#3", memo: null });
    expect(parents).toHaveLength(4);
    for (const parent of parents) expect(parent).toBeInstanceOf(SignalTestCachedFull);
    const hitParent = parents[2] as unknown as InstanceType<typeof SignalTestCachedFull>;
    expect(hitParent.label()).toBe("first@2026-10-14#3");
    expect(hitParent.nested).toBeInstanceOf(SignalTestNested);
    expect(hitParent.memo).toBe("server-only");

    const bytesMiss = await (await call(bytesInfo, bytesCache)).json();
    expect(await (await call(bytesInfo, bytesCache)).json()).toEqual(bytesMiss);
    expect(bytesMiss).toBe("AAH+/w==");
    expect(runs).toBe(2);
  });

  test("resolves a cache hit's relations as the miss that filled it did, inside embedded scalars too", async () => {
    let runs = 0;
    const savedAt = dayjs("2026-10-14T00:00:00.000Z");
    const [relA, relB] = ["651000000000000000000001", "651000000000000000000002"];
    const live = getDefaultLiveRegistry();
    live.service.set("signalTestRelated", {
      __load: async (id: string) =>
        id === relA || id === relB
          ? { toJSON: () => ({ id, title: `related:${id}`, createdAt: savedAt, updatedAt: savedAt }) }
          : null,
    } as unknown as Service);
    class SignalTestHolderDoc extends by(SignalTestHolderFull) {}
    const docOf = (fields: Record<string, unknown>) =>
      Object.assign(Object.create(SignalTestHolderDoc.prototype) as object, {
        createdAt: savedAt,
        updatedAt: savedAt,
        removedAt: null,
        ...fields,
      });
    const info = buildEndpoint.query([SignalTestHolderFull], { guards: [Public], cache: 60_000 }).exec(() => {
      runs++;
      return [
        docOf({
          id: "650000000000000000000001",
          label: "every",
          related: relA,
          relateds: [relA, relB],
          optionalRelateds: [relB],
          requiredRelated: relB,
          attachment: { label: "cover", related: relA },
          attachments: [{ label: "page", related: relB }],
        }),
        docOf({
          id: "650000000000000000000002",
          label: "bare",
          related: null,
          relateds: [],
          requiredRelated: relA,
          attachments: [],
        }),
      ] as never;
    });
    const adaptor = new (adapt("signalTestCachedRelationAdaptor"))();
    const cache = new FakeCacheAdaptor();
    const call = async () =>
      (await SignalContext.try(adaptor, info, "cachedHolders", async () => {
        const context = makeSignalContext({ endpointInfo: info, adaptor, live, registry: makeCacheRegistry(cache) });
        await context.init();
        return (await context.exec()) as Response;
      })) as Response;
    const relatedOf = (id: string) => ({ id, title: `related:${id}` });

    const missBody = await (await call()).json();
    const hit = await call();
    expect(hit.status).toBe(200);
    expect(await hit.json()).toEqual(missBody);
    expect(runs).toBe(1);
    expect(missBody).toMatchObject([
      {
        related: relatedOf(relA),
        relateds: [relatedOf(relA), relatedOf(relB)],
        optionalRelateds: [relatedOf(relB)],
        requiredRelated: relatedOf(relB),
        attachment: { label: "cover", related: relatedOf(relA) },
        attachments: [{ label: "page", related: relatedOf(relB) }],
      },
      { related: null, relateds: [], optionalRelateds: null, requiredRelated: relatedOf(relA), attachment: null },
    ]);
  });

  test("runs a mutation once per Idempotency-Key and its caller, and refuses a repeat while the first still runs", async () => {
    let runs = 0;
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let hold = false;
    const info = buildEndpoint.mutation(String, { guards: [Public] }).exec(async () => {
      runs++;
      const run = runs;
      if (hold) await held;
      return `run-${run}`;
    });
    const cache = new FakeCacheAdaptor();
    const adaptor = new (adapt("signalTestIdempotencyAdaptor"))();
    const call = async (headers: Record<string, string>) =>
      (await SignalContext.try(adaptor, info, "idempotent", async () => {
        const context = makeSignalContext({
          endpointInfo: info,
          adaptor,
          request: makeHttpRequest({ body: {}, headers }),
          registry: makeCacheRegistry(cache),
        });
        await context.init();
        return (await context.exec()) as Response;
      })) as Response;
    const device = { authorization: "Bearer device-a", "idempotency-key": "ack-1" };

    expect(await (await call(device)).json()).toBe("run-1");
    expect(await (await call(device)).json()).toBe("run-1");
    expect(await (await call({ ...device, authorization: "Bearer device-b" })).json()).toBe("run-2");
    expect(await (await call({ authorization: "Bearer device-a" })).json()).toBe("run-3");

    hold = true;
    const first = call({ ...device, "idempotency-key": "ack-2" });
    await Bun.sleep(5);
    const repeat = await call({ ...device, "idempotency-key": "ack-2" });
    expect(repeat.status).toBe(409);
    expect(await repeat.json()).toMatchObject({ error: "base.error.idempotencyInFlight" });
    release();
    expect(await (await first).json()).toBe("run-4");
    expect(runs).toBe(4);
  });

  test("lets a mutation that failed run again under the same Idempotency-Key", async () => {
    let runs = 0;
    const info = buildEndpoint.mutation(String, { guards: [Public] }).exec(() => {
      runs++;
      if (runs === 1) throw new Exception.BadRequest("first run fails");
      return "second";
    });
    const cache = new FakeCacheAdaptor();
    const adaptor = new (adapt("signalTestIdempotencyRetryAdaptor"))();
    const call = async () =>
      (await SignalContext.try(adaptor, info, "idempotentRetry", async () => {
        const context = makeSignalContext({
          endpointInfo: info,
          adaptor,
          request: makeHttpRequest({
            body: {},
            headers: { authorization: "Bearer device-a", "idempotency-key": "retry-me" },
          }),
          registry: makeCacheRegistry(cache),
        });
        await context.init();
        return (await context.exec()) as Response;
      })) as Response;
    expect((await call()).status).toBe(400);
    expect(await (await call()).json()).toBe("second");
  });

  test("reads a multipart mutation's other fields back as a JSON body would carry them", async () => {
    let received: unknown[] = [];
    const info = buildEndpoint
      .mutation(Boolean, { guards: [Public], fileUpload: true })
      .body("file", [Upload])
      .body("capturedAt", Date)
      .body("count", Int)
      .body("label", String)
      .body("kioskId", ID)
      .body("tags", [String])
      .exec((...args: unknown[]) => {
        received = args;
        return true;
      });
    const capturedAt = dayjs("2026-10-11T03:00:00.000Z");
    const form = new FormData();
    form.append("file", new File([new Uint8Array([137, 80, 78, 71])], "shot.png"));
    form.append("capturedAt", JSON.stringify(capturedAt));
    form.append("count", "3");
    form.append("label", "123");
    form.append("kioskId", "64a0000000000000000000a1");
    form.append("tags", JSON.stringify(["a", "b"]));
    const request = {
      url: "http://localhost/api/addPcScreenshot",
      params: {},
      body: {},
      headers: new Headers({ "content-type": "multipart/form-data; boundary=x" }),
      formData: async () => form,
    } as unknown as Bun.BunRequest;
    const context = makeSignalContext({ endpointInfo: info, request });
    await context.init();
    await context.exec();

    const [files, date, count, label, id, tags] = received;
    expect((files as File[]).map((file) => file.name)).toEqual(["shot.png"]);
    expect(dayjs.isDayjs(date) && date.toISOString()).toBe("2026-10-11T03:00:00.000Z");
    expect([count, label, id, tags]).toEqual([3, "123", "64a0000000000000000000a1", ["a", "b"]]);
  });

  test("reads a multipart field named __proto__ as a field, never as the body's prototype", async () => {
    let received: unknown[] = [];
    const info = buildEndpoint
      .mutation(Boolean, { guards: [Public], fileUpload: true })
      .body("file", Upload)
      .body("name", String, { nullable: true })
      .exec((...args: unknown[]) => {
        received = args;
        return true;
      });
    const form = new FormData();
    form.append("file", new File([new Uint8Array([1])], "shot.png"));
    form.append("__proto__", new File([new Uint8Array([2])], "other.png"));
    const request = {
      url: "http://localhost/api/upload",
      params: {},
      body: {},
      headers: new Headers({ "content-type": "multipart/form-data; boundary=x" }),
      formData: async () => form,
    } as unknown as Bun.BunRequest;
    const context = makeSignalContext({ endpointInfo: info, request });
    await context.init();
    await context.exec();

    expect((received[0] as File).name).toBe("shot.png");
    expect(received[1]).toBeNull();
  });

  test("answers 400 to a JSON body that is not an object, or not JSON", async () => {
    const info = buildEndpoint
      .mutation(String, { guards: [Public] })
      .body("title", String)
      .exec((title) => title);
    const adaptor = new (adapt("signalTestBodyShapeAdaptor"))();
    const statusOf = async (json: () => Promise<unknown>) => {
      const request = {
        url: "http://localhost/api/title",
        params: {},
        body: {},
        headers: new Headers({ "content-type": "application/json" }),
        json,
      } as unknown as Bun.BunRequest;
      const response = await SignalContext.try(adaptor, info, "title", async () => {
        const context = makeSignalContext({ endpointInfo: info, request, adaptor });
        await context.init();
        return (await context.exec()) as Response;
      });
      return response?.status;
    };
    expect(await statusOf(async () => null)).toBe(400);
    expect(await statusOf(async () => ["title"])).toBe(400);
    expect(await statusOf(async () => "title")).toBe(400);
    expect(
      await statusOf(async () => {
        throw new SyntaxError("Unexpected end of JSON input");
      }),
    ).toBe(400);
    expect(await statusOf(async () => ({ title: "kept" }))).toBe(200);
  });

  test("reads no body for a caller its account guards refuse", async () => {
    const info = buildEndpoint
      .mutation(String, { guards: [TestDeny] })
      .body("title", String)
      .exec((title) => title);
    let bodyReads = 0;
    const request = {
      url: "http://localhost/api/title",
      params: {},
      body: {},
      headers: new Headers({ "content-type": "application/json" }),
      json: async () => {
        bodyReads += 1;
        return { title: "never read" };
      },
    } as unknown as Bun.BunRequest;
    const context = makeSignalContext({ endpointInfo: info, request });
    await context.init();
    await expect(context.exec()).rejects.toThrow("Access denied by guard: TestDeny");
    expect(bodyReads).toBe(0);
  });

  const bodyRequest = (url: string, params: Record<string, string>, json: () => Promise<unknown>) =>
    ({
      url,
      params,
      body: {},
      headers: new Headers({ "content-type": "application/json" }),
      json,
    }) as unknown as Bun.BunRequest;

  test("hands a middleware and an account guard a body mutation's param and search arguments before the body", async () => {
    let bodyReads = 0;
    const seen: unknown[] = [];
    class ReadsArgsGuard implements Guard {
      static name = "ReadsArgsGuard";
      static scope: GuardScope = "account";
      canPass(context: SignalContext) {
        seen.push(["guard", context.getArg("id"), context.getArg("mode"), context.getArg("title"), bodyReads]);
        return true;
      }
    }
    class ReadsArgsMiddleware extends middleware("readsArgs") {
      override async use() {
        return async (context: SignalContext, next: () => Promise<unknown>) => {
          seen.push(["middleware", [...context.args], bodyReads]);
          return await next();
        };
      }
    }
    const info = buildEndpoint
      .mutation(String, { guards: [ReadsArgsGuard] })
      .param("id", String)
      .search("mode", String)
      .body("title", String)
      .exec((id, mode, title) => `${id}:${mode}:${title}`);
    const request = bodyRequest("http://localhost/api/title/123?mode=draft", { id: "123" }, async () => {
      bodyReads += 1;
      return { title: "kept" };
    });
    const context = makeSignalContext({
      endpointInfo: info,
      request,
      middlewareMap: new Map([["readsArgs", ReadsArgsMiddleware]]) as never,
    });
    await context.init();

    expect(await ((await context.exec()) as Response).json()).toBe("123:draft:kept");
    expect(seen).toEqual([
      ["middleware", ["123", "draft", undefined], 0],
      ["guard", "123", "draft", undefined, 0],
    ]);
    expect(bodyReads).toBe(1);
  });

  test("keeps a deferred body's upload off a declared timeout's clock, and the handler on it", async () => {
    const adaptor = new (adapt("signalTestUploadTimeoutAdaptor"))();
    const statusOf = async (handlerMs: number) => {
      const info = buildEndpoint
        .mutation(String, { guards: [Public], timeout: 20 })
        .body("title", String)
        .exec(async (title) => {
          await Bun.sleep(handlerMs);
          return title;
        });
      const request = bodyRequest("http://localhost/api/title", {}, async () => {
        await Bun.sleep(60);
        return { title: "slow upload" };
      });
      const response = await SignalContext.try(adaptor, info, "upload", async () => {
        const context = makeSignalContext({
          endpointInfo: info,
          request,
          adaptor,
          middlewareMap: new Map([["timeout", Timeout]]) as never,
        });
        await context.init();
        return (await context.exec()) as Response;
      });
      return response?.status;
    };
    expect(await statusOf(0)).toBe(200);
    expect(await statusOf(60)).toBe(504);
  });

  test("answers a body that is not JSON 400 without an error line from the logging middleware", async () => {
    const info = buildEndpoint
      .mutation(String, { guards: [Public] })
      .body("title", String)
      .exec((title) => title);
    const adaptor = new (adapt("signalTestMalformedBodyAdaptor"))();
    const errors = spyOn(adaptor.logger, "error");
    const request = bodyRequest("http://localhost/api/title", {}, async () => {
      throw new SyntaxError("Unexpected end of JSON input");
    });
    const response = await SignalContext.try(adaptor, info, "title", async () => {
      const context = makeSignalContext({
        endpointInfo: info,
        request,
        adaptor,
        middlewareMap: new Map([["logging", Logging]]) as never,
      });
      await context.init();
      return (await context.exec()) as Response;
    });

    expect(response?.status).toBe(400);
    expect(errors).not.toHaveBeenCalled();
  });

  test("answers a multipart body that is broken or was cut short 400, and logs no crash for it", async () => {
    const info = buildEndpoint
      .mutation(Boolean, { guards: [Public] })
      .body("file", Upload)
      .exec(() => true);
    const adaptor = new (adapt("signalTestBrokenFormAdaptor"))();
    const sink = recordsNamed("signalTestBrokenFormAdaptor");
    const cut = new ReadableStream<Uint8Array>({
      start: (controller) => {
        controller.enqueue(new TextEncoder().encode('--form\r\nContent-Disposition: form-data; name="file"\r\n'));
        controller.error(new DOMException("The connection was closed.", "AbortError"));
      },
    });
    const statusOf = async (body: string | ReadableStream<Uint8Array>) => {
      const request = new Request("http://localhost/api/upload", {
        method: "POST",
        headers: { "content-type": "multipart/form-data; boundary=form" },
        body,
      });
      const response = await SignalContext.try(adaptor, info, "upload", async () => {
        const context = makeSignalContext({
          endpointInfo: info,
          request: request as never,
          adaptor,
          middlewareMap: new Map([["logging", Logging]]) as never,
        });
        await context.init();
        return (await context.exec()) as Response;
      });
      return response?.status;
    };
    try {
      expect(await statusOf("no form at all")).toBe(400);
      expect(await statusOf(cut)).toBe(400);
      expect(sink.records).toEqual([]);
    } finally {
      sink.remove();
    }
  });

  test("logs a coded failure as a crash only from 500 up, as one record with its type and stack", async () => {
    const info = buildEndpoint.query(String, { guards: [Public] }).exec(() => "unused");
    const adaptor = new (adapt("signalTestCodedFailureAdaptor"))();
    const sink = recordsNamed("signalTestCodedFailureAdaptor");
    const run = async (statusCode: number) =>
      await SignalContext.run(adaptor, info, "coded", "http", async () => {
        throw new AkanError("taken", "held by tenant-7\nsecond line", { statusCode });
      }).catch((error) => error);

    try {
      expect(SignalContext.wasReported(await run(409))).toBe(false);
      expect(sink.records).toEqual([]);

      expect(SignalContext.wasReported(await run(503))).toBe(true);
      expect(sink.records.length).toBe(1);
      expect(sink.records[0]).toMatchObject({ level: "error", message: "Error query-coded: held by tenant-7" });
      expect(sink.records[0]?.attrs).toMatchObject({ status: 503, type: "AkanError", code: "taken" });
      expect(String(sink.records[0]?.attrs?.stack)).toContain("held by tenant-7\nsecond line\n    at ");
    } finally {
      sink.remove();
    }
  });

  test("a 5xx under the canonical line is that one error record, with no second line from the endpoint", async () => {
    const info = buildEndpoint.query(String, { guards: [Public] }).exec(() => {
      throw new TypeError("driver broke");
    });
    const adaptor = new (adapt("signalTestCanonicalCrashAdaptor"))();
    const sink = recordsNamed("signalTestCanonicalCrashAdaptor", "Signal");
    setCanonicalLineMode("all");
    try {
      const response = await SignalContext.try(adaptor, info, "crash", async () => {
        const context = makeSignalContext({
          endpointInfo: info,
          adaptor,
          middlewareMap: new Map([["logging", Logging]]) as never,
        });
        await context.init();
        return (await context.exec()) as Response;
      });
      expect(response?.status).toBe(500);
      expect(sink.records.map((record) => [record.name, record.level])).toEqual([["Signal", "error"]]);
      expect(sink.records[0]?.attrs).toMatchObject({ status: 500, type: "TypeError", err: "driver broke" });
      expect(String(sink.records[0]?.attrs?.stack)).toContain("TypeError: driver broke");
    } finally {
      setCanonicalLineMode("off");
      sink.remove();
    }
  });

  test("logs an error the endpoint declared under 500 at debug, an undeclared one at warn, and a 5xx as an error", async () => {
    const adaptor = new (adapt("signalTestDeclaredErrorAdaptor"))();
    const sink = recordsNamed("signalTestDeclaredErrorAdaptor");
    const failureLines = () => sink.records.filter((record) => record.message.startsWith("Error "));
    const debugs = spyOn(adaptor.logger, "debug");
    const debugOn = spyOn(Logger, "shouldLog").mockReturnValue(true);
    const statusOf = async (statusCode: number, errorKey: string) => {
      const endpointInfo = buildEndpoint
        .query(String, { guards: [Public], errors: { 404: ["item.error.notFound"], 503: ["item.error.down"] } })
        .exec(() => {
          throw new Exception(statusCode, errorKey);
        });
      const response = await SignalContext.try(adaptor, endpointInfo, "declaredCall", async () => {
        const context = makeSignalContext({
          endpointInfo,
          adaptor,
          middlewareMap: new Map([["logging", Logging]]) as never,
        });
        await context.init();
        return (await context.exec()) as Response;
      });
      return response?.status;
    };

    try {
      expect(await statusOf(404, "item.error.notFound")).toBe(404);
      expect(failureLines()).toEqual([]);
      expect(debugs.mock.calls.some(([line]) => String(line).includes("item.error.notFound"))).toBe(true);

      await statusOf(404, "item.error.gone");
      await statusOf(400, "item.error.notFound");
      await statusOf(503, "item.error.down");
      expect(failureLines().map((record) => record.level)).toEqual(["warn", "warn", "error"]);
      expect(failureLines()[2]?.attrs).toMatchObject({ status: 503, type: "Exception" });
    } finally {
      sink.remove();
      debugOn.mockRestore();
    }
  });

  test("logs a by-id read missing its own id at debug, and a document its guard or handler loads besides at warn", async () => {
    const adaptor = new (adapt("signalTestByIdReadAdaptor"))();
    const errors = spyOn(adaptor.logger, "error");
    const warns = spyOn(adaptor.logger, "warn");
    const debugs = spyOn(adaptor.logger, "debug");
    const debugOn = spyOn(Logger, "shouldLog").mockReturnValue(true);
    const missing = (refName: string, id: string) =>
      new NoDocumentError(`No Document (${refName}): ${id}`, { lookup: { refName, id } });
    let ownerGone = false;
    class LoadsOwner implements Guard {
      static name = "LoadsOwner";
      static scope: GuardScope = "resource";
      canPass() {
        if (ownerGone) throw missing("user", "u1");
        return true;
      }
    }
    const readThrowing = (thrown: NoDocumentError) =>
      ByIdRead.mark(
        "item",
        buildEndpoint
          .query(String, { guards: [LoadsOwner as GuardCls] })
          .param("id", String)
          .exec(() => {
            throw thrown;
          }),
      );
    const loggedAs = async (endpointInfo: EndpointInfo) => {
      errors.mockClear();
      warns.mockClear();
      debugs.mockClear();
      const response = await SignalContext.try(adaptor, endpointInfo, "item", async () => {
        const context = makeSignalContext({
          endpointInfo,
          adaptor,
          middlewareMap: new Map([["logging", Logging]]) as never,
        });
        await context.init();
        return (await context.exec()) as Response;
      });
      expect(response?.status).toBe(404);
      if (errors.mock.calls.length) return "error";
      if (warns.mock.calls.some(([line]) => String(line).startsWith("Error "))) return "warn";
      return debugs.mock.calls.some(([line]) => String(line).startsWith("Error ")) ? "debug" : "unlogged";
    };

    try {
      expect(await loggedAs(readThrowing(missing("item", "123")))).toBe("debug");
      expect(await loggedAs(readThrowing(missing("user", "u1")))).toBe("warn");
      expect(await loggedAs(readThrowing(missing("item", "456")))).toBe("warn");
      ownerGone = true;
      expect(await loggedAs(readThrowing(missing("item", "123")))).toBe("warn");
    } finally {
      debugOn.mockRestore();
    }
  });

  test("writes no line above debug for a refused 429, forwarded or not, and names a logged failure's cause", async () => {
    const adaptor = new (adapt("signalTestRefusedFloodAdaptor"))();
    const errors = spyOn(adaptor.logger, "error");
    const warns = spyOn(adaptor.logger, "warn");
    const respond = async (thrown: Error) => {
      const info = buildEndpoint.query(String, { guards: [Public] }).exec(() => {
        throw thrown;
      });
      return await SignalContext.try(adaptor, info, "flood", async () => {
        const context = makeSignalContext({
          endpointInfo: info,
          adaptor,
          middlewareMap: new Map([["logging", Logging]]) as never,
        });
        await context.init();
        return (await context.exec()) as Response;
      });
    };

    const generalized = await respond(
      new AkanError("busy", "tenant-7 is over its budget", { statusCode: 429, data: { seconds: 2 } }),
    );
    expect(generalized?.status).toBe(429);
    expect(generalized?.headers.get("retry-after")).toBe("2");
    const forwarded = await respond(new Exception(429, "base.error.tooManyRequests", undefined, { seconds: 2 }));
    expect(forwarded?.headers.get("retry-after")).toBe("2");
    expect(errors).not.toHaveBeenCalled();
    expect(warns).not.toHaveBeenCalled();

    await respond(new AkanError("taken", "held", { statusCode: 409, cause: new Error("driver said x") }));
    expect(errors).not.toHaveBeenCalled();
    expect(warns).toHaveBeenCalledTimes(1);
    expect(String(warns.mock.calls[0]?.[0])).toContain("(cause: Error: driver said x)");
  });

  test("reports guard and internal argument failures through HTTP responses", async () => {
    const denyInfo = buildEndpoint.query(String, { guards: [TestDeny] }).exec(() => "blocked");
    const missingInternalInfo = buildEndpoint
      .query(String, { guards: [Public] })
      .with(MissingInternalArg)
      .exec(() => "missing");
    const denyAdaptor = new (adapt("signalTestDenyAdaptor"))();
    const denyResponse = await SignalContext.try(denyAdaptor, denyInfo, "deny", async () => {
      const context = makeSignalContext({ endpointInfo: denyInfo, adaptor: denyAdaptor });
      await context.init();
      return (await context.exec()) as Response;
    });
    const missingResponse = await SignalContext.try(denyAdaptor, missingInternalInfo, "missing", async () => {
      const context = makeSignalContext({ endpointInfo: missingInternalInfo, adaptor: denyAdaptor });
      await context.init();
      return (await context.exec()) as Response;
    });
    const nullableInfo = buildEndpoint
      .query(String, { guards: [Public] })
      .with(MissingInternalArg, { nullable: true })
      .exec((arg) => (arg === null ? "nullable" : "value"));
    const nullableContext = makeSignalContext({ endpointInfo: nullableInfo });

    await nullableContext.init();
    const nullableResponse = (await nullableContext.exec()) as Response;

    expect(denyResponse).toBeInstanceOf(Response);
    expect((denyResponse as Response).status).toBe(403);
    expect(await (denyResponse as Response).json()).toMatchObject({
      statusCode: 403,
      error: "Access denied by guard: TestDeny",
    });
    expect((missingResponse as Response).status).toBe(401);
    expect(await (missingResponse as Response).json()).toMatchObject({
      statusCode: 401,
      error: "Internal Argument MissingInternalArg is required",
    });
    expect(await nullableResponse.json()).toBe("nullable");
  });

  test("forwards a rethrown remote failure instead of generalizing it to a 500", async () => {
    // What `restoreRemoteError` hands a server process that calls another with `{ origin }` and rethrows.
    const remote = Object.assign(new Error("signalTest.error.applyTimeout"), {
      statusCode: 400,
      toJSON: () => ({ error: "signalTest.error.applyTimeout", statusCode: 400, data: { timeout: 3000 } }),
    });
    const endpointInfo = buildEndpoint.query(String, { guards: [Public] }).exec(() => {
      throw remote;
    });
    const adaptor = new (adapt("signalTestRemoteAdaptor"))();

    const response = (await SignalContext.try(adaptor, endpointInfo, "remote", async () => {
      const context = makeSignalContext({ endpointInfo, adaptor });
      await context.init();
      return (await context.exec()) as Response;
    })) as Response;

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: "signalTest.error.applyTimeout",
      statusCode: 400,
      data: { timeout: 3000 },
    });
  });

  test("answers null when a nullable endpoint returns nothing, and names an endpoint that may not", async () => {
    const run = async (endpointInfo: EndpointInfo) => {
      const adaptor = new (adapt("signalTestUndefinedAdaptor"))();
      return (await SignalContext.try(adaptor, endpointInfo, "finishTime", async () => {
        const context = makeSignalContext({ endpointInfo, adaptor });
        await context.init();
        return (await context.exec()) as Response;
      })) as Response;
    };
    const nullablePrimitive = await run(
      buildEndpoint.query(Date, { guards: [Public], nullable: true }).exec(() => undefined as never),
    );
    const nullableAny = await run(buildEndpoint.query(Any, { guards: [Public] }).exec(() => undefined as never));
    const required = await run(buildEndpoint.query(Date, { guards: [Public] }).exec(() => undefined as never));

    expect(nullablePrimitive.status).toBe(200);
    expect(await nullablePrimitive.json()).toBeNull();
    expect(nullableAny.status).toBe(200);
    expect(await nullableAny.json()).toBeNull();
    expect(required.status).toBe(500);
  });

  test("passes through raw Response results", async () => {
    const endpointInfo = buildEndpoint
      .query(Response as never, { guards: [Public] })
      .exec(() => Response.json({ ok: true }) as never);
    const context = makeSignalContext({ endpointInfo });

    await context.init();
    const response = (await context.exec()) as Response;

    expect(response).toBeInstanceOf(Response);
    expect(await response.json()).toEqual({ ok: true });
  });
});

describe("SignalContext guards", () => {
  let guardTrace: string[] = [];
  let guardContexts: SignalContext[] = [];

  const trackedGuard = (
    name: string,
    { canPass, mode, delayMs = 0 }: { canPass: boolean | "throw"; mode: "sync" | "async"; delayMs?: number },
  ): GuardCls => {
    class TrackedGuard implements Guard {
      static name = name;
      canPass(context: SignalContext): boolean | Promise<boolean> {
        guardTrace.push(name);
        guardContexts.push(context);
        if (mode === "sync") {
          if (canPass === "throw") throw new Exception.Unauthorized(`${name} rejected`);
          return canPass;
        }
        return (async () => {
          if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
          if (canPass === "throw") throw new Exception.Unauthorized(`${name} rejected`);
          return canPass;
        })();
      }
    }
    return TrackedGuard as GuardCls;
  };

  const execWithGuards = async (guards: GuardCls[]) => {
    guardTrace = [];
    guardContexts = [];
    const endpointInfo = buildEndpoint.query(String, { guards }).exec(() => {
      guardTrace.push("exec");
      return "passed";
    });
    const adaptor = new (adapt("signalTestGuardAdaptor"))();
    const response = (await SignalContext.try(adaptor, endpointInfo, "guarded", async () => {
      const context = makeSignalContext({ endpointInfo, adaptor });
      await context.init();
      return (await context.exec()) as Response;
    })) as Response;
    return { status: response.status, body: (await response.json()) as unknown };
  };

  test("runs the endpoint when a sync guard allows and blocks with 403 when it denies", async () => {
    const allowed = await execWithGuards([trackedGuard("SyncAllow", { canPass: true, mode: "sync" })]);
    const denied = await execWithGuards([trackedGuard("SyncDeny", { canPass: false, mode: "sync" })]);

    expect(allowed.status).toBe(200);
    expect(allowed.body).toBe("passed");
    expect(denied.status).toBe(403);
    expect(denied.body).toMatchObject({ statusCode: 403, error: "Access denied by guard: SyncDeny" });
    expect(guardTrace).toEqual(["SyncDeny"]);
  });

  test("awaits async guards instead of treating the returned promise as allowed", async () => {
    const allowed = await execWithGuards([trackedGuard("AsyncAllow", { canPass: true, mode: "async" })]);
    const denied = await execWithGuards([trackedGuard("AsyncDeny", { canPass: false, mode: "async" })]);

    expect(allowed.status).toBe(200);
    expect(allowed.body).toBe("passed");
    expect(denied.status).toBe(403);
    expect(denied.body).toMatchObject({ statusCode: 403, error: "Access denied by guard: AsyncDeny" });
    expect(guardTrace).toEqual(["AsyncDeny"]);
  });

  test("denies when an async guard resolves false after a sync guard already allowed", async () => {
    const denied = await execWithGuards([
      trackedGuard("FastSyncAllow", { canPass: true, mode: "sync" }),
      trackedGuard("SlowAsyncDeny", { canPass: false, mode: "async", delayMs: 10 }),
    ]);

    expect(denied.status).toBe(403);
    expect(denied.body).toMatchObject({ statusCode: 403, error: "Access denied by guard: SlowAsyncDeny" });
    expect(guardTrace).not.toContain("exec");
  });

  test("requires every guard to allow and passes the signal context to each of them", async () => {
    const allowed = await execWithGuards([
      trackedGuard("MultiSyncAllow", { canPass: true, mode: "sync" }),
      trackedGuard("MultiAsyncAllow", { canPass: true, mode: "async", delayMs: 5 }),
      Public,
    ]);
    const contexts = guardContexts;

    expect(allowed.status).toBe(200);
    expect(allowed.body).toBe("passed");
    expect(guardTrace).toEqual(["MultiSyncAllow", "MultiAsyncAllow", "exec"]);
    expect(contexts).toHaveLength(2);
    expect(contexts.every((context) => context instanceof SignalContext && context.key === "contextKey")).toBe(true);
  });

  test("blocks the endpoint when any guard in a multi-guard list denies", async () => {
    const asyncDenyLast = await execWithGuards([
      trackedGuard("HeadSyncAllow", { canPass: true, mode: "sync" }),
      trackedGuard("TailAsyncDeny", { canPass: false, mode: "async", delayMs: 5 }),
    ]);
    const syncDenyLast = await execWithGuards([
      trackedGuard("HeadAsyncAllow", { canPass: true, mode: "async", delayMs: 5 }),
      trackedGuard("TailSyncDeny", { canPass: false, mode: "sync" }),
    ]);
    const middleDeny = await execWithGuards([
      Public,
      trackedGuard("MiddleAsyncDeny", { canPass: false, mode: "async" }),
      trackedGuard("LastAsyncAllow", { canPass: true, mode: "async", delayMs: 5 }),
    ]);

    expect(asyncDenyLast.status).toBe(403);
    expect(asyncDenyLast.body).toMatchObject({ error: "Access denied by guard: TailAsyncDeny" });
    expect(syncDenyLast.status).toBe(403);
    expect(syncDenyLast.body).toMatchObject({ error: "Access denied by guard: TailSyncDeny" });
    expect(middleDeny.status).toBe(403);
    expect(middleDeny.body).toMatchObject({ error: "Access denied by guard: MiddleAsyncDeny" });
    expect(guardTrace).not.toContain("exec");
  });

  test("surfaces exceptions thrown from sync and async guards", async () => {
    const syncThrow = await execWithGuards([
      trackedGuard("SyncThrow", { canPass: "throw", mode: "sync" }),
      trackedGuard("SyncThrowPeer", { canPass: true, mode: "async", delayMs: 5 }),
    ]);
    const asyncThrow = await execWithGuards([
      Public,
      trackedGuard("AsyncThrow", { canPass: "throw", mode: "async", delayMs: 5 }),
    ]);

    expect(syncThrow.status).toBe(401);
    expect(syncThrow.body).toMatchObject({ statusCode: 401, error: "SyncThrow rejected" });
    expect(asyncThrow.status).toBe(401);
    expect(asyncThrow.body).toMatchObject({ statusCode: 401, error: "AsyncThrow rejected" });
    expect(guardTrace).not.toContain("exec");
  });

  test("answers a keyed Err a guard throws with its key and status, as the caller restores it", async () => {
    class RevokedDeviceGuard implements Guard {
      static name = "Machine";
      static scope: GuardScope = "account";
      canPass(): boolean {
        throw new Err.Forbidden("signalTestDevice.error.deviceRefused");
      }
    }
    const refused = await execWithGuards([RevokedDeviceGuard as GuardCls]);

    expect(refused.status).toBe(403);
    expect(refused.body).toMatchObject({ statusCode: 403, error: "signalTestDevice.error.deviceRefused" });
    expect(Err.is(Err.fromJSON(refused.body as never), "signalTestDevice.error.deviceRefused")).toBe(true);
    expect(guardTrace).not.toContain("exec");
  });

  test("refuses an endpoint that declares no guards, whatever the environment says", async () => {
    process.env.AKAN_UNGUARDED_ENDPOINTS = "open";
    try {
      const refused = await execWithGuards([]);
      expect(refused.status).toBe(403);
      expect(refused.body).toMatchObject({ statusCode: 403, error: 'Access denied: "contextKey" declares no guards' });
      expect(guardTrace).toEqual([]);
    } finally {
      delete process.env.AKAN_UNGUARDED_ENDPOINTS;
    }
  });

  test("refuses through a guard built from guard() that never overrode canPass", async () => {
    class Unfinished extends guard("Unfinished") {}
    const refused = await execWithGuards([Unfinished]);
    expect(refused.status).toBe(403);
    expect(guardTrace).toEqual([]);
  });
});

describe("SignalContext byte returns", () => {
  test("sends a Binary return over HTTP as base64, which the Binary parser reads back", async () => {
    const endpointInfo = buildEndpoint.query(Binary, { guards: [Public] }).exec(() => new Uint8Array([1, 2, 3]));
    const context = makeSignalContext({ endpointInfo });

    await context.init();
    const body = await ((await context.exec()) as Response).json();

    expect(body).toBe("AQID");
    expect(Binary.parseValue(body as string)).toEqual(new Uint8Array([1, 2, 3]));
  });

  test("hands a Binary body to exec as a Uint8Array<ArrayBuffer>, and takes any Uint8Array back", async () => {
    const lengthOf = (frame: Uint8Array<ArrayBuffer>) => frame.byteLength;
    const reply: Uint8Array = new Uint8Array([9]);
    const endpointInfo = buildEndpoint
      .mutation(Binary, { guards: [Public] })
      .body("frame", Binary)
      .exec((frame) => (lengthOf(frame) === 3 && frame instanceof Uint8Array ? reply : frame));
    const context = makeSignalContext({ endpointInfo, request: makeHttpRequest({ body: { frame: "AQID" } }) });

    await context.init();

    expect(await ((await context.exec()) as Response).json()).toBe("CQ==");
  });

  test("lets server code publish to a Binary room with any Uint8Array", () => {
    const roomInfo = buildEndpoint
      .pubsub(String, { guards: [Public] })
      .room("deviceKey", Binary)
      .exec(() => undefined);
    const key: Uint8Array = new Uint8Array(new SharedArrayBuffer(2));
    const publishArgs: EndpInfoServerArgs<typeof roomInfo> = [key];

    expect(publishArgs[0]).toBe(key);
  });

  test("refuses bytes returned through Any instead of sending an empty object", async () => {
    for (const bytes of [new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3]).buffer]) {
      const context = makeSignalContext({
        endpointInfo: buildEndpoint.query(Any, { guards: [Public] }).exec(() => bytes),
      });
      await context.init();
      await expect(context.exec()).rejects.toThrow("returns bytes through Any");
      await expect(context.exec()).rejects.toMatchObject({ code: "bytesThroughAny", statusCode: 500 });
    }
  });
});

describe("SignalContext argument parsing", () => {
  class AccountDeny implements Guard {
    static name = "AccountDeny";
    static scope: GuardScope = "account";
    canPass() {
      return false;
    }
  }

  test("parses arguments only after the account guards admit the caller", async () => {
    const statusWith = async (guards: GuardCls[]) => {
      const endpointInfo = buildEndpoint
        .query(String, { guards })
        .search("args", Any)
        .exec(() => "ok");
      const adaptor = new (adapt("signalTestParseOrderAdaptor"))();
      const request = makeHttpRequest({ url: "http://localhost/items?args=not-json" });
      const response = (await SignalContext.try(adaptor, endpointInfo, "parseOrder", async () => {
        const context = makeSignalContext({ endpointInfo, adaptor, request });
        await context.init();
        return (await context.exec()) as Response;
      })) as Response;
      return response.status;
    };

    expect(await statusWith([AccountDeny as GuardCls])).toBe(403);
    expect(await statusWith([TestAdmin as GuardCls])).toBe(400);
  });

  test("answers a malformed scalar argument with a 400 naming it, not a 500", async () => {
    const responseWith = async (guards: GuardCls[], query: string) => {
      const endpointInfo = buildEndpoint
        .query(String, { guards })
        .search("limit", Int)
        .exec((limit) => `limit:${limit}`);
      const adaptor = new (adapt("signalTestMalformedArgAdaptor"))();
      const request = makeHttpRequest({ url: `http://localhost/items?${query}` });
      return (await SignalContext.try(adaptor, endpointInfo, "malformedArg", async () => {
        const context = makeSignalContext({ endpointInfo, adaptor, request });
        await context.init();
        return (await context.exec()) as Response;
      })) as Response;
    };

    const malformed = await responseWith([TestAdmin as GuardCls], "limit=abc");
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toMatchObject({
      error: "base.error.invalidArgument",
      statusCode: 400,
      data: { name: "limit" },
    });
    expect((await responseWith([AccountDeny as GuardCls], "limit=abc")).status).toBe(403);
    expect(await (await responseWith([TestAdmin as GuardCls], "limit=3")).json()).toBe("limit:3");
  });

  test("answers a model body the schema refuses with a 400 naming the field, and drops undeclared keys", async () => {
    const received: unknown[] = [];
    const responseWith = async (guards: GuardCls[], data: Record<string, unknown>) => {
      const endpointInfo = buildEndpoint
        .mutation(String, { guards })
        .body("data", SignalTestInput)
        .exec((input) => {
          received.push(input);
          return "ok";
        });
      const adaptor = new (adapt("signalTestMalformedBodyAdaptor"))();
      const request = makeHttpRequest({ url: "http://localhost/items", body: { data } });
      return (await SignalContext.try(adaptor, endpointInfo, "malformedBody", async () => {
        const context = makeSignalContext({ endpointInfo, adaptor, request });
        await context.init();
        return (await context.exec()) as Response;
      })) as Response;
    };
    const valid = { ownerId: "65f0a1b2c3d4e5f6a7b8c9d0", title: "kit", nested: { label: "n" } };

    const wrongType = await responseWith([TestAdmin as GuardCls], { ...valid, ownerId: "abc" });
    expect(wrongType.status).toBe(400);
    expect(await wrongType.json()).toMatchObject({
      error: "base.error.invalidArgument",
      data: { name: "data.ownerId", expected: "ID" },
    });
    const missing = await responseWith([TestAdmin as GuardCls], { ...valid, title: undefined });
    expect(missing.status).toBe(400);
    expect(await missing.json()).toMatchObject({ error: "base.error.requiredArgument", data: { name: "data.title" } });
    expect((await responseWith([AccountDeny as GuardCls], { ...valid, ownerId: "abc" })).status).toBe(403);

    expect(await (await responseWith([TestAdmin as GuardCls], { ...valid, role: "admin" })).json()).toBe("ok");
    expect(received).toEqual([valid]);
  });

  test("answers a primitive body argument left out with a 400 requiredArgument naming it", async () => {
    const responseWith = async (guards: GuardCls[], body: Record<string, unknown>) => {
      const endpointInfo = buildEndpoint
        .mutation(Int, { guards })
        .body("orderId", String)
        .exec((orderId) => orderId.length);
      const adaptor = new (adapt("signalTestMissingBodyArgAdaptor"))();
      const request = makeHttpRequest({ url: "http://localhost/orders", body });
      return (await SignalContext.try(adaptor, endpointInfo, "missingBodyArg", async () => {
        const context = makeSignalContext({ endpointInfo, adaptor, request });
        await context.init();
        return (await context.exec()) as Response;
      })) as Response;
    };

    for (const body of [{}, { orderId: null }]) {
      const missing = await responseWith([TestAdmin as GuardCls], body);
      expect(missing.status).toBe(400);
      expect(await missing.json()).toMatchObject({
        error: "base.error.requiredArgument",
        statusCode: 400,
        data: { name: "orderId" },
      });
    }
    expect((await responseWith([AccountDeny as GuardCls], {})).status).toBe(403);
    expect(await (await responseWith([TestAdmin as GuardCls], { orderId: "abc" })).json()).toBe(3);
  });

  test("refuses an errors declaration no response could carry, and serializes a valid one", () => {
    const declare = (errors: Record<number, string[]>) => () =>
      buildEndpoint.mutation(String, { guards: [TestAdmin as GuardCls], errors: errors as never }).exec(() => "ok");

    expect(declare({ 302: ["item.error.moved"] })).toThrow("400–599");
    expect(declare({ 409: ["locked"] })).toThrow("<module>.error.<key>");
    expect(declare({ 409: ["locked"] })).toThrow(SignalDeclarationError);
    const endpointInfo = declare({ 409: ["item.error.locked"] })();
    expect(endpointInfo.signalOption.errors).toEqual({ 409: ["item.error.locked"] });
  });

  test("warns once, outside production, when an endpoint throws a key its errors declaration leaves out", async () => {
    const warned: string[] = [];
    const adaptor = new (adapt("signalTestErrorContractAdaptor"))();
    Object.assign(adaptor, { logger: { ...adaptor.logger, warn: (message: string) => void warned.push(message) } });
    const throwing = (errorKey: string) =>
      buildEndpoint
        .mutation(String, { guards: [TestAdmin as GuardCls], errors: { 409: ["item.error.locked"] } })
        .exec(() => {
          throw new Exception(409, errorKey);
        });
    const call = (endpointInfo: EndpointInfo) =>
      SignalContext.try(adaptor, endpointInfo, "contractCall", async () => {
        const context = makeSignalContext({ endpointInfo, adaptor, request: makeHttpRequest({ body: {} }) });
        await context.init();
        return (await context.exec()) as Response;
      });

    const declared = throwing("item.error.locked");
    const undeclared = throwing("item.error.gone");
    expect((await call(declared))?.status).toBe(409);
    await call(undeclared);
    await call(undeclared);
    await call(throwing("base.error.gatewayTimeout"));
    const missing = buildEndpoint
      .mutation(String, { guards: [TestAdmin as GuardCls], errors: { 409: ["item.error.locked"] } })
      .exec(() => {
        throw new NoDocumentError("No Document (item): 507f1f77bcf86cd799439011");
      });
    expect((await call(missing))?.status).toBe(404);

    expect(warned).toEqual([
      '"contractCall" threw item.error.gone, which its `errors` declaration leaves out: OpenAPI and the MCP catalogue do not publish it.',
    ]);
  });

  test("runs account guards before resource guards, which read the parsed arguments", async () => {
    const trace: string[] = [];
    class ResourceReads implements Guard {
      static name = "ResourceReads";
      static scope: GuardScope = "resource";
      canPass(context: SignalContext) {
        trace.push(`resource:${context.getArg<string>("id")}`);
        return true;
      }
    }
    class AccountFirst implements Guard {
      static name = "AccountFirst";
      static scope: GuardScope = "account";
      canPass() {
        trace.push("account");
        return true;
      }
    }
    const endpointInfo = buildEndpoint
      .query(String, { guards: [ResourceReads as GuardCls, AccountFirst as GuardCls] })
      .param("id", String)
      .exec((id) => id);
    const context = makeSignalContext({ endpointInfo });

    await context.init();
    await context.exec();

    expect(trace).toEqual(["account", "resource:123"]);
  });

  test("an account guard that reads an argument still gets it", async () => {
    class Mismarked implements Guard {
      static name = "Mismarked";
      static scope: GuardScope = "account";
      canPass(context: SignalContext) {
        return context.getArg<string>("id") === "123";
      }
    }
    const endpointInfo = buildEndpoint
      .query(String, { guards: [Mismarked as GuardCls] })
      .param("id", String)
      .exec((id) => id);
    const context = makeSignalContext({ endpointInfo });

    await context.init();

    expect(await ((await context.exec()) as Response).json()).toBe("123");
  });
});

describe("SignalContext return resolution", () => {
  test("resolves primitives, arrays, hidden fields, scalar fields, nested documents, and resolve fields", async () => {
    const live = getDefaultLiveRegistry();
    const relatedService = {
      __load: async (id: string) => ({
        toJSON: () => ({ id, title: `related:${id}` }),
      }),
      __loadMany: async (ids: string[]) =>
        ids.map((id) => ({
          toJSON: () => ({ id, title: `related:${id}` }),
        })),
    } as unknown as DatabaseService;
    class ResolveInternal extends internal(signalTestServiceModel, (builder) => ({
      resolvedLabel: builder.resolveField(String).exec((parent) => `resolved:${(parent as { title: string }).title}`),
    })) {}
    live.service.set("signalTestRelated", relatedService as unknown as Service);
    live.internal.set("signalTestItemInternal", new ResolveInternal() as unknown as Internal);

    const resolved = await ReturnResolver.resolveReturn(
      {
        id: "item-1",
        ownerId: "owner-1",
        title: "Item",
        count: 3,
        nested: { label: "Nested" },
        hiddenMemo: "server-only",
        secret: "hidden",
        relatedId: "rel-1",
        relatedIds: ["rel-2", "rel-3"],
      },
      {
        signalContext: null,
        returnRef: SignalTestFull,
        arrDepth: 0,
        registry: getDefaultInjectRegistry(),
        live,
      },
    );
    const resolvedArray = await ReturnResolver.resolveReturn(
      [[{ title: "A", nested: { label: "N" }, relatedIds: [] }]],
      {
        signalContext: null,
        returnRef: SignalTestFull,
        arrDepth: 2,
        registry: getDefaultInjectRegistry(),
        live,
      },
    );

    expect(
      await ReturnResolver.resolveReturn("text", {
        signalContext: null,
        returnRef: String,
        arrDepth: 0,
        registry: getDefaultInjectRegistry(),
        live,
      }),
    ).toBe("text");
    expect(resolved).toMatchObject({
      title: "Item",
      count: 3,
      nested: { label: "Nested" },
      resolvedLabel: "resolved:Item",
      relatedId: "rel-1",
      relatedIds: ["rel-2", "rel-3"],
    });
    expect(resolved).not.toHaveProperty("hiddenMemo");
    expect(resolved).not.toHaveProperty("secret");
    expect(resolvedArray).toEqual([
      [{ title: "A", nested: { label: "N" }, relatedIds: [], resolvedLabel: "resolved:A" }],
    ]);
  });

  test("names the fields that are the reader's own, in the rows where they are", () => {
    class WhoAsks {
      getArg = () => "ann";
    }
    const Shelf = via((f) => ({ name: f(String), item: f(SignalTestFull as never) }));
    ConstantRegistry.buildScalar("signalTestShelf", Shelf, { Shelf });
    const ownIn = (title: string, perReader?: boolean | ((parent: { title: string }) => boolean)) => {
      const live = getDefaultLiveRegistry();
      class LabelInternal extends internal(signalTestServiceModel, (builder) => ({
        resolvedLabel: builder
          .resolveField(String, { perReader: perReader as never })
          .with(WhoAsks)
          .exec((parent, name) => `${(parent as { title: string }).title} for ${name}`),
      })) {}
      live.internal.set("signalTestItemInternal", new LabelInternal() as unknown as Internal);
      return [SignalTestFull, Shelf].map((modelRef) =>
        ReturnResolver.ownFieldsOf(modelRef as never, live)
          .filter(({ isIn }) => isIn({ title }))
          .map(({ key }) => key),
      );
    };
    const isMine = ({ title }: { title: string }) => title === "mine";
    expect(ownIn("mine")).toEqual([["resolvedLabel"], ["item"]]);
    expect(ownIn("mine", isMine)).toEqual([["resolvedLabel"], ["item"]]);
    expect(ownIn("ours", isMine)).toEqual([[], ["item"]]);
    expect(ownIn("mine", false)).toEqual([[], []]);
  });

  test("resolves a return that loads nothing: drops masked fields, copies scalars, keeps null rows", async () => {
    const SyncPoint = via((f) => ({ x: f(Int), note: f.hidden(String) }));
    ConstantRegistry.buildScalar("signalTestSyncPoint", SyncPoint, { SyncPoint });
    const SyncRow = via((f) => ({ label: f(String), point: f(SyncPoint), grid: f([[SyncPoint]] as never) }));
    ConstantRegistry.buildScalar("signalTestSyncRow", SyncRow, { SyncRow });
    const rows = [{ label: "a", point: { x: 1, note: "n" }, grid: [[{ x: 2, note: "n" }, null]] }, null];

    const resolved = (await ReturnResolver.resolveReturn(rows, {
      signalContext: null,
      returnRef: SyncRow,
      arrDepth: 1,
      registry: getDefaultInjectRegistry(),
      live: getDefaultLiveRegistry(),
    })) as { point: object }[];

    expect(resolved).toEqual([{ label: "a", point: { x: 1 }, grid: [[{ x: 2 }, null]] }, null] as never);
    expect(resolved[0]?.point).not.toBe(rows[0]?.point);
  });

  test("returns a constant instance whose optional fields were never set", async () => {
    const Kiosk = via((f) => ({ name: f(String), note: f(String).optional(), expiresAt: f(Date).optional() }));
    ConstantRegistry.buildScalar("signalTestKiosk", Kiosk, { Kiosk });
    const endpointInfo = buildEndpoint.query(Kiosk).exec(() => new Kiosk().set({ name: "kiosk" }));

    const resolved = await ReturnResolver.resolveReturn(await endpointInfo.execFn?.(), {
      signalContext: null,
      returnRef: Kiosk,
      arrDepth: 0,
      registry: getDefaultInjectRegistry(),
      live: getDefaultLiveRegistry(),
    });

    expect(resolved).toEqual({ name: "kiosk", note: null, expiresAt: null } as never);
  });

  test("loads and walks a relation once per response, however many rows name it", async () => {
    const loaded: string[] = [];
    const live = getDefaultLiveRegistry();
    live.service.set("signalTestRelated", {
      __load: async (id: string) => {
        loaded.push(id);
        return { toJSON: () => ({ id, title: `related:${id}` }) };
      },
    } as unknown as Service);
    const resolveHolders = async () =>
      (await ReturnResolver.resolveReturn(
        [
          { label: "a", related: "rel-1", relateds: ["rel-1", "rel-2"], requiredRelated: "rel-1" },
          { label: "b", related: "rel-1", relateds: ["rel-2"], requiredRelated: "rel-2" },
        ],
        {
          signalContext: null,
          returnRef: SignalTestHolderFull,
          arrDepth: 1,
          registry: getDefaultInjectRegistry(),
          live,
        },
      )) as { related: unknown; relateds: unknown[]; requiredRelated: unknown }[];

    const holders = await resolveHolders();

    expect(loaded.toSorted((a, b) => a.localeCompare(b))).toEqual(["rel-1", "rel-2"]);
    expect(holders[0].related).toMatchObject({ id: "rel-1", title: "related:rel-1" });
    expect(holders[0].related).toBe(holders[1].related);
    expect(holders[0].relateds[0]).toBe(holders[0].related);
    expect(holders[1].requiredRelated).toBe(holders[0].relateds[1]);

    await resolveHolders();
    expect(loaded).toHaveLength(4);
  });

  test("refuses a missing document for a non-nullable relation even when a nullable one cached the miss", async () => {
    const live = getDefaultLiveRegistry();
    live.service.set("signalTestRelated", {
      __load: async () => null,
    } as unknown as Service);
    const resolveHolder = async (holder: object) =>
      await ReturnResolver.resolveReturn(holder, {
        signalContext: null,
        returnRef: SignalTestHolderFull,
        arrDepth: 0,
        registry: getDefaultInjectRegistry(),
        live,
      });
    const notFound = (id: string | null) => ({
      statusCode: 404,
      error: "base.error.relationNotFound",
      data: { model: "signalTestRelated", field: "requiredRelated" },
      details: { id },
    });

    await expect(
      resolveHolder({ label: "a", related: "gone", relateds: [], requiredRelated: "gone" }),
    ).rejects.toMatchObject(notFound("gone"));
    await expect(
      resolveHolder({ label: "a", related: "gone", relateds: [], requiredRelated: null }),
    ).rejects.toMatchObject(notFound(null));
  });

  test("names the row whose required relation is gone, in the refusal and once in the log", async () => {
    const live = getDefaultLiveRegistry();
    live.service.set("signalTestRelated", {
      __load: async (id: string) => (id === "gone" ? null : { toJSON: () => ({ id, title: `related:${id}` }) }),
    } as unknown as Service);
    const warn = mock((_: string) => undefined);
    const row = (id: string, requiredRelated: string) => ({
      id,
      label: id,
      related: null,
      relateds: [],
      requiredRelated,
    });

    await expect(
      ReturnResolver.resolveReturn([row("row-1", "rel-1"), row("row-2", "gone"), row("row-3", "gone")], {
        signalContext: { key: "holderList", adaptor: { logger: { warn } } } as unknown as SignalContext,
        returnRef: SignalTestHolderFull,
        arrDepth: 1,
        registry: getDefaultInjectRegistry(),
        live,
      }),
    ).rejects.toMatchObject({ details: { id: "gone", heldBy: "row-2" } });
    expect(warn.mock.calls).toEqual([
      [
        "holderList was refused for one row: requiredRelated of row-2 is required, and the signalTestRelated gone it names is missing or removed.",
      ],
    ]);
  });

  test("answers an empty relation without the related model's service", async () => {
    await expect(
      ReturnResolver.resolveReturn(
        { label: "a", related: null, relateds: [], requiredRelated: null },
        {
          signalContext: null,
          returnRef: SignalTestHolderFull,
          arrDepth: 0,
          registry: getDefaultInjectRegistry(),
          live: getDefaultLiveRegistry(),
        },
      ),
    ).rejects.toMatchObject({
      statusCode: 404,
      error: "base.error.relationNotFound",
      data: { model: "signalTestRelated", field: "requiredRelated" },
    });
  });

  test("drops a removed document from a relation list instead of refusing the response or leaving a null", async () => {
    const live = getDefaultLiveRegistry();
    live.service.set("signalTestRelated", {
      __load: async (id: string) => (id === "gone" ? null : { toJSON: () => ({ id, title: `related:${id}` }) }),
    } as unknown as Service);
    const holder = (await ReturnResolver.resolveReturn(
      {
        label: "a",
        related: "gone",
        relateds: ["rel-1", "gone", "rel-2"],
        optionalRelateds: ["gone", "rel-2"],
        requiredRelated: "rel-1",
      },
      {
        signalContext: null,
        returnRef: SignalTestHolderFull,
        arrDepth: 0,
        registry: getDefaultInjectRegistry(),
        live,
      },
    )) as { related: unknown; relateds: { id: string }[]; optionalRelateds: { id: string }[] };

    expect(holder.related).toBeNull();
    expect(holder.relateds.map(({ id }) => id)).toEqual(["rel-1", "rel-2"]);
    expect(holder.optionalRelateds.map(({ id }) => id)).toEqual(["rel-2"]);
  });

  test("loadNested reads a missing document as null and leaves it out of a list", async () => {
    const service = {
      __load: async () => null,
      __loadMany: async (ids: string[]) => ids.map((id) => (id === "missing" ? null : { toJSON: () => ({ id }) })),
    } as unknown as DatabaseService;

    await expect(ReturnResolver.loadNested("missing", service, { arrDepth: 0 })).resolves.toBeNull();
    await expect(ReturnResolver.loadNested(["a", "missing", "b"], service, { arrDepth: 1 })).resolves.toEqual([
      { id: "a" },
      { id: "b" },
    ]);
  });
});

describe("representative signal usage regressions", () => {
  test("mirrors cron internal plus slice query/search pattern", () => {
    class SummaryLikeInternal extends internal(signalTestServiceModel, (builder) => ({
      makeSummary: builder.cron("0 * * * *", { serverMode: "batch", operationMode: ["cloud"] }).exec(() => undefined),
    })) {}
    class SummaryLikeSlice extends slice(
      signalTestServiceModel,
      { guards: { root: TestAdmin, get: Public, cru: None } },
      (init) => ({
        inPeriod: init()
          .param("from", Date)
          .param("to", Date)
          .search("types", [String])
          .exec((from, to, types) => ({ from, to, types })),
      }),
    ) {}

    expect(SummaryLikeInternal[INTERNAL_META].makeSummary?.signalOption).toMatchObject({
      scheduleType: "cron",
      scheduleCron: "0 * * * *",
      serverMode: "batch",
      operationMode: ["cloud"],
    });
    expect(
      SummaryLikeSlice[SLICE_META].inPeriod?.args.map((arg) => [
        arg.type,
        arg.name,
        arg.arrDepth,
        arg.option?.nullable,
      ]),
    ).toEqual([
      ["param", "from", 0, undefined],
      ["param", "to", 0, undefined],
      ["search", "types", 1, true],
    ]);
  });

  test("mirrors websocket message/pubsub and Ws internal arg pattern", () => {
    class ChatLikeEndpoint extends endpoint(signalTestServiceModel, (builder) => ({
      send: builder
        .message(SignalTestLight)
        .msg("roomId", ID)
        .msg("text", String)
        .with(Ws)
        .exec((roomId, text) => ({ title: `${roomId}:${text}` }) as never),
      room: builder
        .pubsub(SignalTestLight)
        .room("roomId", ID)
        .exec(() => undefined),
    })) {}

    expect(ChatLikeEndpoint[ENDPOINT_META].send?.type).toBe("message");
    expect(ChatLikeEndpoint[ENDPOINT_META].send?.args.map((arg) => [arg.type, arg.name])).toEqual([
      ["msg", "roomId"],
      ["msg", "text"],
    ]);
    expect(ChatLikeEndpoint[ENDPOINT_META].send?.internalArgs[0]?.argRef).toBe(Ws);
    expect(ChatLikeEndpoint[ENDPOINT_META].room?.args[0]?.type).toBe("room");
  });

  test("mirrors custom path, prefix false, wildcard, and process internal metadata", () => {
    const customPath = buildEndpoint
      .query(String, { guards: [Public], path: "wsl/homes/:dongho/erv", prefix: false })
      .param("dongho", String)
      .exec((dongho) => dongho);
    const wildcard = buildEndpoint
      .query(Response as never, { guards: [Public], path: "localFile/getBlob/*" })
      .exec(() => new Response() as never);
    const processInternal = buildInternal
      .process(Boolean, { serverMode: "all" })
      .msg("force", Boolean)
      .exec(() => true);

    expect(customPath.getPath("ignored")).toBe("/wsl/homes/:dongho/erv");
    expect(customPath.signalOption.prefix).toBe(false);
    expect(wildcard.getPath("blob")).toBe("/localFile/getBlob/*");
    expect(processInternal.type).toBe("process");
    expect(processInternal.defaultArgs).toEqual(["Job"]);
    expect(processInternal.args[0]?.name).toBe("force");
    expect(processInternal.signalOption.serverMode).toBe("all");
  });
});

describe("SignalContext websocket authorization", () => {
  class AccountGuard implements Guard {
    static name = "AccountGuard";
    canPass(context: SignalContext): boolean {
      return !!context.get<{ role?: string }>("account")?.role;
    }
  }
  class WsAccountMiddleware extends middleware("wsAccount") {
    override async use() {
      return async (context: SignalContext, next: () => Promise<unknown>) => {
        const data = context.getWebSocketContext<{ token?: string; account?: unknown }>().ws.data;
        data.account = data.token ? { role: data.token } : undefined;
        return await next();
      };
    }
  }

  const makeWsContext = ({
    endpointInfo,
    wsData = {},
    eventType = "subscribe",
    middlewareMap = new Map(),
  }: {
    endpointInfo: EndpointInfo;
    wsData?: Record<string, unknown>;
    eventType?: string;
    middlewareMap?: Map<string, typeof GlobalMiddleware>;
  }) =>
    new SignalContext("wsKey", { ws: { data: wsData }, data: ["room-1"], eventType } as never, {
      endpointInfo,
      adaptor: new (adapt("signalTestWsGuardAdaptor"))(),
      registry: getDefaultInjectRegistry(),
      env: {} as never,
      live: getDefaultLiveRegistry(),
      middleware: middlewareMap as never,
    });

  test("reads the account from the socket on websocket and from the request on http", () => {
    const wsContext = makeWsContext({
      endpointInfo: buildEndpoint
        .pubsub(String, { guards: [Public] })
        .room("roomId", String)
        .exec(() => undefined),
      wsData: { account: { role: "admin" } },
    });
    const httpContext = makeSignalContext({
      request: { ...makeHttpRequest(), account: { role: "user" } } as unknown as Bun.BunRequest,
    });

    expect(wsContext.get<{ role?: string }>("account")).toEqual({ role: "admin" });
    expect(httpContext.get<{ role?: string }>("account")).toEqual({ role: "user" });
    expect(
      makeWsContext({ endpointInfo: buildEndpoint.pubsub(String, { guards: [Public] }).exec(() => undefined) }).get(
        "account",
      ),
    ).toBeNull();
  });

  test("blocks a pubsub subscribe whose guard denies and runs it when the socket carries an account", async () => {
    const endpointInfo = buildEndpoint
      .pubsub(String, { guards: [AccountGuard as GuardCls] })
      .room("roomId", String)
      .exec(() => undefined);
    const denied = makeWsContext({ endpointInfo });
    const allowed = makeWsContext({ endpointInfo, wsData: { account: { role: "admin" } } });

    await denied.init();
    await allowed.init();

    await expect(denied.exec()).rejects.toThrow("Access denied by guard: AccountGuard");
    await allowed.exec();
    expect(allowed.getRoomId("wsKey")).toBe("wsKey-room%2D1");
  });

  test("blocks a websocket message whose guard denies", async () => {
    const endpointInfo = buildEndpoint
      .message(String, { guards: [AccountGuard as GuardCls] })
      .msg("text", String)
      .exec((text) => text);
    const context = makeWsContext({ endpointInfo, eventType: "message" });

    await context.init();

    await expect(context.exec()).rejects.toThrow("Access denied by guard: AccountGuard");
  });

  test("authorize re-runs global middleware so a changed credential is re-resolved", async () => {
    const wsData: Record<string, unknown> = { token: "admin" };
    const context = makeWsContext({
      endpointInfo: buildEndpoint
        .pubsub(String, { guards: [AccountGuard as GuardCls] })
        .room("roomId", String)
        .exec(() => undefined),
      wsData,
      middlewareMap: new Map([["wsAccount", WsAccountMiddleware]]) as never,
    });

    await context.init();

    expect(await context.authorize()).toBe(true);
    wsData.token = undefined;
    expect(await context.authorize()).toBe(false);
    wsData.token = "admin";
    expect(await context.authorize()).toBe(true);
  });

  test("authorize skips endpoint middlewares so an unexecuted call cannot be observed", async () => {
    signalTestOrder = [];
    const context = makeWsContext({
      endpointInfo: buildEndpoint
        .pubsub(String, { guards: [Public], middlewares: [EndpointMiddleware] })
        .room("roomId", String)
        .exec(() => undefined),
      wsData: { account: { role: "admin" } },
      middlewareMap: new Map([["global", GlobalMiddleware]]),
    });

    await context.init();

    expect(await context.authorize()).toBe(true);
    expect(signalTestOrder).toEqual(["global:before", "global:after"]);
  });

  test("authorize judges on a fresh context, so a guard's per-context memo cannot replay the subscribe verdict", async () => {
    const memo = new WeakMap<SignalContext, boolean>();
    class MemoGuard implements Guard {
      static name = "MemoGuard";
      static scope: GuardScope = "account";
      canPass(context: SignalContext): boolean {
        const known = memo.get(context);
        if (known !== undefined) return known;
        const verdict = !!context.get<{ role?: string }>("account")?.role;
        memo.set(context, verdict);
        return verdict;
      }
    }
    const wsData: Record<string, unknown> = { token: "admin" };
    const context = makeWsContext({
      endpointInfo: buildEndpoint
        .pubsub(String, { guards: [MemoGuard as GuardCls] })
        .room("roomId", String)
        .exec(() => undefined),
      wsData,
      middlewareMap: new Map([["wsAccount", WsAccountMiddleware]]) as never,
    });

    await context.init();
    await context.exec();
    wsData.token = undefined;

    expect(await context.authorize()).toBe(false);
  });
});

describe("SignalContext caller address", () => {
  afterEach(() => SignalContext.setHttpPeerResolver(null));

  test("a rebuilt request keeps the address its original resolved, not the headers it copied", () => {
    SignalContext.setHttpPeerResolver((req) =>
      req.url.endsWith("/original") ? { address: "198.51.100.7", port: 50_000 } : null,
    );
    const original = new Request("http://localhost/original", { headers: { "x-real-ip": "203.0.113.66" } });
    const rebuilt = new Request("http://localhost/rebuilt", { headers: original.headers });

    expect(SignalContext.clientIpOf(rebuilt)).toBe("203.0.113.66");
    SignalContext.carryClientIp(rebuilt, original);
    expect(SignalContext.clientIpOf(rebuilt)).toBe("198.51.100.7");
  });

  test("prefers a proxy's header over the socket peer", () => {
    SignalContext.setHttpPeerResolver(() => ({ address: "10.0.0.9", port: 55_000 }));
    const context = makeSignalContext({
      request: makeHttpRequest({ headers: { "x-real-ip": "203.0.113.7", "x-forwarded-port": "443" } }),
    });
    expect(context.getClientIp()).toBe("203.0.113.7");
    expect(context.getClientPort()).toBe(443);
  });

  test("falls back to the socket peer when nothing proxied the call", () => {
    SignalContext.setHttpPeerResolver(() => ({ address: "::ffff:198.51.100.4", port: 44_100 }));
    const context = makeSignalContext({ request: makeHttpRequest() });
    // Unwrapped from its IPv4-mapped form, so it can address a socket as well as identify a caller.
    expect(context.getClientIp()).toBe("198.51.100.4");
    expect(context.getClientPort()).toBe(44_100);
  });

  test("keeps the peer a request came in with after its caller has left", () => {
    let peer: { address: string; port: number } | null = { address: "198.51.100.4", port: 44_100 };
    SignalContext.setHttpPeerResolver(() => peer ?? undefined);
    const original = new Request("http://localhost/original", { headers: { "x-real-ip": "203.0.113.66" } });
    expect(SignalContext.clientIpOf(original)).toBe("198.51.100.4");
    peer = null;
    const context = makeSignalContext({ request: makeHttpRequest() });

    expect(context.getClientIp()).toBeNull();
    expect(SignalContext.clientIpOf(original)).toBe("198.51.100.4");
    const rebuilt = new Request("http://localhost/rebuilt", { headers: original.headers });
    SignalContext.carryClientIp(rebuilt, original);
    expect(SignalContext.clientIpOf(rebuilt)).toBe("198.51.100.4");
  });

  test("is null rather than a placeholder when there is no header and no peer", () => {
    const context = makeSignalContext({ request: makeHttpRequest() });
    expect(context.getClientIp()).toBeNull();
    expect(context.getClientPort()).toBeNull();
  });
});
