import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseMode } from "akanjs";
import type { BaseEnv } from "akanjs/base";
import { type ConstantCls, ConstantRegistry, via } from "akanjs/constant";
import { by, type DatabaseCls, DatabaseRegistry, from, into, type SchemaOf } from "akanjs/document";
import { adapt, serve, type Service, ServiceModel, SqlDocumentStore } from "akanjs/service";
import type { DocumentDatabaseOwner } from "../../service/predefinedAdaptor/sql/types";
import { endpoint } from "../../signal/endpoint";
import type { EndpointBuilder } from "../../signal/endpointInfo";
import { Public } from "../../signal/guards";
import { internal } from "../../signal/internal";
import { serverSignal } from "../../signal/serverSignal";
import { DatabaseSignal, ServiceSignal } from "../../signal/signalRegistry";
import { slice } from "../../signal/slice";
import { TestFolders } from "../../test/testFolders";
import { AkanLib, type AkanLibProps, type DatabaseModule, type ServiceModule } from "../akanLib";
import { AkanOption } from "../akanOption";
import { modelSchemaOf } from "../resolver/modelSchema";
import { makeSqliteEnv } from "../resolver/resolver.contract.fixture";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => TestFolders.remove(root)));
});

const load = async () => {
  Object.assign(process.env, {
    AKAN_PUBLIC_APP_NAME: "startCheck",
    AKAN_PUBLIC_REPO_NAME: "akan",
    AKAN_PUBLIC_SERVE_DOMAIN: "example.com",
    AKAN_PUBLIC_ENV: "local",
    AKAN_PUBLIC_OPERATION_MODE: "local",
    SERVER_MODE: "all",
    NODE_ENV: "test",
  });
  const { DiLifecycle } = await import("./diLifecycle");
  const { AgentTools } = await import("../mcp/AgentTools");
  return { DiLifecycle, AgentTools };
};

const libOf = (parts: Partial<Pick<AkanLibProps, "databases" | "services">>) =>
  new AkanLib("startCheck", { databases: [], services: [], scalars: [], option: new AkanOption(), ...parts });

const every: DatabaseMode[] = ["single", "multiple", "cluster"];

/** What the check says of the libs beside what a boot of the same libs answers. */
const checkAndBoot = async (parts: Partial<Pick<AkanLibProps, "databases" | "services">>) => {
  const { DiLifecycle, AgentTools } = await load();
  const root = await mkdtemp(join(tmpdir(), "akan-start-check-"));
  roots.push(root);
  const env = makeSqliteEnv(root);
  const lifecycle = new DiLifecycle({ env }, libOf(parts));
  const problems = await lifecycle.startProblems(every);
  AgentTools.provide(lifecycle, { env, mcpOption: {}, mcpReadOnly: false });
  const refusal = await lifecycle.initializeAll().then(
    () => null,
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  );
  if (!refusal) await lifecycle.destroyAll();
  return { problems, refusal };
};

const serviceModule = (
  Service: Parameters<typeof ServiceModel.from>[0],
  build: EndpointBuilder = () => ({}),
): ServiceModule => {
  const service = ServiceModel.from(Service);
  class Endpoint extends endpoint(service, build) {}
  class Internal extends internal(service, () => ({})) {}
  class Signal extends serverSignal(Endpoint, Internal) {}
  return { service, signal: new ServiceSignal(Internal, Endpoint, Signal) };
};

const modelModule = (
  refName: string,
  onSchema: (schema: SchemaOf) => void,
  cascadeTo?: ConstantCls,
): DatabaseModule => {
  const Input = via((f) => ({
    title: f(String),
    place: f(String),
    status: f(String, { maxlength: 20 }),
    ...(cascadeTo ? { owned: f(cascadeTo, { cascade: "removeRef" }).optional() } : {}),
  }));
  const Obj = via(Input, () => ({}));
  const Light = via(Obj, ["title"] as const, () => ({}));
  const Full = via(Obj, Light, () => ({}));
  const Insight = via(Full, () => ({}));
  const constant = ConstantRegistry.buildModel(refName, Input, Obj, Full, Light, Insight, {});
  class Filter extends from(Full, () => ({ query: {}, sort: {} })) {}
  class Doc extends by(Full) {}
  class Model extends into(Doc, Filter, constant, () => ({})) {
    static override _onSchema(schema: SchemaOf) {
      onSchema(schema);
    }
  }
  const database = DatabaseRegistry.buildModel(
    refName,
    Input as unknown as DatabaseCls<InstanceType<typeof Input>>,
    Doc,
    Model,
    constant.object,
    Insight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
    Filter,
  );
  class Service extends serve(database, {} as { operationMode?: BaseEnv["operationMode"][] }, () => ({})) {}
  const service = ServiceModel.fromModel(Service, constant, database);
  class Internal extends internal(service, () => ({})) {}
  class Endpoint extends endpoint(service, () => ({})) {}
  class Slice extends slice(service, { guards: { root: Public, get: Public, cru: Public } }, () => ({})) {}
  class Signal extends serverSignal(Endpoint, Internal) {}
  return { constant, database, service, signal: new DatabaseSignal(Internal, Endpoint, Slice, Signal) };
};

