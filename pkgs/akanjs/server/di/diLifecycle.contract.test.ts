import { describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AkanError, type BaseEnv, DatabaseModes, getEnv, resetEnvCache } from "akanjs/base";
import { type ConstantCls, type ConstantModel, ConstantRegistry, via } from "akanjs/constant";
import { by, type DatabaseCls, DatabaseRegistry, from, into } from "akanjs/document";
import {
  adapt,
  AgentSecret,
  InjectError,
  type LlmAdaptor,
  LlmAdaptorRole,
  PostgresDatabase,
  serve,
  ServiceModel,
  SolidPubSub,
} from "akanjs/service";
import { endpoint } from "../../signal/endpoint";
import type { EndpointBuilder } from "../../signal/endpointInfo";
import { Public } from "../../signal/guards";
import { internal } from "../../signal/internal";
import { serverSignal } from "../../signal/serverSignal";
import { SignalFailure } from "../../signal/SignalFailure";
import { DatabaseSignal, ServiceSignal } from "../../signal/signalRegistry";
import { slice } from "../../signal/slice";
import { TestFolders } from "../../test/testFolders";
import { AkanLib, type AkanLibProps, type DatabaseModule, type ServiceModule } from "../akanLib";
import { AkanOption } from "../akanOption";
import { AkanResponse, HostBasePathWebProxy, LocaleWebProxy, type WebProxy } from "../proxy";
import {
  makeSqliteEnv,
  serverResolverTestConstant,
  serverResolverTestDatabase,
  serverResolverTestModule,
  validId,
} from "../resolver/resolver.contract.fixture";
import type { DiLifecycle, DiLifecycleProps } from "./diLifecycle";
import { StageFailedError } from "./stageFailedError";

const loadDiLifecycle = async (appName: string) => {
  process.env.AKAN_PUBLIC_APP_NAME = appName;
  process.env.AKAN_PUBLIC_REPO_NAME = "akan";
  process.env.AKAN_PUBLIC_SERVE_DOMAIN = "example.com";
  process.env.AKAN_PUBLIC_ENV = "local";
  process.env.AKAN_PUBLIC_OPERATION_MODE = "local";
  process.env.SERVER_MODE = "all";
  process.env.NODE_ENV = "test";
  const { DiLifecycle } = await import("./diLifecycle");
  const { AgentTools } = await import("../mcp/AgentTools");
  //? AkanServer provides the agent tools role before it initializes a container; a bare one gets it here.
  return class ServedDiLifecycle extends DiLifecycle {
    readonly #props: DiLifecycleProps;
    constructor(props: DiLifecycleProps, ...libs: AkanLib[]) {
      super(props, ...libs);
      this.#props = props;
    }
    override async initializeAll() {
      AgentTools.provide(this, { env: this.#props.env, mcpOption: {}, mcpReadOnly: false });
      return await super.initializeAll();
    }
  };
};

const failureOf = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return error;
  }
};

const libOf = (
  name: string,
  option = new AkanOption(),
  parts: Partial<Pick<AkanLibProps, "databases" | "services" | "scalars">> = {},
) => new AkanLib(name, { databases: [], services: [], scalars: [], option, ...parts });

const serviceModule = (Service: Parameters<typeof ServiceModel.from>[0]): ServiceModule => {
  const service = ServiceModel.from(Service);
  class Endpoint extends endpoint(service, () => ({})) {}
  class Internal extends internal(service, () => ({})) {}
  class Signal extends serverSignal(Endpoint, Internal) {}
  return { service, signal: new ServiceSignal(Internal, Endpoint, Signal) };
};

const RelationTargetInput = via((f) => ({ url: f(String) }));
const RelationTargetObject = via(RelationTargetInput, () => ({}));
const RelationTargetLight = via(RelationTargetObject, ["url"] as const, () => ({}));
const RelationTargetFull = via(RelationTargetObject, RelationTargetLight, () => ({}));
const RelationTargetInsight = via(RelationTargetFull, () => ({}));
const relationTargetConstant = ConstantRegistry.buildModel(
  "diRelationTarget",
  RelationTargetInput,
  RelationTargetObject,
  RelationTargetFull,
  RelationTargetLight,
  RelationTargetInsight,
  { RelationTargetInput, RelationTargetObject, RelationTargetFull, RelationTargetLight, RelationTargetInsight },
);

const RelationHolderInput = via((f) => ({ label: f(String), screenshot: f(RelationTargetFull).optional() }));
const RelationHolderObject = via(RelationHolderInput, () => ({}));
const RelationHolderLight = via(RelationHolderObject, ["label"] as const, () => ({}));
const RelationHolderFull = via(RelationHolderObject, RelationHolderLight, () => ({}));
const RelationHolderInsight = via(RelationHolderFull, () => ({}));
const relationHolderConstant = ConstantRegistry.buildModel(
  "diRelationHolder",
  RelationHolderInput,
  RelationHolderObject,
  RelationHolderFull,
  RelationHolderLight,
  RelationHolderInsight,
  { RelationHolderInput, RelationHolderObject, RelationHolderFull, RelationHolderLight, RelationHolderInsight },
);

const databaseModuleOf = (
  constant: ConstantModel,
  option: { operationMode?: BaseEnv["operationMode"][]; remove?: false } = {},
): DatabaseModule => {
  const { refName, input, full, insight } = constant;
  class Filter extends from(full, () => ({ query: {}, sort: {} })) {}
  class Doc extends by(full) {}
  class Model extends into(Doc, Filter, constant, () => ({})) {}
  const database = DatabaseRegistry.buildModel(
    refName,
    input as unknown as DatabaseCls<InstanceType<typeof input>>,
    Doc,
    Model,
    constant.object,
    insight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
    Filter,
  );
  class Service extends serve(database, option, () => ({})) {}
  const service = ServiceModel.fromModel(Service, constant, database);
  class Internal extends internal(service, () => ({})) {}
  class Endpoint extends endpoint(service, () => ({})) {}
  class Slice extends slice(
    service,
    { guards: { root: Public, get: Public, cru: Public, ...(option.remove === false ? { remove: false } : {}) } },
    () => ({}),
  ) {}
  class Signal extends serverSignal(Endpoint, Internal) {}
  return { constant, database, service, signal: new DatabaseSignal(Internal, Endpoint, Slice, Signal) };
};

