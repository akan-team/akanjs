import { beforeEach, describe, expect, test } from "bun:test";
import { Any, dayjs, INJECT_META, Int, type PromiseOrObject } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import { by, type DatabaseCls, DatabaseRegistry, from, getFilterInfoByKey, into } from "akanjs/document";
import type { ServerSignal, ServerSignalCls } from "akanjs/signal";
import { adapt, type Adaptor, type AdaptorCls, dangerouslyAdapt } from "./adapt";
import { InjectError } from "./injectError";
import { getDefaultInjectRegistry, InjectInfo, injectionBuilder } from "./injectInfo";
import { type CacheAdaptor, type CacheSetOptions, DatabaseAdaptorRole } from "./predefinedAdaptor";
import { serve, type Service } from "./serve";
import { ServiceModel } from "./serviceModule";
import type { DatabaseService } from "./types";

type Equal<Left, Right> =
  (<Type>() => Type extends Left ? 1 : 2) extends <Type>() => Type extends Right ? 1 : 2 ? true : false;
type Expect<Type extends true> = Type;

const TestItemInput = via((f) => ({
  title: f(String),
  category: f(String).optional(),
  score: f(Int, { default: 0 }),
}));
const TestItemObject = via(TestItemInput, (f) => ({
  note: f(String).optional(),
}));
const TestItemLight = via(TestItemObject, ["title"] as const, (f) => ({
  label: f(String),
}));
const TestItemFull = via(TestItemObject, TestItemLight, (f) => ({
  searchable: f(String),
}));
const TestItemInsight = via(TestItemFull, (f) => ({
  count: f(Int, { default: 0, accumulate: {} }),
}));
const testItemConstant = ConstantRegistry.buildModel(
  "serviceTestItem",
  TestItemInput,
  TestItemObject,
  TestItemFull,
  TestItemLight,
  TestItemInsight,
  { TestItemInput, TestItemObject, TestItemFull, TestItemLight, TestItemInsight },
);

const TestItemMetaInput = via((f) => ({ select: f(String), nested: f(Any) }));
ConstantRegistry.buildScalar("serviceTestItemMeta", TestItemMetaInput, { TestItemMetaInput });

class TestItemFilter extends from(TestItemFull, (filter) => ({
  query: {
    inCategory: filter()
      .opt("category", String)
      .query((category) => ({ category })),
    withMeta: filter()
      .arg("meta", TestItemMetaInput)
      .query((meta) => ({ meta: meta as unknown as string })),
    scoredAbove: filter()
      .arg("score", Int)
      .query((score, q) => ({ score: q.gt(score) })),
  },
  sort: {
    scoreHigh: { score: -1 },
  },
})) {}

class TestItemDoc extends by(TestItemFull) {}

class TestItemModel extends into(TestItemDoc, TestItemFilter, testItemConstant, () => ({})) {}

const testItemDatabase = DatabaseRegistry.buildModel(
  "serviceTestItem",
  TestItemInput as unknown as DatabaseCls<InstanceType<typeof TestItemInput>>,
  TestItemDoc,
  TestItemModel,
  TestItemObject,
  TestItemInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  TestItemFilter,
);

const PromoteParentInput = via((f) => ({
  name: f(String),
}));
const PromoteParentObject = via(PromoteParentInput, (f) => ({}));
const PromoteParentLight = via(PromoteParentObject, ["name"] as const, (f) => ({}));
const PromoteParentFull = via(PromoteParentObject, PromoteParentLight, (f) => ({}));
const PromoteParentInsight = via(PromoteParentFull, (f) => ({}));
const promoteParentConstant = ConstantRegistry.buildModel(
  "serviceTestPromoteParent",
  PromoteParentInput,
  PromoteParentObject,
  PromoteParentFull,
  PromoteParentLight,
  PromoteParentInsight,
  { PromoteParentInput, PromoteParentObject, PromoteParentFull, PromoteParentLight, PromoteParentInsight },
);
class PromoteParentFilter extends from(PromoteParentFull, () => ({ query: {}, sort: {} })) {}
class PromoteParentDoc extends by(PromoteParentFull) {}
class PromoteParentModel extends into(PromoteParentDoc, PromoteParentFilter, promoteParentConstant, () => ({})) {}
const promoteParentDatabase = DatabaseRegistry.buildModel(
  "serviceTestPromoteParent",
  PromoteParentInput as unknown as DatabaseCls<InstanceType<typeof PromoteParentInput>>,
  PromoteParentDoc,
  PromoteParentModel,
  PromoteParentObject,
  PromoteParentInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  PromoteParentFilter,
);

const PromoteChildInput = via((f) => ({
  name: f(String),
  extra: f(String).optional(),
}));
const PromoteChildObject = via(PromoteChildInput, (f) => ({}));
const PromoteChildLight = via(PromoteChildObject, ["name", "extra"] as const, (f) => ({}));
const PromoteChildFull = via(PromoteChildObject, PromoteChildLight, (f) => ({}));
const PromoteChildInsight = via(PromoteChildFull, (f) => ({}));
const promoteChildConstant = ConstantRegistry.buildModel(
  "serviceTestPromoteChild",
  PromoteChildInput,
  PromoteChildObject,
  PromoteChildFull,
  PromoteChildLight,
  PromoteChildInsight,
  { PromoteChildInput, PromoteChildObject, PromoteChildFull, PromoteChildLight, PromoteChildInsight },
);
class PromoteChildFilter extends from(PromoteChildFull, () => ({ query: {}, sort: {} })) {}
class PromoteChildDoc extends by(PromoteChildFull) {}
class PromoteChildModel extends into(PromoteChildDoc, PromoteChildFilter, promoteChildConstant, () => ({})) {}
const promoteChildDatabase = DatabaseRegistry.buildModel(
  "serviceTestPromoteChild",
  PromoteChildInput as unknown as DatabaseCls<InstanceType<typeof PromoteChildInput>>,
  PromoteChildDoc,
  PromoteChildModel,
  PromoteChildObject,
  PromoteChildInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  PromoteChildFilter,
);

class PromoteParentService extends serve(promoteParentDatabase, () => ({})) {
  async getPromotedParentDoc() {
    return await this.getServiceTestPromoteParent("parent");
  }
  async listPromotedParentDocs() {
    return [await this.getServiceTestPromoteParent("parent")];
  }
}
class PromoteChildService extends serve(promoteChildDatabase, () => ({}), PromoteParentService) {}
type _PromotedLibServiceReturnAssertions = [
  Expect<Equal<Awaited<ReturnType<PromoteChildService["getPromotedParentDoc"]>>, PromoteChildDoc>>,
  Expect<Equal<Awaited<ReturnType<PromoteChildService["listPromotedParentDocs"]>>, PromoteChildDoc[]>>,
];