describe("StartCheck", () => {
  test("finds nothing in a server that starts, and runs no onInit to say so", async () => {
    const started: string[] = [];
    class CheckPort extends adapt("startCheckPort" as const, () => ({})) {
      override async onInit() {
        started.push("adaptor");
      }
    }
    class CheckLeafService extends serve("startCheckLeaf" as const, ({ plug }) => ({ port: plug(CheckPort) })) {
      override async onInit() {
        started.push("service");
      }
    }
    class CheckRootService extends serve("startCheckRoot" as const, ({ service }) => ({
      startCheckLeafService: service<InstanceType<typeof CheckLeafService>>(),
    })) {}
    const { DiLifecycle } = await load();
    const lifecycle = new DiLifecycle(
      { env: {} },
      libOf({
        databases: [modelModule("startCheckPlain", (schema) => schema.index({ status: 1 }, { name: "plain_status" }))],
        services: [serviceModule(CheckLeafService), serviceModule(CheckRootService)],
      }),
    );

    expect(await lifecycle.startProblems(every)).toEqual([]);
    expect(started).toEqual([]);
    expect(lifecycle.live.service.size).toBe(0);
  });

  test("warns of an indexed text without a limit in an app that may run on Postgres, and of no other", async () => {
    const long = modelModule("startCheckLong", (schema) => {
      schema.index({ removedAt: 1, title: 1, id: 1 });
      schema.index({ title: 1 }, { unique: true });
    });
    const { DiLifecycle } = await load();
    const lifecycle = new DiLifecycle({ env: {} }, libOf({ databases: [long] }));
    expect(await lifecycle.startProblems(["single", "multiple"])).toEqual([]);
    const [problem, ...others] = await lifecycle.startProblems(["cluster"]);
    expect(others).toEqual([]);
    expect(problem).toMatchObject({ source: { refName: "startCheckLong", layer: "constant" }, isWarning: true });
    expect(problem?.message).toContain("Keep these fields short enough: title (maxlength: 870)");
  });

  test("names two indexes of one name with what each holds, as the boot refuses them", async () => {
    const clash = modelModule("startCheckClash", (schema) => {
      schema.index({ title: 1 }, { name: "clash_title" });
      schema.index({ removedAt: 1, title: 1 }, { name: "clash_title" });
    });
    const { DiLifecycle } = await load();
    const problems = await new DiLifecycle({ env: {} }, libOf({ databases: [clash] })).startProblems(every);

    const message =
      "Two different indexes on startCheckClash are both named clash_title: (title) and (removedAt, title)";
    expect(problems).toEqual([{ message, source: { refName: "startCheckClash", layer: "document" } }]);
    const { constant, database } = clash;
    const store = new SqlDocumentStore(
      {} as DocumentDatabaseOwner,
      constant,
      database,
      modelSchemaOf(constant, database),
    );
    await expect(store.ensure()).rejects.toThrow(message);
  });

  test("names a service that is injected and not mounted, and the module that injects it", async () => {
    class LoneService extends serve("startCheckLone" as const, ({ service }) => ({
      startCheckAbsentService: service<Service>(),
    })) {}
    const { problems, refusal } = await checkAndBoot({ services: [serviceModule(LoneService)] });

    expect(problems).toEqual([
      {
        message:
          'The service of "startCheckLone" injects "startCheckAbsentService", but this app mounts no such service',
        source: { refName: "startCheckLone", layer: "service" },
      },
    ]);
    expect(refusal).toContain('Service "startCheckAbsent" is not registered');
  });

  test("names every endpoint without a handler in every signal at once, as the boot refuses them", async () => {
    class ReadService extends serve("startCheckRead" as const, () => ({})) {}
    class WriteService extends serve("startCheckWrite" as const, () => ({})) {}
    const option = { guards: [Public] };
    const { problems, refusal } = await checkAndBoot({
      services: [
        serviceModule(ReadService, ({ query, pubsub }) => ({
          readOne: query(String, option),
          readAll: query(String, option),
          readRoom: pubsub(String, option).room("roomId", String),
        })),
        serviceModule(WriteService, ({ mutation, message }) => ({
          writeOne: mutation(String, option),
          writeSoon: message(String, option),
          writeAll: mutation(String, option).exec(() => "written"),
        })),
      ],
    });

    const messageOf = (keys: string) =>
      `${keys}: declared with no .exec(). Add the handler; only a pubsub may go without one.`;
    const reads = messageOf("readOne, readAll");
    const writes = messageOf("writeOne, writeSoon");
    expect(problems).toEqual([
      { message: reads, source: { refName: "startCheckRead", layer: "signal" } },
      { message: writes, source: { refName: "startCheckWrite", layer: "signal" } },
    ]);
    expect(refusal).toContain(reads);
    expect(refusal).toContain(writes);
  });

  test("names the way round a cycle of services takes", async () => {
    class OneService extends serve("startCheckOne" as const, ({ service }) => ({
      startCheckTwoService: service<Service>(),
    })) {}
    class TwoService extends serve("startCheckTwo" as const, ({ service }) => ({
      startCheckOneService: service<Service>(),
    })) {}
    const { problems, refusal } = await checkAndBoot({
      services: [serviceModule(OneService), serviceModule(TwoService)],
    });

    const [problem] = problems;
    expect(problems).toHaveLength(1);
    expect(problem?.message).toContain("startCheckOne → startCheckTwo → startCheckOne");
    expect(refusal).toContain("startCheckOne → startCheckTwo → startCheckOne");
  });

  test("names a relation that removes a model the app does not mount", async () => {
    const target = modelModule("startCheckTarget", () => undefined);
    const owner = modelModule("startCheckOwner", () => undefined, target.constant.full as unknown as ConstantCls);
    const { problems, refusal } = await checkAndBoot({ databases: [owner] });

    const message = 'Cascade field "startCheckOwner.owned" removes "startCheckTarget", which this app does not mount';
    expect(problems).toEqual([{ message, source: { refName: "startCheckOwner", layer: "constant" } }]);
    expect(refusal).toContain(message);
  });
});