const NameHolderInput = via((f) => ({ label: f(String) }));
const NameHolderObject = via(NameHolderInput, () => ({}));
const NameHolderLight = via(NameHolderObject, ["label"] as const, () => ({}));
const NameHolderFull = via(NameHolderObject, NameHolderLight, () => ({}));
const NameHolderInsight = via(NameHolderFull, () => ({}));
const nameHolderConstant = ConstantRegistry.buildModel(
  "diNameHolder",
  NameHolderInput,
  NameHolderObject,
  NameHolderFull,
  NameHolderLight,
  NameHolderInsight,
  { NameHolderInput, NameHolderObject, NameHolderFull, NameHolderLight, NameHolderInsight },
);

describe("DiLifecycle declaration-to-runtime contract", () => {
  test("prepends default web proxies before library proxies", async () => {
    const DiLifecycle = await loadDiLifecycle("serverLifecycle");

    class CustomWebProxy implements WebProxy {
      static readonly refName = "CustomWebProxy";
      use() {
        return AkanResponse.next();
      }
    }

    const lib = libOf("serverLifecycleTest", new AkanOption().applyWebProxy(CustomWebProxy));
    const lifecycle = new DiLifecycle({ env: {} }, lib);

    expect(lifecycle.webProxies).toEqual([LocaleWebProxy, HostBasePathWebProxy, CustomWebProxy]);
  });

  test("assembles AkanLib declarations into registry, live services, and routes", async () => {
    const DiLifecycle = await loadDiLifecycle("serverLifecycle");

    const tmp = await mkdtemp(join(tmpdir(), "akan-server-di-"));
    const lib = libOf("serverLifecycleTest", new AkanOption(), { databases: [serverResolverTestModule()] });
    const lifecycle = new DiLifecycle({ env: makeSqliteEnv(tmp) }, lib);

    try {
      const routes = await lifecycle.initializeAll();

      expect(lifecycle.registry.adaptorCls.has("serverResolverTestItemModel")).toBe(true);
      expect(lifecycle.live.adaptor.has("serverResolverTestItemModel")).toBe(true);
      expect(lifecycle.registry.serviceCls.has("serverResolverTestItem")).toBe(true);
      expect(lifecycle.live.service.has("serverResolverTestItem")).toBe(true);
      expect(lifecycle.registry.serverSignalCls.has("serverResolverTestItemSignal")).toBe(true);
      expect(lifecycle.registry.internalCls.has("serverResolverTestItemInternal")).toBe(true);
      expect(lifecycle.live.internal.has("serverResolverTestItemInternal")).toBe(true);
      expect(lifecycle.registry.endpointCls.has("serverResolverTestItemEndpoint")).toBe(true);
      expect(lifecycle.live.sliceCls.has("serverResolverTestItem")).toBe(true);

      expect(Object.keys(routes.routes ?? {})).toEqual(
        expect.arrayContaining([
          "/getTitle/:id",
          "/serverResolverTestItem/updateTitle/:id",
          "/serverResolverTestItem/serverResolverTestItem/:serverResolverTestItemId",
          "/serverResolverTestItem/serverResolverTestItemListInCategory",
        ]),
      );
      expect(Object.keys(routes.wsRoutes ?? {})).toEqual(expect.arrayContaining(["roomFeed", "echoMessage"]));
      expect(routes.routeOptions?.["/getTitle/:id"]).toEqual({ globalPrefix: false });

      const service = lifecycle.live.service.get("serverResolverTestItem") as unknown as {
        createServerResolverTestItem(data: Record<string, unknown>): Promise<Record<string, unknown>>;
        listInCategory(...args: unknown[]): Promise<unknown[]>;
      };
      const created = await service.createServerResolverTestItem({
        ownerId: validId,
        category: "news",
        title: "Alpha",
        resolvedLabel: "resolved",
        count: 1,
        tags: ["featured"],
        nested: { label: "Nested" },
      });
      expect(created).toMatchObject({
        category: "news",
        parentPostCreate: true,
        childPostCreate: true,
      });
      expect(await service.listInCategory("news", false, { limit: 10 })).toHaveLength(1);

      const websocket = lifecycle.registry.adaptor.get(SolidPubSub) as SolidPubSub | undefined;
      expect(websocket).toBeDefined();
    } finally {
      await lifecycle.destroyAll();
      await TestFolders.remove(tmp);
    }
  });

  test("skips disabled service modules and services that depend on their signals", async () => {
    const DiLifecycle = await loadDiLifecycle("serverLifecycle");

    class LocalBuildService extends serve("localBuild" as const, { enabled: false }, () => ({})) {}
    const localBuildServiceModel = ServiceModel.from(LocalBuildService);
    class LocalBuildEndpoint extends endpoint(localBuildServiceModel, () => ({})) {}
    class LocalBuildInternal extends internal(localBuildServiceModel, () => ({})) {}
    class LocalBuildSignal extends serverSignal(LocalBuildEndpoint, LocalBuildInternal) {}

    class ProjectBuildService extends serve("projectBuild" as const, ({ signal }) => ({
      localBuildSignal: signal<InstanceType<typeof LocalBuildSignal>>(),
    })) {}

    const lib = libOf("serverLifecycleTest", new AkanOption(), {
      services: [
        {
          service: localBuildServiceModel,
          signal: new ServiceSignal(LocalBuildInternal, LocalBuildEndpoint, LocalBuildSignal),
        },
        serviceModule(ProjectBuildService),
      ],
    });
    const lifecycle = new DiLifecycle({ env: {} }, lib);

    await expect(lifecycle.initializeAll()).resolves.toBeDefined();
    expect(lifecycle.registry.serviceCls.has("localBuild")).toBe(false);
    expect(lifecycle.registry.serverSignalCls.has("localBuildSignal")).toBe(false);
    expect(lifecycle.registry.serviceCls.has("projectBuild")).toBe(false);
    expect(lifecycle.registry.serverSignalCls.has("projectBuildSignal")).toBe(false);
    expect(lifecycle.live.service.has("localBuild")).toBe(false);
    expect(lifecycle.live.service.has("projectBuild")).toBe(false);
  });

  test("skips disabled database modules before document, service, and signal registration", async () => {
    const DiLifecycle = await loadDiLifecycle("serverLifecycle");

    const tmp = await mkdtemp(join(tmpdir(), "akan-server-di-disabled-"));
    class DisabledServerResolverTestService extends serve(serverResolverTestDatabase, { enabled: false }, () => ({})) {}
    const disabledServiceModel = ServiceModel.fromModel(
      DisabledServerResolverTestService,
      serverResolverTestConstant,
      serverResolverTestDatabase,
    );
    const lib = libOf("serverLifecycleTest", new AkanOption(), {
      databases: [serverResolverTestModule(disabledServiceModel)],
    });
    const lifecycle = new DiLifecycle({ env: makeSqliteEnv(tmp) }, lib);

    try {
      const { routes } = await lifecycle.initializeAll();
      const unmounted = Object.entries((routes ?? {}) as Record<string, Record<string, () => Response>>)
        .filter(([path]) => path.startsWith("/serverResolverTestItem"))
        .flatMap(([, methods]) => Object.values(methods));
      const answers = await Promise.all(unmounted.map(async (handler) => (await handler().json()) as { code: string }));
      expect(answers.length).toBeGreaterThan(0);
      expect(answers.every((answer) => answer.code === "moduleNotMounted")).toBe(true);
      expect(lifecycle.registry.adaptorCls.has("serverResolverTestItemModel")).toBe(false);
      expect(lifecycle.live.adaptor.has("serverResolverTestItemModel")).toBe(false);
      expect(lifecycle.registry.serviceCls.has("serverResolverTestItem")).toBe(false);
      expect(lifecycle.registry.serverSignalCls.has("serverResolverTestItemSignal")).toBe(false);
      expect(lifecycle.registry.internalCls.has("serverResolverTestItemInternal")).toBe(false);
      expect(lifecycle.registry.endpointCls.has("serverResolverTestItemEndpoint")).toBe(false);
      expect(lifecycle.live.sliceCls.has("serverResolverTestItem")).toBe(false);
    } finally {
      await lifecycle.destroyAll();
      await TestFolders.remove(tmp);
    }
  });

  test("a production server leaves a disabled module's paths to the bare 404", async () => {
    const DiLifecycle = await loadDiLifecycle("serverLifecycle");
    const keys = ["NODE_ENV", "AKAN_COMMAND_TYPE", "AKAN_ERROR_DETAIL"] as const;
    const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    process.env.NODE_ENV = "production";
    delete process.env.AKAN_COMMAND_TYPE;
    delete process.env.AKAN_ERROR_DETAIL;
    SignalFailure.reset();

    const tmp = await mkdtemp(join(tmpdir(), "akan-server-di-disabled-"));
    class DisabledServerResolverTestService extends serve(serverResolverTestDatabase, { enabled: false }, () => ({})) {}
    const disabledServiceModel = ServiceModel.fromModel(
      DisabledServerResolverTestService,
      serverResolverTestConstant,
      serverResolverTestDatabase,
    );
    const lib = libOf("serverLifecycleTest", new AkanOption(), {
      databases: [serverResolverTestModule(disabledServiceModel)],
    });
    const lifecycle = new DiLifecycle({ env: makeSqliteEnv(tmp) }, lib);

    try {
      const { routes } = await lifecycle.initializeAll();
      const paths = Object.keys(routes ?? {}).filter((path) => path.startsWith("/serverResolverTestItem"));
      expect(paths).toEqual([]);
    } finally {
      await lifecycle.destroyAll();
      await TestFolders.remove(tmp);
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      SignalFailure.reset();
    }
  });
});