type TestDoc = { id: string; title: string; category?: string | null; score?: number; note?: string | null };
type CallRecord = { method: string; args: unknown[] };
type TestItemDocInstance = InstanceType<typeof TestItemDoc>;
type TestItemDataInput = Parameters<DatabaseService["__libsPreCreate"]>[0];
type TestHookServiceCls = { prototype: object };

const makeFakeDatabaseModel = () => {
  const calls: CallRecord[] = [];
  const doc = { id: "doc-1", title: "Alpha", category: "notice", score: 10 };
  const model = {
    calls,
    async __get(id: string) {
      calls.push({ method: "__get", args: [id] });
      return { ...doc, id };
    },
    async __load(id?: string) {
      calls.push({ method: "__load", args: [id] });
      return id ? { ...doc, id } : null;
    },
    async __loadMany(ids: string[]) {
      calls.push({ method: "__loadMany", args: [ids] });
      return ids.map((id) => ({ ...doc, id }));
    },
    async __create(data: Record<string, unknown>) {
      calls.push({ method: "__create", args: [data] });
      return { ...doc, ...data, id: "created" };
    },
    async __update(id: string, data: Record<string, unknown>) {
      calls.push({ method: "__update", args: [id, data] });
      return { ...doc, ...data, id };
    },
    async __remove(id: string) {
      calls.push({ method: "__remove", args: [id] });
      return { ...doc, id, removed: true };
    },
    async __list(query: unknown, queryOption?: unknown) {
      calls.push({ method: "__list", args: [query, queryOption] });
      return [doc];
    },
    async __listIds(query: unknown, queryOption?: unknown) {
      calls.push({ method: "__listIds", args: [query, queryOption] });
      return [doc.id];
    },
    async __find(query: unknown, queryOption?: unknown) {
      calls.push({ method: "__find", args: [query, queryOption] });
      return doc;
    },
    async __findId(query: unknown, queryOption?: unknown) {
      calls.push({ method: "__findId", args: [query, queryOption] });
      return doc.id;
    },
    async __pick(query: unknown, queryOption?: unknown) {
      calls.push({ method: "__pick", args: [query, queryOption] });
      return doc;
    },
    async __pickId(query: unknown, queryOption?: unknown) {
      calls.push({ method: "__pickId", args: [query, queryOption] });
      return doc.id;
    },
    async __exists(query: unknown) {
      calls.push({ method: "__exists", args: [query] });
      return doc.id;
    },
    async __count(query: unknown) {
      calls.push({ method: "__count", args: [query] });
      return 1;
    },
    async __insight(query: unknown) {
      calls.push({ method: "__insight", args: [query] });
      return { count: 1 };
    },
    listenPre(type: string, listener: unknown) {
      calls.push({ method: "listenPre", args: [type, listener] });
      return () => calls.push({ method: "unlistenPre", args: [type] });
    },
    listenPost(type: string, listener: unknown) {
      calls.push({ method: "listenPost", args: [type, listener] });
      return () => calls.push({ method: "unlistenPost", args: [type] });
    },
  };
  return model;
};

const CallStateInput = via((f) => ({ status: f(String), muted: f(Boolean, { default: false }) }));
ConstantRegistry.buildScalar("serviceTestCallState", CallStateInput, { CallStateInput });

const dbMethods = ServiceModel.getDefaultDbServiceMethods("ServiceTestItem");
const filterMethods = ServiceModel.getFilterServiceMethods(
  "inCategory",
  getFilterInfoByKey(TestItemFilter, "inCategory"),
);
const metaFilterMethods = ServiceModel.getFilterServiceMethods(
  "withMeta",
  getFilterInfoByKey(TestItemFilter, "withMeta"),
);
const scoreFilterMethods = ServiceModel.getFilterServiceMethods(
  "scoredAbove",
  getFilterInfoByKey(TestItemFilter, "scoredAbove"),
);
type ServiceInstance = Service &
  DatabaseService &
  typeof dbMethods &
  typeof filterMethods &
  typeof metaFilterMethods & {
    childToken?: string;
    childOnlyMethod?: () => string;
    parentCallsChildMethod?: () => string;
    parentReadsChildProperty?: () => string | undefined;
    parentCallsChildDbHelper?: (id: string) => Promise<TestDoc>;
    parentReturnsDoc?: () => Promise<TestDoc>;
    parentReturnsDocs?: () => Promise<TestDoc[]>;
    childCallsParent?: () => string;
    collision?: () => string;
    secondParentMethod?: () => string;
  };
type RuntimeServiceInstance = ServiceInstance & Record<string, (...args: unknown[]) => unknown>;

const installDatabaseMethods = (instance: object, fakeDb = makeFakeDatabaseModel()) => {
  Object.entries({ ...dbMethods, ...filterMethods, ...metaFilterMethods }).forEach(([key, value]) => {
    if (key.startsWith("_") && key in instance) return;
    Object.assign(instance, { [key]: value });
  });
  Object.defineProperty(instance, "__databaseModel", { value: fakeDb, configurable: true, enumerable: true });
  Object.defineProperty(instance, "serviceTestItemModel", { value: fakeDb, configurable: true, enumerable: true });
  return fakeDb;
};
const setTestHook = (srv: TestHookServiceCls, key: string, hook: (...args: never[]) => unknown) => {
  Object.defineProperty(srv.prototype, key, { value: hook, configurable: true });
};

const originalServerMode = process.env.SERVER_MODE;
const originalNodeEnv = process.env.NODE_ENV;

beforeEach(() => {
  process.env.SERVER_MODE = originalServerMode;
  process.env.NODE_ENV = originalNodeEnv;
});