describe("DiLifecycle adaptor overrides", () => {
  test("applyAdaptor rebinds a predefined role and the framework agent module runs over it", async () => {
    const DiLifecycle = await loadDiLifecycle("adaptorOverride");

    class FakeLlm extends adapt("fakeLlm" as const, () => ({})) implements LlmAdaptor {
      async chat() {
        return { text: "faked", stop: "end" as const };
      }
    }

    const tmp = await mkdtemp(join(tmpdir(), "akan-server-di-"));
    const lib = libOf("llmOverrideTest", new AkanOption().applyAdaptor(LlmAdaptorRole, FakeLlm));
    const lifecycle = new DiLifecycle({ env: makeSqliteEnv(tmp) }, lib);
    try {
      await lifecycle.initializeAll();
      expect(lifecycle.registry.adaptorRole.get(LlmAdaptorRole)).toBe(FakeLlm);
      const agentService = lifecycle.live.service.get("agent") as unknown as {
        runTurn(request: object): Promise<{ text: string }>;
      };
      expect(agentService).toBeDefined();
      const turn = await agentService.runTurn({ messages: [], tools: [], context: [] });
      expect(turn.text).toBe("faked");
    } finally {
      await lifecycle.destroyAll();
      await TestFolders.remove(tmp);
    }
  });

  test("setLlm reaches whichever adaptor fills the LLM role, as the llmOption use", async () => {
    const DiLifecycle = await loadDiLifecycle("llmOption");

    const tmp = await mkdtemp(join(tmpdir(), "akan-server-llm-"));
    const env = { hostname: "llmOption", ...makeSqliteEnv(tmp) };
    const dependency = libOf(
      "llmLibTest",
      new AkanOption().setLlm({ model: "lib-model", host: "https://lib.example.com" }),
    );
    const app = libOf(
      "llmAppTest",
      new AkanOption().setLlm((options) => ({
        apiKey: `key-${options.hostname}-the-replicas-share-01`,
        model: "app-model",
      })),
    );
    const lifecycle = new DiLifecycle({ env }, dependency, app);
    try {
      await lifecycle.initializeAll();
      expect(lifecycle.registry.uses.get("llmOption")).toEqual({
        apiKey: "key-llmOption-the-replicas-share-01",
        model: "app-model",
        host: "https://lib.example.com",
      });
      const booted = AgentSecret.keyFor("a-label").toString("hex");
      AgentSecret.use("key-llmOption-the-replicas-share-01");
      expect(AgentSecret.keyFor("a-label").toString("hex")).toBe(booted);
    } finally {
      await lifecycle.destroyAll();
      await TestFolders.remove(tmp);
    }
  });
});

describe("DiLifecycle duplicate registrations", () => {
  test("refuses two libs claiming one use key", async () => {
    const DiLifecycle = await loadDiLifecycle("duplicateUse");

    const makeLib = (name: string) => libOf(name, new AkanOption().use({ duplicateUseApi: { name } }));
    const lifecycle = new DiLifecycle({ env: {} }, makeLib("duplicateUseA"), makeLib("duplicateUseB"));

    await expect(lifecycle.initializeAll()).rejects.toThrow(
      '"duplicateUseApi" is registered by lib "duplicateUseA" and by lib "duplicateUseB"',
    );
  });

  test("refuses two adaptor classes claiming one refName", async () => {
    const DiLifecycle = await loadDiLifecycle("duplicateAdaptor");

    class FirstRival extends adapt("duplicateRival" as const, () => ({})) {}
    class SecondRival extends adapt("duplicateRival" as const, () => ({})) {}
    class DuplicateAlphaService extends serve("duplicateAlpha" as const, ({ plug }) => ({
      rival: plug(FirstRival),
    })) {}
    class DuplicateBetaService extends serve("duplicateBeta" as const, ({ plug }) => ({
      rival: plug(SecondRival),
    })) {}

    const lib = libOf("duplicateAdaptorTest", new AkanOption(), {
      services: [serviceModule(DuplicateAlphaService), serviceModule(DuplicateBetaService)],
    });

    expect(() => new DiLifecycle({ env: {} }, lib)).toThrow(
      '"duplicateRival" is registered by service "duplicateAlpha" and by service "duplicateBeta"',
    );
  });

  test("refuses two modules declaring one internal job name, naming both", async () => {
    const DiLifecycle = await loadDiLifecycle("duplicateInternal");

    const jobModule = (refName: string, sync: "cron" | "interval"): ServiceModule => {
      class JobService extends serve(refName, () => ({})) {}
      const service = ServiceModel.from(JobService);
      class Endpoint extends endpoint(service, () => ({})) {}
      class Internal extends internal(service, ({ initialize, cron, interval, resolveField }) => ({
        subscribe: initialize().exec(() => undefined),
        sync: sync === "cron" ? cron("* * * * *").exec(() => undefined) : interval(1000).exec(() => undefined),
        label: resolveField(String).exec(() => ""),
      })) {}
      class Signal extends serverSignal(Endpoint, Internal) {}
      return { service, signal: new ServiceSignal(Internal, Endpoint, Signal) };
    };
    const lib = libOf("duplicateInternalTest", new AkanOption(), {
      services: [jobModule("duplicateJobAlpha", "cron"), jobModule("duplicateJobBeta", "interval")],
    });

    expect(() => new DiLifecycle({ env: {} }, lib)).toThrow(
      [
        "[DI:internal] 2 duplicate registration(s):",
        '  • "subscribe" is registered by the init of "duplicateJobAlphaInternal" and by the init of "duplicateJobBetaInternal"',
        '  • "sync" is registered by the cron of "duplicateJobAlphaInternal" and by the interval of "duplicateJobBetaInternal"',
      ].join("\n"),
    );
  });

  test("lets two kinds of internal job share a name, since each kind keeps its own table", async () => {
    const DiLifecycle = await loadDiLifecycle("crossKindInternal");

    const jobModule = (refName: string, kind: "initialize" | "process"): ServiceModule => {
      class JobService extends serve(refName, () => ({})) {}
      const service = ServiceModel.from(JobService);
      class Endpoint extends endpoint(service, () => ({})) {}
      class Internal extends internal(service, ({ initialize, process }) => ({
        sync: kind === "initialize" ? initialize().exec(() => undefined) : process(Boolean).exec(() => true),
      })) {}
      class Signal extends serverSignal(Endpoint, Internal) {}
      return { service, signal: new ServiceSignal(Internal, Endpoint, Signal) };
    };
    const lib = libOf("crossKindInternalTest", new AkanOption(), {
      services: [jobModule("crossKindJobAlpha", "initialize"), jobModule("crossKindJobBeta", "process")],
    });

    expect(() => new DiLifecycle({ env: {} }, lib)).not.toThrow();
  });

  const keeperOf = (refName: string, build: EndpointBuilder): ServiceModule => {
    class KeeperService extends serve(refName, () => ({})) {}
    const service = ServiceModel.from(KeeperService);
    class Endpoint extends endpoint(service, build) {}
    class Internal extends internal(service, () => ({})) {}
    class Signal extends serverSignal(Endpoint, Internal) {}
    return { service, signal: new ServiceSignal(Internal, Endpoint, Signal) };
  };
  const removeHolder: EndpointBuilder = (builder) => ({
    removeDiNameHolder: builder.mutation(Boolean, { guards: [Public] }).exec(() => true),
  });

  test("refuses a custom endpoint named like another model's mounted generated one, naming both", async () => {
    const DiLifecycle = await loadDiLifecycle("duplicateFetchName");

    const lib = libOf("duplicateFetchNameTest", new AkanOption(), {
      services: [keeperOf("diNameKeeper", removeHolder)],
      databases: [databaseModuleOf(nameHolderConstant)],
    });

    expect(() => new DiLifecycle({ env: {} }, lib)).toThrow(
      [
        "[DI:fetch] 1 duplicate registration(s):",
        '  • "removeDiNameHolder" is registered by the mutation "removeDiNameHolder" of "diNameKeeper" and by the generated CRUD of "diNameHolder"',
      ].join("\n"),
    );
  });

  test("boots when the model mounts no such verb, so the name is the custom endpoint's alone", async () => {
    const DiLifecycle = await loadDiLifecycle("unmountedFetchName");

    const lib = libOf("unmountedFetchNameTest", new AkanOption(), {
      services: [keeperOf("diNameKeeper", removeHolder)],
      databases: [databaseModuleOf(nameHolderConstant, { remove: false })],
    });

    expect(() => new DiLifecycle({ env: {} }, lib)).not.toThrow();
  });

  test("refuses two modules' pubsubs of one name, and a pubsub and a message sharing a socket route", async () => {
    const DiLifecycle = await loadDiLifecycle("duplicateSocketName");

    const pubsubOf: EndpointBuilder = (builder) => ({
      diTick: builder
        .pubsub(String, { guards: [Public] })
        .room("roomId", String)
        .exec(() => undefined),
    });
    const messageOf: EndpointBuilder = (builder) => ({
      diTick: builder.message(String, { guards: [Public] }).exec(() => "ok"),
    });
    const twoPubsubs = libOf("duplicatePubsubTest", new AkanOption(), {
      services: [keeperOf("diTickAlpha", pubsubOf), keeperOf("diTickBeta", pubsubOf)],
    });
    const pubsubAndMessage = libOf("duplicateSocketTest", new AkanOption(), {
      services: [keeperOf("diTickAlpha", pubsubOf), keeperOf("diTickBeta", messageOf)],
    });

    expect(() => new DiLifecycle({ env: {} }, twoPubsubs)).toThrow(
      '"subscribeDiTick" is registered by the pubsub "diTick" of "diTickAlpha" and by the pubsub "diTick" of "diTickBeta"',
    );
    expect(() => new DiLifecycle({ env: {} }, pubsubAndMessage)).toThrow(
      [
        "[DI:socket] 1 duplicate registration(s):",
        '  • "diTick" is registered by the pubsub "diTick" of "diTickAlpha" and by the message "diTick" of "diTickBeta"',
      ].join("\n"),
    );
  });

  const scalarLibOf = (name: string, Model: ConstantCls) => {
    const constant = ConstantRegistry.buildScalar("diDuplicateInvite", Model, {}, name);
    class InviteDoc extends by(Model) {}
    const database = DatabaseRegistry.buildScalar("diDuplicateInvite", InviteDoc);
    return libOf(name, new AkanOption(), { scalars: [{ constant, database }] });
  };

  test("refuses two libs declaring one scalar refName with different fields, naming both", async () => {
    const DiLifecycle = await loadDiLifecycle("duplicateScalar");

    const social = scalarLibOf(
      "social",
      via((f) => ({ orgId: f(String), orgName: f(String) })),
    );
    const team = scalarLibOf(
      "team",
      via((f) => ({ devProjectId: f(String) })),
    );

    try {
      expect(() => new DiLifecycle({ env: {} }, social, team)).toThrow(
        'scalar "diDuplicateInvite": "social" (lib/__scalar/diDuplicateInvite) has orgId: String, orgName: String; "team" (lib/__scalar/diDuplicateInvite) has devProjectId: String',
      );
    } finally {
      scalarLibOf(
        "team",
        via((f) => ({ orgId: f(String), orgName: f(String) })),
      );
    }
  });

  test("leaves a lib the disableLibs option names out of the refName check", async () => {
    const DiLifecycle = await loadDiLifecycle("disabledScalarLib");

    const social = scalarLibOf(
      "social",
      via((f) => ({ orgId: f(String), orgName: f(String) })),
    );
    const legacy = scalarLibOf(
      "legacy",
      via((f) => ({ devProjectId: f(String) })),
    );

    try {
      expect(() => new DiLifecycle({ env: {} }, social, legacy)).toThrow('scalar "diDuplicateInvite"');
      expect(() => new DiLifecycle({ env: {}, disableLibs: ["legacy"] }, social, legacy)).not.toThrow();
    } finally {
      scalarLibOf(
        "legacy",
        via((f) => ({ orgId: f(String), orgName: f(String) })),
      );
    }
  });

  test("serves the app's class in every registry when it extends a lib model of its refName", async () => {
    const DiLifecycle = await loadDiLifecycle("overrideModel");

    const LibInput = via((f) => ({ name: f(String) }));
    const LibObject = via(LibInput, () => ({}));
    const LibLight = via(LibObject, ["name"] as const, () => ({}));
    class LibFull extends via(LibObject, LibLight, () => ({})) {}
    const LibInsight = via(LibFull, () => ({}));
    const libModule = databaseModuleOf(
      ConstantRegistry.buildModel("diOverrideMember", LibInput, LibObject, LibFull, LibLight, LibInsight, {}, "lib"),
    );
    const AppInput = via((f) => ({ nick: f(String) }), LibInput);
    const AppObject = via(AppInput, () => ({}), LibObject);
    const AppLight = via(AppObject, ["nick"] as const, () => ({}), LibLight);
    class AppFull extends via(AppObject, AppLight, () => ({}), LibFull) {}
    const AppInsight = via(AppFull, () => ({}), LibInsight);
    const appModule = databaseModuleOf(
      ConstantRegistry.buildModel("diOverrideMember", AppInput, AppObject, AppFull, AppLight, AppInsight, {}, "app"),
    );
    const lib = libOf("lib", new AkanOption(), { databases: [libModule] });
    const app = libOf("app", new AkanOption(), { databases: [appModule] });

    const lifecycle = new DiLifecycle({ env: {} }, lib, app);

    expect(lifecycle.modules.database.get("diOverrideMember")).toBe(appModule);
    expect(ConstantRegistry.getDatabase("diOverrideMember")).toBe(appModule.constant);
    expect(ConstantRegistry.getDatabase("diOverrideMember").full).toBe(AppFull as never);
    expect(DatabaseRegistry.getDatabase("diOverrideMember")).toBe(appModule.database);
  });

  test("serves the latest of two same-field scalar declarations in every registry", async () => {
    const DiLifecycle = await loadDiLifecycle("sameScalar");

    const lib = scalarLibOf(
      "lib",
      via((f) => ({ orgId: f(String), orgName: f(String) })),
    );
    const app = scalarLibOf(
      "app",
      via((f) => ({ orgId: f(String), orgName: f(String) })),
    );
    const [appScalar] = app.scalar;

    const lifecycle = new DiLifecycle({ env: {} }, lib, app);

    expect(lifecycle.modules.scalar.get("diDuplicateInvite")).toBe(appScalar);
    expect(ConstantRegistry.getScalar("diDuplicateInvite").model).toBe(appScalar?.constant.model as never);
    expect(DatabaseRegistry.getScalar("diDuplicateInvite")).toBe(appScalar?.database as never);
  });
});