describe("adapt and serve factories", () => {
  test("creates adaptor classes with metadata and lifecycle defaults", async () => {
    const TestAdaptor = adapt("serviceTestAdaptor", ({ env }) => ({
      token: env((env: { token: string }) => env.token),
    }));
    const DangerousAdaptor = dangerouslyAdapt("serviceTestDangerous", ({ service }) => ({
      otherService: service<Service>(),
    }));

    expect(TestAdaptor.refName).toBe("serviceTestAdaptor");
    expect(TestAdaptor[INJECT_META].token.type).toBe("env");
    expect(DangerousAdaptor[INJECT_META].otherService.type).toBe("service");

    const adaptor = new TestAdaptor();

    expect(adaptor.logger).toBeDefined();
    expect(await adaptor.onInit()).toBeUndefined();
    expect(await adaptor.onDestroy()).toBeUndefined();
  });

  test("runs sync lifecycle hooks on adaptors and services", async () => {
    const calls: string[] = [];
    class SyncAdaptor extends adapt("serviceTestSyncAdaptor" as const, () => ({})) {
      override onInit() {
        calls.push("adaptor:init");
      }
      override onDestroy() {
        calls.push("adaptor:destroy");
      }
    }
    class SyncParent extends serve("serviceTestSyncParent" as const, () => ({})) {
      override onInit() {
        calls.push("parent:init");
      }
      override onDestroy() {
        calls.push("parent:destroy");
      }
    }
    class SyncChild extends serve("serviceTestSyncChild" as const, () => ({}), SyncParent) {
      override onInit() {
        calls.push("child:init");
      }
      override async onDestroy() {
        await Promise.resolve();
        calls.push("child:destroy");
      }
    }

    const adaptor = new SyncAdaptor();
    await adaptor.onInit();
    await adaptor.onDestroy();

    const child = new SyncChild();
    await child._libsOnInit();
    await child._libsOnDestroy();

    expect(calls).toEqual([
      "adaptor:init",
      "adaptor:destroy",
      "parent:init",
      "child:init",
      "parent:destroy",
      "child:destroy",
    ]);
  });

  test("rejects _libsOnInit when a sync hook throws", async () => {
    class ThrowingParent extends serve("serviceTestSyncThrower" as const, () => ({})) {
      override onInit() {
        throw new Error("sync boom");
      }
    }
    class ThrowingChild extends serve("serviceTestSyncThrowerChild" as const, () => ({}), ThrowingParent) {}

    await expect(new ThrowingChild()._libsOnInit()).rejects.toThrow("sync boom");
  });

  test("creates plain services with lowerlized names, enabled flags, and lifecycle mixins", async () => {
    const calls: string[] = [];
    class ParentOne extends serve("parentOne" as const, () => ({})) {
      override async onInit() {
        calls.push("parentOne:init");
      }
      override async onServe() {
        calls.push("parentOne:serve");
      }
      override async onDestroy() {
        calls.push("parentOne:destroy");
      }
      parentOneMethod() {
        return "parent-one";
      }
    }
    class ParentTwo extends serve("parentTwo" as const, () => ({})) {
      override async onInit() {
        calls.push("parentTwo:init");
      }
    }
    process.env.SERVER_MODE = "batch";
    class ChildService extends serve(
      "ServiceTestChild" as const,
      { serverMode: "batch" },
      ({ use }) => ({ childUse: use<string>() }),
      ParentOne,
      ParentTwo,
    ) {
      override async onInit() {
        calls.push("child:init");
      }
      override onServe() {
        calls.push("child:serve");
      }
      override async onDestroy() {
        calls.push("child:destroy");
      }
      childMethod() {
        return (this as unknown as ServiceInstance).parentOneMethod?.();
      }
    }

    const child = new ChildService();

    expect(ChildService.refName as string).toBe("serviceTestChild");
    expect(ChildService.type).toBe("plain");
    expect(ChildService.enabled).toBe(true);
    expect(ChildService[INJECT_META].childUse.type).toBe("use");
    expect(child.childMethod()).toBe("parent-one");

    await child._libsOnInit();
    await child._libsOnServe();
    await child._libsOnDestroy();

    expect(calls).toEqual([
      "parentOne:init",
      "parentTwo:init",
      "child:init",
      "parentOne:serve",
      "child:serve",
      "parentOne:destroy",
      "child:destroy",
    ]);
  });

  test("resolves a thunk enabled option once, on first read", () => {
    let evaluations = 0;
    let allowed = false;
    class LazyService extends serve(
      "serviceTestLazyEnabled" as const,
      {
        enabled: () => {
          evaluations += 1;
          return allowed;
        },
      },
      () => ({}),
    ) {}

    expect(evaluations).toBe(0);
    allowed = true;
    expect(LazyService.enabled).toBe(true);
    allowed = false;
    expect(LazyService.enabled).toBe(true);
    expect(evaluations).toBe(1);
  });

  test("keeps a falsy thunk result cached", () => {
    class DisabledService extends serve("serviceTestLazyDisabled" as const, { enabled: () => false }, () => ({})) {}

    expect(DisabledService.enabled).toBe(false);
    expect(DisabledService.enabled).toBe(false);
  });

  test("reads SERVER_MODE when enabled is read, not when serve() runs", () => {
    delete process.env.SERVER_MODE;
    class LateBatchService extends serve("serviceTestLateBatch" as const, { serverMode: "batch" }, () => ({})) {}

    process.env.SERVER_MODE = "federation";
    expect(LateBatchService.enabled).toBe(false);
    process.env.SERVER_MODE = "batch";
    expect(LateBatchService.enabled).toBe(true);
  });

  test("mounts every mode where SERVER_MODE is unset, as a server takes an unset mode to be all", () => {
    delete process.env.SERVER_MODE;
    class UnsetBatchService extends serve("serviceTestUnsetBatch" as const, { serverMode: "batch" }, () => ({})) {}

    expect(UnsetBatchService.enabled).toBe(true);
  });

  test("answers each read with the SERVER_MODE in effect then", () => {
    class FederationService extends serve(
      "serviceTestFederationOnly" as const,
      { serverMode: "federation" },
      () => ({}),
    ) {}
    class AnyModeService extends serve("serviceTestAnyMode" as const, {}, () => ({})) {}

    process.env.SERVER_MODE = "federation";
    expect(FederationService.enabled).toBe(true);
    process.env.SERVER_MODE = "all";
    expect(FederationService.enabled).toBe(true);
    process.env.SERVER_MODE = "batch";
    expect(FederationService.enabled).toBe(false);
    expect(AnyModeService.enabled).toBe(true);
  });

  test("lets an explicit enabled win over serverMode", () => {
    process.env.SERVER_MODE = "federation";
    class ForcedService extends serve(
      "serviceTestForcedBatch" as const,
      { enabled: true, serverMode: "batch" },
      () => ({}),
    ) {}

    expect(ForcedService.enabled).toBe(true);
  });

  test("creates database services with database injection metadata", () => {
    class DbService extends serve(testItemDatabase, () => ({})) {}
    const injectMeta = DbService[INJECT_META] as Record<string, InjectInfo>;

    expect(DbService.refName).toBe("serviceTestItem");
    expect(DbService.type).toBe("database");
    expect(injectMeta.serviceTestItemModel?.type).toBe("database");
    expect(injectMeta.__databaseModel?.type).toBe("database");
  });
});