describe("DiLifecycle module selection", () => {
  const buildSelectionLib = () => {
    class SelectionLeafService extends serve("selectionLeaf" as const, () => ({})) {}
    class SelectionRootService extends serve("selectionRoot" as const, ({ service }) => ({
      selectionLeafService: service<InstanceType<typeof SelectionLeafService>>(),
    })) {}
    class SelectionAsideService extends serve("selectionAside" as const, () => ({})) {}
    return libOf("moduleSelectionTest", new AkanOption(), {
      services: [
        serviceModule(SelectionLeafService),
        serviceModule(SelectionRootService),
        serviceModule(SelectionAsideService),
      ],
    });
  };

  const buildExclusionLibs = () => {
    class ExclusionExtraService extends serve("exclusionExtra" as const, () => ({})) {}
    class ExclusionKeeperService extends serve("exclusionKeeper" as const, () => ({})) {}
    class ExclusionDependentService extends serve("exclusionDependent" as const, ({ service }) => ({
      exclusionExtraService: service<InstanceType<typeof ExclusionExtraService>>(),
    })) {}
    const extraLib = libOf("exclusionExtraTest", new AkanOption(), {
      services: [serviceModule(ExclusionExtraService)],
    });
    const coreLib = libOf("exclusionCoreTest", new AkanOption(), {
      services: [serviceModule(ExclusionKeeperService), serviceModule(ExclusionDependentService)],
    });
    return [extraLib, coreLib];
  };

  test("mounts only the named modules and what they inject", async () => {
    const DiLifecycle = await loadDiLifecycle("moduleSelection");

    const lifecycle = new DiLifecycle({ env: {}, modules: ["selectionRoot"] }, buildSelectionLib());

    await expect(lifecycle.initializeAll()).resolves.toBeDefined();
    expect(lifecycle.registry.serviceCls.has("selectionRoot")).toBe(true);
    expect(lifecycle.registry.serviceCls.has("selectionLeaf")).toBe(true);
    expect(lifecycle.registry.serviceCls.has("selectionAside")).toBe(false);
    expect(lifecycle.disabledModules.get("selectionAside")).toBe('not named by the "modules" option');
  });

  test("mounts every module when the option names none", async () => {
    const DiLifecycle = await loadDiLifecycle("moduleSelection");

    const lifecycle = new DiLifecycle({ env: {} }, buildSelectionLib());

    await expect(lifecycle.initializeAll()).resolves.toBeDefined();
    expect(lifecycle.registry.serviceCls.has("selectionAside")).toBe(true);
    expect(lifecycle.disabledModules.size).toBe(0);
  });

  test("refuses a module name no lib registered", async () => {
    const DiLifecycle = await loadDiLifecycle("moduleSelection");

    expect(() => new DiLifecycle({ env: {}, modules: ["selectionTypo"] }, buildSelectionLib())).toThrow(
      'unknown module "selectionTypo"',
    );
    const failure = failureOf(() => new DiLifecycle({ env: {}, modules: ["selectionTypo"] }, buildSelectionLib()));
    expect(AkanError.is(failure, "invalidConfig")).toBe(true);
  });

  test("drops a disabled module and everything that reaches it", async () => {
    const DiLifecycle = await loadDiLifecycle("moduleSelection");

    const lifecycle = new DiLifecycle({ env: {}, disableModules: ["selectionLeaf"] }, buildSelectionLib());

    await expect(lifecycle.initializeAll()).resolves.toBeDefined();
    expect(lifecycle.registry.serviceCls.has("selectionLeaf")).toBe(false);
    expect(lifecycle.registry.serviceCls.has("selectionRoot")).toBe(false);
    expect(lifecycle.registry.serviceCls.has("selectionAside")).toBe(true);
    expect(lifecycle.disabledModules.get("selectionLeaf")).toBe('named by the "disableModules" option');
    expect(lifecycle.disabledModules.get("selectionRoot")).toBe('depends on disabled module "selectionLeaf"');
  });

  test('takes a module off even when "modules" named it', async () => {
    const DiLifecycle = await loadDiLifecycle("moduleSelection");

    const lifecycle = new DiLifecycle(
      { env: {}, modules: ["selectionRoot", "selectionAside"], disableModules: ["selectionAside"] },
      buildSelectionLib(),
    );

    await expect(lifecycle.initializeAll()).resolves.toBeDefined();
    expect(lifecycle.registry.serviceCls.has("selectionRoot")).toBe(true);
    expect(lifecycle.registry.serviceCls.has("selectionLeaf")).toBe(true);
    expect(lifecycle.registry.serviceCls.has("selectionAside")).toBe(false);
    expect(lifecycle.disabledModules.get("selectionAside")).toBe('named by the "disableModules" option');
  });

  test("drops every module the disabled lib registered, and what reaches them", async () => {
    const DiLifecycle = await loadDiLifecycle("moduleSelection");

    const lifecycle = new DiLifecycle({ env: {}, disableLibs: ["exclusionExtraTest"] }, ...buildExclusionLibs());

    await expect(lifecycle.initializeAll()).resolves.toBeDefined();
    expect(lifecycle.registry.serviceCls.has("exclusionExtra")).toBe(false);
    expect(lifecycle.registry.serviceCls.has("exclusionDependent")).toBe(false);
    expect(lifecycle.registry.serviceCls.has("exclusionKeeper")).toBe(true);
    expect(lifecycle.disabledModules.get("exclusionExtra")).toBe(
      'in lib "exclusionExtraTest", named by the "disableLibs" option',
    );
    expect(lifecycle.disabledModules.get("exclusionDependent")).toBe('depends on disabled module "exclusionExtra"');
  });

  test("refuses a lib name nothing mounted", async () => {
    const DiLifecycle = await loadDiLifecycle("moduleSelection");

    expect(() => new DiLifecycle({ env: {}, disableLibs: ["exclusionTypo"] }, ...buildExclusionLibs())).toThrow(
      '[DI:disableLibs] unknown lib "exclusionTypo"',
    );
  });

  const buildModeLib = () => {
    class ModeLeafService extends serve("modeLeaf" as const, () => ({})) {}
    class ModeEdgeService extends serve("modeEdge" as const, { operationMode: ["edge"] }, ({ service }) => ({
      modeLeafService: service<InstanceType<typeof ModeLeafService>>(),
    })) {}
    class ModeCloudService extends serve("modeCloud" as const, () => ({})) {}
    return libOf("operationModeTest", new AkanOption(), {
      services: [serviceModule(ModeLeafService), serviceModule(ModeEdgeService), serviceModule(ModeCloudService)],
    });
  };

  const inOperationMode = async <T>(mode: string, run: () => Promise<T>) => {
    process.env.AKAN_PUBLIC_OPERATION_MODE = mode;
    resetEnvCache();
    try {
      return await run();
    } finally {
      process.env.AKAN_PUBLIC_OPERATION_MODE = "local";
      resetEnvCache();
    }
  };

  test("keeps a module out of an operation mode its serve() does not list", async () => {
    const DiLifecycle = await loadDiLifecycle("moduleSelection");

    await inOperationMode("cloud", async () => {
      const lifecycle = new DiLifecycle({ env: {} }, buildModeLib());
      await expect(lifecycle.initializeAll()).resolves.toBeDefined();
      expect(lifecycle.registry.serviceCls.has("modeEdge")).toBe(false);
      expect(lifecycle.registry.serviceCls.has("modeCloud")).toBe(true);
      expect(lifecycle.disabledModules.get("modeEdge")).toBe('operationMode "cloud" is not in [edge]');
    });
  });

  test('"@edge" mounts every module that lists edge, and what they inject', async () => {
    const DiLifecycle = await loadDiLifecycle("moduleSelection");

    await inOperationMode("edge", async () => {
      const lifecycle = new DiLifecycle({ env: {}, modules: ["@edge"] }, buildModeLib());
      await expect(lifecycle.initializeAll()).resolves.toBeDefined();
      expect(lifecycle.registry.serviceCls.has("modeEdge")).toBe(true);
      expect(lifecycle.registry.serviceCls.has("modeLeaf")).toBe(true);
      expect(lifecycle.registry.serviceCls.has("modeCloud")).toBe(false);
    });
  });

  test("refuses a selector no serve() lists", async () => {
    const DiLifecycle = await loadDiLifecycle("moduleSelection");

    expect(() => new DiLifecycle({ env: {}, modules: ["@kiosk"] }, buildModeLib())).toThrow(
      '[DI:modules] "@kiosk" names no module',
    );
    const failure = failureOf(() => new DiLifecycle({ env: {}, modules: ["@kiosk"] }, buildModeLib()));
    expect(AkanError.is(failure, "invalidConfig")).toBe(true);
  });

  test("drops a module whose relation target its operation mode keeps out, and mounts it where the target runs", async () => {
    const DiLifecycle = await loadDiLifecycle("moduleSelection");
    const lib = libOf("relationModeTest", new AkanOption(), {
      databases: [
        databaseModuleOf(relationTargetConstant, { operationMode: ["edge"] }),
        databaseModuleOf(relationHolderConstant),
      ],
    });

    await inOperationMode("cloud", async () => {
      const lifecycle = new DiLifecycle({ env: {} }, lib);
      expect(lifecycle.modules.database.has("diRelationHolder")).toBe(false);
      expect(lifecycle.disabledModules.get("diRelationHolder")).toBe('relates to disabled module "diRelationTarget"');
    });
    await inOperationMode("edge", async () => {
      const lifecycle = new DiLifecycle({ env: {} }, lib);
      expect(lifecycle.modules.database.has("diRelationHolder")).toBe(true);
      expect(lifecycle.modules.database.has("diRelationTarget")).toBe(true);
    });
  });

  test("mounts a module enableModules names whatever its operation mode or enabled says, and what waited on it", async () => {
    const DiLifecycle = await loadDiLifecycle("moduleSelection");
    class GateOffService extends serve("gateOff" as const, { enabled: false }, () => ({})) {}
    class GateWaitingService extends serve("gateWaiting" as const, ({ service }) => ({
      gateOffService: service<InstanceType<typeof GateOffService>>(),
    })) {}
    const gateLib = libOf("enableModulesTest", new AkanOption(), {
      services: [serviceModule(GateOffService), serviceModule(GateWaitingService)],
    });

    await inOperationMode("cloud", async () => {
      const lifecycle = new DiLifecycle({ env: {}, enableModules: ["gateOff", "@edge"] }, buildModeLib(), gateLib);
      await expect(lifecycle.initializeAll()).resolves.toBeDefined();
      expect(lifecycle.registry.serviceCls.has("gateOff")).toBe(true);
      expect(lifecycle.registry.serviceCls.has("gateWaiting")).toBe(true);
      expect(lifecycle.registry.serviceCls.has("modeEdge")).toBe(true);
      expect(lifecycle.disabledModules.size).toBe(0);
    });
  });

  test("mounts the gated module a module enableModules names depends on", async () => {
    const DiLifecycle = await loadDiLifecycle("moduleSelection");
    class GateDeepService extends serve("gateDeep" as const, { operationMode: ["edge"] }, () => ({})) {}
    class GateBaseService extends serve("gateBase" as const, { enabled: false }, ({ service }) => ({
      gateDeepService: service<InstanceType<typeof GateDeepService>>(),
    })) {}
    class GateNamedService extends serve("gateNamed" as const, { enabled: false }, ({ service }) => ({
      gateBaseService: service<InstanceType<typeof GateBaseService>>(),
    })) {}
    class GateOtherService extends serve("gateOther" as const, { enabled: false }, () => ({})) {}
    const gateLib = libOf("enableModulesClosureTest", new AkanOption(), {
      services: [GateDeepService, GateBaseService, GateNamedService, GateOtherService].map((cls) => serviceModule(cls)),
    });

    await inOperationMode("cloud", async () => {
      const lifecycle = new DiLifecycle({ env: {}, enableModules: ["gateNamed"] }, gateLib);
      await expect(lifecycle.initializeAll()).resolves.toBeDefined();
      expect(["gateNamed", "gateBase", "gateDeep"].map((name) => lifecycle.registry.serviceCls.has(name))).toEqual([
        true,
        true,
        true,
      ]);
      expect([...lifecycle.disabledModules.keys()]).toEqual(["gateOther"]);
    });
  });

  test("keeps a module enableModules names out when disableModules names it too", async () => {
    const DiLifecycle = await loadDiLifecycle("moduleSelection");

    const lifecycle = new DiLifecycle(
      { env: {}, enableModules: ["modeEdge"], disableModules: ["modeEdge"] },
      buildModeLib(),
    );
    expect(lifecycle.disabledModules.get("modeEdge")).toBe('named by the "disableModules" option');
  });

  test("refuses an enabled module name no lib registered", async () => {
    const DiLifecycle = await loadDiLifecycle("moduleSelection");

    expect(() => new DiLifecycle({ env: {}, enableModules: ["selectionTypo"] }, buildSelectionLib())).toThrow(
      '[DI:enableModules] unknown module "selectionTypo"',
    );
  });

  test("refuses a disabled module name no lib registered", async () => {
    const DiLifecycle = await loadDiLifecycle("moduleSelection");

    expect(() => new DiLifecycle({ env: {}, disableModules: ["selectionTypo"] }, buildSelectionLib())).toThrow(
      '[DI:disableModules] unknown module "selectionTypo"',
    );
  });
});