describe("fields of a composed library service", () => {
  class BaseLibService extends serve("serviceTestBaseLib" as const, () => ({})) {
    #opened = 0;
    readonly opened = new Map<string, number>();
    label = () => "base";
    open(id: string) {
      this.#opened += 1;
      this.opened.set(id, this.#opened);
      return this.#opened;
    }
  }
  class SendingService extends serve("serviceTestSending" as const, () => ({})) {
    send() {
      return "sent";
    }
  }
  class MiddleLibService extends serve("serviceTestMiddleLib" as const, () => ({}), BaseLibService) {
    limit = 10;
    name = "middle";
  }

  test("reach the app's service, private ones included, and each instance has its own", () => {
    class AppService extends serve("serviceTestFields" as const, () => ({}), MiddleLibService) {
      name = "app";
    }
    const first = new AppService() as unknown as MiddleLibService & BaseLibService;
    const second = new AppService() as unknown as MiddleLibService & BaseLibService;

    expect(first).toBeInstanceOf(AppService);
    expect([first.limit, first.name, first.label()]).toEqual([10, "app", "base"]);
    expect([first.open("a"), first.open("b"), second.open("a")]).toEqual([1, 2, 1]);
    expect([...first.opened]).toEqual([
      ["a", 1],
      ["b", 2],
    ]);
    expect(first.logger).toBeDefined();
  });

  test("a library reached by two others is set up once", () => {
    class OtherLibService extends serve("serviceTestOtherLib" as const, () => ({}), BaseLibService) {}
    class AppService extends serve("serviceTestTwoWays" as const, () => ({}), MiddleLibService, OtherLibService) {}

    expect((new AppService() as unknown as BaseLibService).open("a")).toBe(1);
  });

  test("a method that overrides a library's field is the one called", () => {
    class AppService extends serve("serviceTestOverride" as const, () => ({}), BaseLibService) {
      label() {
        return "app";
      }
    }

    expect(new AppService().label()).toBe("app");
  });

  test("a member a library only declares hides neither another library's method nor the app's", () => {
    class DeclaringService extends serve("serviceTestDeclaring" as const, () => ({})) {
      label!: () => string;
      send!: () => string;
    }
    class AppService extends serve("serviceTestDeclared" as const, () => ({}), SendingService, DeclaringService) {
      label() {
        return "app";
      }
    }
    const app = new AppService() as unknown as DeclaringService;

    expect([app.label(), app.send()]).toEqual(["app", "sent"]);
  });

  test("a service that a library's field constructs is one of its own", () => {
    class HelperService extends serve("serviceTestHelper" as const, () => ({}), BaseLibService) {}
    class HoldingService extends serve("serviceTestHolding" as const, () => ({})) {
      helper = new HelperService();
    }
    class AppService extends serve("serviceTestHolder" as const, () => ({}), HoldingService) {}
    const app = new AppService() as unknown as HoldingService;

    expect(app.helper).toBeInstanceOf(HelperService);
    expect(Object.is(app.helper, app)).toBe(false);
  });
});

describe("service extension contracts", () => {
  class ParentService extends serve(testItemDatabase, ({ use }) => ({ parentUse: use<string>() })) {
    parentCallsChildMethod() {
      return (this as unknown as ServiceInstance).childOnlyMethod?.();
    }
    parentReadsChildProperty() {
      return (this as unknown as ServiceInstance).childToken;
    }
    async parentCallsChildDbHelper(id: string) {
      return await (this as unknown as ServiceInstance).getServiceTestItem(id);
    }
    async parentReturnsDoc() {
      return await (this as unknown as ServiceInstance).getServiceTestItem("parent-doc");
    }
    async parentReturnsDocs() {
      return await (this as unknown as ServiceInstance).listInCategory("notice");
    }
    collision() {
      return "parent";
    }
  }

  class SecondParentService extends serve(testItemDatabase, () => ({})) {
    secondParentMethod() {
      return "second-parent";
    }
  }

  class ChildService extends serve(
    testItemDatabase,
    ({ use }) => ({ childUse: use<string>() }),
    ParentService,
    SecondParentService,
  ) {
    childToken = "child-token";
    childOnlyMethod() {
      return "child-only";
    }
    childCallsParent() {
      const self = this as unknown as ServiceInstance;
      return `${self.parentCallsChildMethod?.()}:${self.secondParentMethod?.()}`;
    }
    override collision = () => "child";
  }

  test("parent methods run with the final child instance as this", async () => {
    const child = new ChildService() as unknown as ServiceInstance;
    const fakeDb = installDatabaseMethods(child);

    expect(child.parentCallsChildMethod?.()).toBe("child-only");
    expect(child.parentReadsChildProperty?.()).toBe("child-token");
    expect(await child.parentCallsChildDbHelper?.("id-1")).toMatchObject({ id: "id-1", title: "Alpha" });
    expect(child.childCallsParent?.()).toBe("child-only:second-parent");
    expect(child.collision?.()).toBe("child");
    expect(await child.parentReturnsDoc?.()).toMatchObject({ id: "parent-doc" });
    expect(await child.parentReturnsDocs?.()).toEqual([{ id: "doc-1", title: "Alpha", category: "notice", score: 10 }]);
    expect(fakeDb.calls.map((call) => call.method)).toEqual(["__get", "__get", "__list"]);
  });
});

describe("database service hook chains", () => {
  test("composes sync and async parent hooks around generated CRUD methods", async () => {
    const calls: string[] = [];
    class SyncParent extends serve(testItemDatabase, () => ({})) {}
    setTestHook(SyncParent, "_preCreate", ((data: TestItemDataInput) => {
      calls.push("sync:preCreate");
      return { ...data, syncPreCreate: true } as TestItemDataInput;
    }) as (...args: never[]) => unknown);
    setTestHook(SyncParent, "_postCreate", ((doc: TestItemDocInstance) => {
      calls.push("sync:postCreate");
      return { ...doc, syncPostCreate: true } as typeof doc;
    }) as (...args: never[]) => unknown);
    setTestHook(SyncParent, "_preUpdate", ((id: string, data: Partial<TestItemDocInstance>) => {
      calls.push(`sync:preUpdate:${id}`);
      return { ...data, syncPreUpdate: true } as typeof data;
    }) as (...args: never[]) => unknown);
    setTestHook(SyncParent, "_postUpdate", ((doc: TestItemDocInstance) => {
      calls.push("sync:postUpdate");
      return { ...doc, syncPostUpdate: true } as typeof doc;
    }) as (...args: never[]) => unknown);
    setTestHook(SyncParent, "_preRemove", ((id: string) => {
      calls.push(`sync:preRemove:${id}`);
    }) as (...args: never[]) => unknown);
    setTestHook(SyncParent, "_postRemove", ((doc: TestItemDocInstance) => {
      calls.push("sync:postRemove");
      return { ...doc, syncPostRemove: true } as typeof doc;
    }) as (...args: never[]) => unknown);
    class AsyncParent extends serve(testItemDatabase, () => ({})) {}
    setTestHook(AsyncParent, "_preCreate", (async (data: TestItemDataInput) => {
      calls.push("async:preCreate");
      return { ...data, asyncPreCreate: true } as TestItemDataInput;
    }) as (...args: never[]) => unknown);
    setTestHook(AsyncParent, "_postCreate", (async (doc: TestItemDocInstance) => {
      calls.push("async:postCreate");
      return { ...doc, asyncPostCreate: true } as typeof doc;
    }) as (...args: never[]) => unknown);
    class Child extends serve(testItemDatabase, () => ({}), SyncParent, AsyncParent) {}
    setTestHook(Child, "_preCreate", ((data: TestItemDataInput) => {
      calls.push("child:preCreate");
      return { ...data, childPreCreate: true } as TestItemDataInput;
    }) as (...args: never[]) => unknown);
    setTestHook(Child, "_postCreate", ((doc: TestItemDocInstance) => {
      calls.push("child:postCreate");
      return { ...doc, childPostCreate: true } as typeof doc;
    }) as (...args: never[]) => unknown);
    const child = new Child() as unknown as ServiceInstance;
    const fakeDb = installDatabaseMethods(child);

    const created = await child.createServiceTestItem({ title: "Created" } as never);
    const updated = await child.updateServiceTestItem("u-1", { title: "Updated" } as never);
    const removed = await child.removeServiceTestItem("r-1");

    expect(created).toMatchObject({
      syncPreCreate: true,
      asyncPreCreate: true,
      childPreCreate: true,
      syncPostCreate: true,
      asyncPostCreate: true,
      childPostCreate: true,
    });
    expect(updated).toMatchObject({ syncPreUpdate: true, syncPostUpdate: true });
    expect(removed).toMatchObject({ removed: true, syncPostRemove: true });
    expect(fakeDb.calls.find((call) => call.method === "__create")?.args[0]).toMatchObject({
      syncPreCreate: true,
      asyncPreCreate: true,
      childPreCreate: true,
    });
    expect(calls).toEqual([
      "sync:preCreate",
      "async:preCreate",
      "child:preCreate",
      "sync:postCreate",
      "async:postCreate",
      "child:postCreate",
      "sync:preUpdate:u-1",
      "sync:postUpdate",
      "sync:preRemove:r-1",
      "sync:postRemove",
    ]);
  });

  test("propagates parent hook errors before writes continue", async () => {
    class ThrowingParent extends serve(testItemDatabase, () => ({})) {}
    setTestHook(ThrowingParent, "_preCreate", ((data: TestItemDataInput) => {
      void data;
      throw new Error("parent pre create failed");
    }) as (...args: never[]) => unknown);
    class Child extends serve(testItemDatabase, () => ({}), ThrowingParent) {}
    const child = new Child() as unknown as ServiceInstance;
    const fakeDb = installDatabaseMethods(child);

    await expect(child.createServiceTestItem({ title: "Never" } as never)).rejects.toThrow("parent pre create failed");
    expect(fakeDb.calls.some((call) => call.method === "__create")).toBe(false);
  });
});

describe("dependency injection resolution", () => {
  const makeFakeCache = () => {
    const values = new Map<string, unknown>();
    const hashValues = new Map<string, Map<string, unknown>>();
    const calls: CallRecord[] = [];
    const cache = {
      calls,
      async get(topic: string, key: string) {
        calls.push({ method: "get", args: [topic, key] });
        return values.has(`${topic}:${key}`) ? values.get(`${topic}:${key}`) : null;
      },
      async set(topic: string, key: string, value: unknown, option?: CacheSetOptions) {
        calls.push({ method: "set", args: [topic, key, value, option] });
        values.set(`${topic}:${key}`, value);
      },
      async delete(topic: string, key: string) {
        calls.push({ method: "delete", args: [topic, key] });
        values.delete(`${topic}:${key}`);
      },
      async hget(topic: string, prop: string, key: string) {
        calls.push({ method: "hget", args: [topic, prop, key] });
        return hashValues.get(`${topic}:${prop}`)?.get(key);
      },
      async hset(topic: string, prop: string, key: string, value: unknown, option?: CacheSetOptions) {
        calls.push({ method: "hset", args: [topic, prop, key, value, option] });
        const hashKey = `${topic}:${prop}`;
        const map = hashValues.get(hashKey) ?? new Map<string, unknown>();
        map.set(key, value);
        hashValues.set(hashKey, map);
      },
      async hsetIfAbsent(topic: string, prop: string, key: string, value: unknown, option?: CacheSetOptions) {
        calls.push({ method: "hsetIfAbsent", args: [topic, prop, key, value, option] });
        const hashKey = `${topic}:${prop}`;
        const map = hashValues.get(hashKey) ?? new Map<string, unknown>();
        if (map.has(key)) return false;
        map.set(key, value);
        hashValues.set(hashKey, map);
        return true;
      },
      async hdelete(topic: string, prop: string, key: string) {
        calls.push({ method: "hdelete", args: [topic, prop, key] });
        hashValues.get(`${topic}:${prop}`)?.delete(key);
      },
      async hkeys(topic: string, prop: string) {
        calls.push({ method: "hkeys", args: [topic, prop] });
        return [...(hashValues.get(`${topic}:${prop}`)?.keys() ?? [])];
      },
      async hentries(topic: string, prop: string) {
        calls.push({ method: "hentries", args: [topic, prop] });
        return [...(hashValues.get(`${topic}:${prop}`)?.entries() ?? [])];
      },
      async hclear(topic: string, prop: string) {
        calls.push({ method: "hclear", args: [topic, prop] });
        hashValues.delete(`${topic}:${prop}`);
      },
    };
    return cache as CacheAdaptor & { calls: CallRecord[] };
  };

  test("validates memory injection options", () => {
    const builder = injectionBuilder("serviceTestInject");

    expect(() =>
      builder.memory(String, {
        local: true,
        get: (value: string | null) => value,
        set: (value: unknown) => String(value),
      }),
    ).toThrow("get and set should not be provided");
    expect(() => builder.memory(String, { get: (value: unknown) => value })).toThrow("get and set should be both");
    expect(() => builder.memory(Map)).toThrow("of should be provided");
  });

  test("carries a structured memory value as text so both caches hold the same thing", async () => {
    const cache = makeFakeCache();
    class CacheAdaptorRef extends adapt("solidCache") {}
    const registry = getDefaultInjectRegistry();
    registry.adaptorCls.set("solidCache", CacheAdaptorRef);
    registry.adaptor.set(CacheAdaptorRef, cache as unknown as Adaptor);

    class StateService extends serve("serviceTestState" as const, ({ memory }) => ({
      participants: memory(Map, { of: CallStateInput }),
    })) {}
    const instance = new StateService() as StateService & {
      participants: {
        get: (key: string) => Promise<{ status: string; muted: boolean } | undefined>;
        set: (key: string, value: { status: string; muted: boolean }) => Promise<void>;
        entries: () => Promise<[string, { status: string; muted: boolean }][]>;
      };
    };
    await InjectInfo.resolveInjection(instance, StateService, registry, {} as never);

    await instance.participants.set("user-1", { status: "speaking", muted: false });

    // Redis coerces an object to "[object Object]" while the sqlite cache JSONs it, so objects must leave encoded.
    const stored = cache.calls.at(-1)?.args[3];
    expect(typeof stored).toBe("string");
    expect(JSON.parse(stored as string)).toMatchObject({ status: "speaking", muted: false });
    const participant = await instance.participants.get("user-1");
    expect(participant).toMatchObject({ status: "speaking", muted: false });
    expect(participant).toBeInstanceOf(CallStateInput);
    expect(await instance.participants.entries()).toEqual([["user-1", expect.any(CallStateInput)]]);
  });

  test("keeps each service's memory its own and applies the declared get, set and default", async () => {
    const cache = makeFakeCache();
    class CacheAdaptorRef extends adapt("solidCache") {}
    const registry = getDefaultInjectRegistry();
    registry.adaptorCls.set("solidCache", CacheAdaptorRef);
    registry.adaptor.set(CacheAdaptorRef, cache as unknown as Adaptor);

    class FirstService extends serve("serviceTestFirst" as const, ({ memory }) => ({
      token: memory(String),
      counter: memory(Int, { default: 7 }),
      tags: memory(Map, {
        of: String,
        get: (value: string) => value.split(","),
        set: (tags: string[]) => tags.join(","),
      }),
      seen: memory(Map, { of: Int, local: true }),
    })) {}
    class SecondService extends serve("serviceTestSecond" as const, ({ memory }) => ({ token: memory(String) })) {}
    const first = new FirstService();
    const second = new SecondService();
    await InjectInfo.resolveInjection(first, FirstService, registry, {} as never);
    await InjectInfo.resolveInjection(second, SecondService, registry, {} as never);

    await first.token.set("first");
    await second.token.set("second");
    expect(await first.token.get()).toBe("first");
    expect(await second.token.get()).toBe("second");

    expect(await first.counter.get()).toBe(7);

    await first.tags.set("post-1", ["a", "b"]);
    expect(cache.calls.at(-1)?.args[3]).toBe("a,b");
    expect(await first.tags.get("post-1")).toEqual(["a", "b"]);
    expect(await first.tags.entries()).toEqual([["post-1", ["a", "b"]]]);

    expect(first.seen).toBeInstanceOf(Map);
  });

  test("resolves use, env, plug, service, database, signal, and memory injections", async () => {
    const cache = makeFakeCache();
    class CacheAdaptorRef extends adapt("solidCache") {}
    class PlugAdaptor extends adapt("serviceTestPlug") {
      value = "plug-value";
    }
    class DepService extends serve("dep" as const, () => ({})) {
      dep = "service-value";
    }
    class SignalRef {}
    const signal = { ping: () => "pong" } as unknown as ServerSignal;
    const database = makeFakeDatabaseModel();
    const registry = getDefaultInjectRegistry();
    const cacheAdaptor = cache as unknown as Adaptor;
    const plugAdaptor = new PlugAdaptor();
    const depService = new DepService();

    registry.uses.set("plainUse", "use-value");
    registry.adaptorCls.set("solidCache", CacheAdaptorRef);
    registry.adaptor.set(CacheAdaptorRef, cacheAdaptor);
    registry.adaptor.set(PlugAdaptor, plugAdaptor);
    registry.serviceCls.set("dep", DepService);
    registry.service.set(DepService, depService);
    registry.serverSignalCls.set("testSignal", SignalRef as unknown as ServerSignalCls);
    registry.serverSignal.set(SignalRef as unknown as ServerSignalCls, signal);
    registry.adaptorCls.set(
      "serviceTestItemModel",
      class ServiceTestItemModelAdaptor extends adapt("serviceTestItemModel") {},
    );
    const dbAdaptorCls = registry.adaptorCls.get("serviceTestItemModel") as AdaptorCls;
    registry.adaptor.set(dbAdaptorCls, database as unknown as Adaptor);

    class TargetService extends serve("serviceTestTarget" as const, ({ use, env, plug, service, signal, memory }) => ({
      plainUse: use<string>(),
      envValue: env((env: { envValue: string }) => env.envValue),
      plugValue: plug(PlugAdaptor, (adaptor) => adaptor.value),
      depService: service<DepService>(),
      testSignal: signal<typeof signal>(),
      localCounter: memory(Int, { local: true, default: 3 }),
      remoteValue: memory(String, { ttl: 3_600_000 }),
      remoteMap: memory(Map, { of: String, ttl: 3_600_000 }),
    })) {}
    Object.assign(TargetService[INJECT_META], {
      serviceTestItemModel: new InjectInfo("database", { parentRefName: "serviceTestItem" }),
    });
    const instance = new TargetService() as TargetService & {
      plainUse: string;
      envValue: string;
      plugValue: string;
      depService: DepService;
      testSignal: typeof signal;
      localCounter: number;
      remoteValue: {
        get: () => Promise<string | null>;
        set: (value: string, option?: CacheSetOptions) => Promise<void>;
        delete: () => Promise<void>;
      };
      remoteMap: {
        get: (key: string) => Promise<string | undefined>;
        set: (key: string, value: string, option?: CacheSetOptions) => Promise<void>;
        delete: (key: string) => Promise<void>;
        getOrInsert: (key: string, value: string, option?: CacheSetOptions) => Promise<string>;
        getOrInsertComputed: (
          key: string,
          compute: (key: string) => string | Promise<string>,
          option?: CacheSetOptions,
        ) => Promise<string>;
        keys: () => Promise<string[]>;
        entries: () => Promise<[string, string][]>;
        forEach: (callback: (value: string, key: string) => void | Promise<void>) => Promise<void>;
        clear: () => Promise<void>;
      };
      serviceTestItemModel: typeof database;
    };
    type RemoteMapGetValue = Awaited<ReturnType<TargetService["remoteMap"]["get"]>>;
    type _RemoteMapGetReturnsOptionalString = Expect<Equal<RemoteMapGetValue, string | undefined>>;
    type RemoteMapEntriesValue = Awaited<ReturnType<TargetService["remoteMap"]["entries"]>>;
    type _RemoteMapEntriesReturnsStringTuples = Expect<Equal<RemoteMapEntriesValue, [string, string][]>>;
    type RemoteMapSetOption = Parameters<TargetService["remoteMap"]["set"]>[2];
    type _RemoteMapSetAcceptsCacheOption = Expect<Equal<RemoteMapSetOption, CacheSetOptions | undefined>>;

    await InjectInfo.resolveInjection(instance, TargetService, registry, { envValue: "env-value" } as never);

    expect(instance.plainUse).toBe("use-value");
    expect(instance.envValue).toBe("env-value");
    expect(instance.plugValue as string).toBe("plug-value");
    expect(instance.depService).toBe(depService);
    expect(instance.testSignal as ServerSignal).toBe(signal);
    expect(instance.localCounter).toBe(3);
    instance.localCounter = 4;
    expect(instance.localCounter).toBe(4);
    expect(instance.serviceTestItemModel).toBe(database);

    await instance.remoteValue.set("hello");
    let lastCacheCall = cache.calls.at(-1);
    expect(lastCacheCall?.method).toBe("set");
    expect(lastCacheCall?.args.slice(0, 3)).toEqual(["akan:memory:serviceTestTarget", "remoteValue", "hello"]);
    const expireAtOf = (call = cache.calls.at(-1), idx = 3) =>
      Math.round((call?.args[idx] as CacheSetOptions | undefined)?.expireAt?.diff(dayjs(), "minute", true) ?? 0);
    expect(expireAtOf(lastCacheCall)).toBe(60);
    expect(await instance.remoteValue.get()).toBe("hello");
    await instance.remoteValue.delete();
    expect(await instance.remoteValue.get()).toBeNull();
    const setOption = { expireAt: dayjs().add(2, "hour") };
    await instance.remoteMap.set("ko", "안녕", setOption);
    lastCacheCall = cache.calls.at(-1);
    expect(lastCacheCall?.method).toBe("hset");
    expect(lastCacheCall?.args.slice(0, 4)).toEqual(["akan:memory:serviceTestTarget", "remoteMap", "ko", "안녕"]);
    expect(lastCacheCall?.args[4]).toBe(setOption);
    expect(await instance.remoteMap.get("ko")).toBe("안녕");
    await instance.remoteMap.delete("ko");
    expect(await instance.remoteMap.get("ko")).toBeUndefined();
    expect(await instance.remoteMap.getOrInsert("ko", "다시 안녕")).toBe("다시 안녕");
    expect(expireAtOf(cache.calls.at(-1), 4)).toBe(60);
    const hsetCountAfterInsert = cache.calls.filter((call) => call.method === "hset").length;
    expect(await instance.remoteMap.getOrInsert("ko", "덮어쓰기")).toBe("다시 안녕");
    expect(cache.calls.filter((call) => call.method === "hset")).toHaveLength(hsetCountAfterInsert);
    const computedOption = { expireAt: dayjs().add(3, "hour") };
    expect(await instance.remoteMap.getOrInsertComputed("en", async (key) => `hello:${key}`, computedOption)).toBe(
      "hello:en",
    );
    expect(cache.calls.at(-1)?.args[4]).toBe(computedOption);
    const hsetCountAfterComputed = cache.calls.filter((call) => call.method === "hset").length;
    expect(await instance.remoteMap.getOrInsertComputed("en", () => "overwrite")).toBe("hello:en");
    expect(cache.calls.filter((call) => call.method === "hset")).toHaveLength(hsetCountAfterComputed);
    expect(await instance.remoteMap.keys()).toEqual(["ko", "en"]);
    expect(await instance.remoteMap.entries()).toEqual([
      ["ko", "다시 안녕"],
      ["en", "hello:en"],
    ]);
    const seen: string[] = [];
    await instance.remoteMap.forEach((value, key) => {
      seen.push(`${key}:${value}`);
    });
    expect(seen).toEqual(["ko:다시 안녕", "en:hello:en"]);
    await instance.remoteMap.clear();
    expect(await instance.remoteMap.keys()).toEqual([]);
    expect(cache.calls.map((call) => call.method)).toContain("hdelete");
    expect(cache.calls.map((call) => call.method)).toContain("hclear");

    expect(Object.getOwnPropertyDescriptor(instance, "plainUse")).toMatchObject({ enumerable: true, writable: false });
  });

  test("throws meaningful errors for missing or badly named injections", async () => {
    const registry = getDefaultInjectRegistry();
    class BadServiceKey extends serve("badServiceKey" as const, () => ({})) {}
    Object.assign(BadServiceKey[INJECT_META], { dep: injectionBuilder("badServiceKey").service<Service>() });

    await expect(
      InjectInfo.resolveInjection(new BadServiceKey(), BadServiceKey, registry, {} as never),
    ).rejects.toThrow("Service inject key must end");

    class BadSignalKey extends serve("badSignalKey" as const, () => ({})) {}
    Object.assign(BadSignalKey[INJECT_META], { dep: injectionBuilder("badSignalKey").signal<ServerSignal>() });

    await expect(InjectInfo.resolveInjection(new BadSignalKey(), BadSignalKey, registry, {} as never)).rejects.toThrow(
      "Signal inject key must end",
    );

    class MissingUse extends serve("missingUse" as const, ({ use }) => ({ missing: use<string>() })) {}
    await expect(InjectInfo.resolveInjection(new MissingUse(), MissingUse, registry, {} as never)).rejects.toThrow(
      'use "missing" has not been initialized',
    );

    class MissingMemory extends serve("missingMemory" as const, ({ memory }) => ({ value: memory(String) })) {}
    await expect(
      InjectInfo.resolveInjection(new MissingMemory(), MissingMemory, registry, {} as never),
    ).rejects.toThrow("Cache adaptor role is not registered");
  });

  test("binds the server's database adaptor, which a service's transaction and afterCommit go through", async () => {
    const calls: string[] = [];
    const database = {
      transaction: async <T>(fn: () => PromiseOrObject<T>) => {
        calls.push("begin");
        const value = await fn();
        calls.push("commit");
        return value;
      },
      afterCommit: async (fn: () => PromiseOrObject<void>) => {
        calls.push("afterCommit");
        await fn();
      },
    };
    class DatabaseRef extends adapt("sqliteDatabase") {}
    const registry = getDefaultInjectRegistry();
    registry.adaptorRole.set(DatabaseAdaptorRole, DatabaseRef);
    registry.adaptor.set(DatabaseRef, database as unknown as Adaptor);
    class LedgerService extends serve("serviceTestLedger" as const, () => ({})) {}
    const ledger = new LedgerService();
    InjectInfo.bindDatabase(ledger, registry);

    const total = await ledger.transaction(async () => 3);
    type _TransactionAnswersItsValue = Expect<Equal<typeof total, number>>;
    class LibLedgerService extends serve(testItemDatabase, () => ({})) {}
    class AppLedgerService extends serve(testItemDatabase, () => ({}), LibLedgerService) {}
    const settle = (service: AppLedgerService) => service.transaction(async () => 3);
    type _ExtendedServiceAnswersItsValue = Expect<Equal<Awaited<ReturnType<typeof settle>>, number>>;
    expect(total).toBe(3);
    await ledger.afterCommit(() => {
      calls.push("hook");
    });
    expect(calls).toEqual(["begin", "commit", "afterCommit", "hook"]);
    expect(Object.keys(ledger)).not.toContain("__database");
  });

  test("refuses a transaction on a service no server booted", async () => {
    class LoneService extends serve("serviceTestLone" as const, () => ({})) {}
    const lone = new LoneService();
    InjectInfo.bindDatabase(lone, getDefaultInjectRegistry());
    await expect(lone.transaction(async () => 1)).rejects.toThrow("LoneService.transaction() has no database");
    await expect(lone.afterCommit(() => undefined)).rejects.toThrow("LoneService.afterCommit() has no database");
    await expect(lone.transaction(async () => 1)).rejects.toThrow(InjectError);
    await expect(lone.transaction(async () => 1)).rejects.toMatchObject({ code: "notInitialized" });
  });
});

describe("ServiceModel generated methods", () => {
  test("creates service modules and merges srv maps", () => {
    class BaseSrv extends serve("baseSrv" as const, () => ({})) {}
    class OtherSrv extends serve("otherSrv" as const, () => ({})) {}

    const base = ServiceModel.from(BaseSrv);
    const other = ServiceModel.from(OtherSrv);
    const merged = base.with(other);
    const model = ServiceModel.fromModel(BaseSrv, testItemConstant, testItemDatabase);

    expect(base.srv).toBe(BaseSrv);
    expect(Object.keys(base.srvMap)).toEqual(["baseSrvService"]);
    expect(Object.keys(merged.srvMap).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))).toEqual([
      "baseSrvService",
      "otherSrvService",
    ]);
    expect(model.cnst).toBe(testItemConstant);
    expect(model.db).toBe(testItemDatabase);
  });

  test("delegates generated CRUD methods to database model", async () => {
    const fakeDb = makeFakeDatabaseModel();
    const service = { __databaseModel: fakeDb } as unknown as RuntimeServiceInstance;
    Object.assign(service, dbMethods);

    expect(await service.getServiceTestItem("g-1")).toMatchObject({ id: "g-1" });
    expect(await service.loadServiceTestItem("l-1")).toMatchObject({ id: "l-1" });
    expect(await service.loadServiceTestItemMany(["a", "b"])).toHaveLength(2);
    expect(fakeDb.calls.map((call) => call.method)).toEqual(["__get", "__load", "__loadMany"]);
  });

  test("delegates listener registration to database model", () => {
    const fakeDb = makeFakeDatabaseModel();
    const service = { __databaseModel: fakeDb } as unknown as RuntimeServiceInstance;
    Object.assign(service, dbMethods);
    const listener = () => undefined;

    const unlistenPre = service.listenPre("save", listener);
    const unlistenPost = service.listenPost("save", listener);
    unlistenPre();
    unlistenPost();

    expect(fakeDb.calls.map((call) => call.method)).toEqual(["listenPre", "listenPost", "unlistenPre", "unlistenPost"]);
  });
});

describe("filter query and sort utility methods", () => {
  test("generates all filter utility methods from a FilterInfo query", async () => {
    const fakeDb = makeFakeDatabaseModel();
    const service = { __databaseModel: fakeDb } as unknown as RuntimeServiceInstance;
    Object.assign(service, dbMethods, filterMethods);

    expect(service.queryInCategory("notice")).toEqual({ category: "notice" });
    expect(service.queryInCategory(undefined)).toEqual({ category: undefined });
    expect(await service.listInCategory("notice", { limit: 2, sort: "scoreHigh" })).toHaveLength(1);
    expect(await service.listIdsInCategory("notice", { skip: 1 })).toEqual(["doc-1"]);
    expect(await service.findInCategory("notice", { select: { title: true } })).toMatchObject({
      title: "Alpha",
    });
    expect(await service.findIdInCategory("notice")).toBe("doc-1");
    expect(await service.pickInCategory("notice")).toMatchObject({ id: "doc-1" });
    expect(await service.pickIdInCategory("notice")).toBe("doc-1");
    expect(await service.existsInCategory("notice")).toBe("doc-1");
    expect(await service.countInCategory("notice")).toBe(1);
    expect(await service.insightInCategory("notice")).toEqual({ count: 1 });

    expect(fakeDb.calls).toEqual([
      { method: "__list", args: [{ category: "notice" }, { limit: 2, sort: "scoreHigh" }] },
      { method: "__listIds", args: [{ category: "notice" }, { skip: 1 }] },
      { method: "__find", args: [{ category: "notice" }, { select: { title: true } }] },
      { method: "__findId", args: [{ category: "notice" }, {}] },
      { method: "__pick", args: [{ category: "notice" }, {}] },
      { method: "__pickId", args: [{ category: "notice" }, {}] },
      { method: "__exists", args: [{ category: "notice" }] },
      { method: "__count", args: [{ category: "notice" }] },
      { method: "__insight", args: [{ category: "notice" }] },
    ]);
  });

  test("keeps final ordinary objects as query args instead of query options", async () => {
    const fakeDb = makeFakeDatabaseModel();
    const service = { __databaseModel: fakeDb } as unknown as RuntimeServiceInstance;
    Object.assign(service, dbMethods, metaFilterMethods);
    const meta = { select: "business-value", nested: { ok: true } };

    expect(service.queryWithMeta(meta)).toEqual({ meta });
    await service.listWithMeta(meta);

    expect(fakeDb.calls).toEqual([{ method: "__list", args: [{ meta }, {}] }]);
  });

  test("reads a trailing query option the way the runtime filter methods do", async () => {
    const fakeDb = makeFakeDatabaseModel();
    const service = { __databaseModel: fakeDb } as unknown as RuntimeServiceInstance;
    Object.assign(service, dbMethods, filterMethods);

    await service.listInCategory("notice", { sample: 2 });
    await service.listInCategory({ sort: null, limit: null });
    await service.countInCategory();

    expect(fakeDb.calls).toEqual([
      { method: "__list", args: [{ category: "notice" }, { sample: 2 }] },
      { method: "__list", args: [{ category: undefined }, { sort: null, limit: null }] },
      { method: "__count", args: [{ category: undefined }] },
    ]);
  });

  test("hands a filter's query the query helper", async () => {
    const fakeDb = makeFakeDatabaseModel();
    const service = { __databaseModel: fakeDb } as unknown as RuntimeServiceInstance;
    Object.assign(service, dbMethods, scoreFilterMethods);
    const scoreAboveThree = { score: { kind: "op", op: "gt", value: 3 } };

    expect(service.queryScoredAbove(3)).toEqual(scoreAboveThree);
    await service.existsScoredAbove(3);

    expect(fakeDb.calls).toEqual([{ method: "__exists", args: [scoreAboveThree] }]);
  });
});