// Ids are from `local/database-modes/05-mode-config.md`.
describe("DiLifecycle database mode", () => {
  const inMode = async <T>(
    env: Record<string, string | undefined>,
    run: (Container: typeof DiLifecycle) => T | Promise<T>,
  ) => {
    const keys = ["AKAN_PUBLIC_ENV", "AKAN_PUBLIC_OPERATION_MODE", "AKAN_DATABASE_MODE", "AKAN_DATABASE_MODES"];
    const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    process.env.AKAN_PUBLIC_APP_NAME = "serverLifecycle";
    process.env.AKAN_PUBLIC_REPO_NAME = "akan";
    process.env.AKAN_PUBLIC_SERVE_DOMAIN = "example.com";
    for (const [key, value] of Object.entries(env)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    resetEnvCache();
    try {
      return await run((await import("./diLifecycle")).DiLifecycle);
    } finally {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      resetEnvCache();
    }
  };
  const bootIn = async (env: Record<string, string | undefined>) =>
    await inMode(env, (Container) => {
      new Container({ env: {} }, libOf("databaseModeTest"));
      return getEnv().databaseMode;
    });
  const deployed = { AKAN_PUBLIC_ENV: "main", AKAN_PUBLIC_OPERATION_MODE: "cloud" };

  test("[CFG-1] boots a build's only mode without being told, and refuses to guess between several", async () => {
    expect(await bootIn({ ...deployed, AKAN_DATABASE_MODE: undefined, AKAN_DATABASE_MODES: "cluster" })).toBe(
      "cluster",
    );
    await expect(
      bootIn({ ...deployed, AKAN_DATABASE_MODE: undefined, AKAN_DATABASE_MODES: "single,cluster" }),
    ).rejects.toThrow("AKAN_DATABASE_MODE names neither");
  });

  test.each([
    [
      undefined,
      'which this build does not carry. Declare "cluster" in database.modes of akan.config.ts: akan build bundles the drivers of every declared mode, and akan start with AKAN_DATABASE_MODE=cluster installs them.',
    ],
    [
      "cluster",
      "not installed here. In the workspace run `akan start` with AKAN_DATABASE_MODE=cluster, which offers to install",
    ],
  ])(
    "[CFG-2] refuses a mode whose drivers are missing, naming them and the way out (declared: %p)",
    async (declared, wayOut) => {
      const drivers = DatabaseModes.drivers as { cluster: readonly string[] };
      const carried = drivers.cluster;
      drivers.cluster = [...carried, "akan-driver-that-is-not-installed"];
      try {
        const failure = await bootIn({
          ...deployed,
          AKAN_DATABASE_MODE: "cluster",
          AKAN_DATABASE_MODES: declared,
        }).catch((error: unknown) => error);
        expect(AkanError.is(failure, "invalidConfig")).toBe(true);
        expect(failure).toMatchObject({
          message: expect.stringContaining(`imports akan-driver-that-is-not-installed, ${wayOut}`),
        });
      } finally {
        drivers.cluster = carried;
      }
    },
  );

  test.each([
    ["single", "solidQueue"],
    ["multiple", "bullQueue"],
    ["cluster", "bullQueue"],
    ["cluster", "postgresDatabase"],
  ])("refuses at every start in %s an app's adaptor that takes the name %s", async (mode, name) => {
    class RivalAdaptor extends adapt(name, () => ({})) {}
    class RivalService extends serve(`diRivalOf${mode}`, ({ plug }) => ({ rival: plug(RivalAdaptor) })) {}
    const env = { ...deployed, AKAN_DATABASE_MODE: mode, AKAN_DATABASE_MODES: undefined };
    await inMode(env, async (Container) => {
      const container = new Container(
        { env: {} },
        libOf("rivalTest", new AkanOption(), { services: [serviceModule(RivalService)] }),
      );
      const refusal = new RegExp(`"${name}" is registered by predefined adaptor .* and by service "diRivalOf${mode}"`);
      await expect(container.startProblems([])).rejects.toThrow(refusal);
      await expect(container.initializeAll()).rejects.toThrow(refusal);
      await expect(container.initializeAll()).rejects.toThrow(refusal);
    });
  });

  test("takes in cluster an app's service that plugs the `PostgresDatabase` of `akanjs/service`", async () => {
    class PostgresReader extends serve("diPostgresReader", ({ plug }) => ({ database: plug(PostgresDatabase) })) {}
    await inMode({ ...deployed, AKAN_DATABASE_MODE: "cluster", AKAN_DATABASE_MODES: undefined }, async (Container) => {
      const container = new Container(
        { env: {} },
        libOf("readerTest", new AkanOption(), { services: [serviceModule(PostgresReader)] }),
      );
      expect(await container.startProblems([])).toEqual([]);
    });
  });
});

describe("DiLifecycle before init", () => {
  test("fails a lookup, the scheduler and the schedule of a container nothing initialized, with InjectError codes", async () => {
    const DiLifecycle = await loadDiLifecycle("beforeInit");
    class BeforeInitProbeService extends serve("beforeInitProbe" as const, () => ({})) {}
    const lifecycle = new DiLifecycle(
      { env: {} },
      libOf("beforeInitTest", new AkanOption(), { services: [serviceModule(BeforeInitProbeService)] }),
    );

    const lookup = failureOf(() => lifecycle.getService("beforeInitProbe"));
    expect(InjectError.is(lookup, "notRegistered")).toBe(true);
    expect(lookup).toMatchObject({ statusCode: 500, message: 'Service "beforeInitProbe" is not registered.' });

    class GhostAdaptor extends adapt("beforeInitGhost" as const, () => ({})) {}
    lifecycle.registry.adaptorCls.set("beforeInitGhost", GhostAdaptor);
    const ghost = failureOf(() => lifecycle.getAdaptor("beforeInitGhost"));
    expect(InjectError.is(ghost, "notInitialized")).toBe(true);
    expect(ghost).toMatchObject({ statusCode: 500, message: 'Adaptor "beforeInitGhost" is not initialized.' });

    const byClass = failureOf(() => lifecycle.getByClass(BeforeInitProbeService));
    expect(InjectError.is(byClass, "notInitialized")).toBe(true);
    expect(byClass).toMatchObject({ statusCode: 500, message: 'Dependency "beforeInitProbe" is not initialized.' });

    const scheduler = await lifecycle.runSchedulerInit().catch((error: unknown) => error);
    expect(InjectError.is(scheduler, "notRegistered")).toBe(true);
    expect(scheduler).toMatchObject({ statusCode: 500, message: "Scheduler is not registered" });

    const schedule = failureOf(() => lifecycle.registerSchedule("all"));
    expect(AkanError.is(schedule, "stageFailed")).toBe(true);
    const scheduleErrors = StageFailedError.is(schedule) ? schedule.errors : [];
    expect(scheduleErrors.every((error) => InjectError.is(error, "notRegistered"))).toBe(true);
    expect(scheduleErrors).toContainEqual(
      expect.objectContaining({ message: 'Internal "beforeInitProbeInternal" is not registered' }),
    );
  });
});
