import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { getApiPrefix, Int } from "akanjs/base";
import { type ConstantCls, ConstantRegistry, serialize, via } from "akanjs/constant";
import { by, type DatabaseCls, DatabaseRegistry, from, into } from "akanjs/document";
import type { DatabaseModule } from "akanjs/server";
import {
  type DatabaseService,
  getDefaultInjectRegistry,
  getDefaultLiveRegistry,
  serve,
  ServiceModel,
} from "akanjs/service";
import { endpoint, internal, Public, serverSignal, SignalRegistry, slice } from "akanjs/signal";
import { changedFieldsKey } from "../common/changedFields";
import { liveServiceOf } from "../test/testServer";
import { until } from "../test/until";
import { Msg } from "./mcp/Msg";
import { ReturnResolver } from "./returnResolver";
import { wireServerOf } from "./wireServer.fixture";

class KitMakerInput extends via((f) => ({ name: f(String), pin: f.secret(String) })) {}
class KitMakerObject extends via(KitMakerInput, () => ({})) {}
class LightKitMaker extends via(KitMakerObject, ["name", "pin"] as const, () => ({})) {}
class KitMaker extends via(KitMakerObject, LightKitMaker, () => ({})) {}
class KitMakerInsight extends via(KitMaker, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}

class KitPart extends via((f) => ({
  label: f(String),
  code: f.secret(String),
  origin: f.hidden(String).optional(),
  madeAt: f(Date).optional(),
})) {}
class KitBox extends via((f) => ({ name: f(String), spares: f(Map, { of: KitPart }) })) {}
class KitCredit extends via((f) => ({ share: f(Int), maker: f(LightKitMaker) })) {}

class KitInput extends via((f) => ({
  title: f(String),
  part: f(KitPart),
  parts: f(Map, { of: KitPart }),
  shelves: f(Map, { of: [KitPart] }),
  boxes: f(Map, { of: KitBox }),
  credits: f(Map, { of: KitCredit }),
})) {}
class KitObject extends via(KitInput, () => ({})) {}
const lightFields = ["title", "part", "parts", "shelves", "boxes"] as const;
class LightKit extends via(KitObject, lightFields, () => ({})) {}
class Kit extends via(KitObject, LightKit, () => ({})) {}
class KitInsight extends via(Kit, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}

const makerConstant = ConstantRegistry.buildModel(
  "kitMaker",
  KitMakerInput,
  KitMakerObject,
  KitMaker,
  LightKitMaker,
  KitMakerInsight,
  { KitMakerInput, KitMakerObject, KitMaker, LightKitMaker, KitMakerInsight },
);
class KitGuild extends via((f) => ({ makers: f(Map, { of: LightKitMaker }) })) {}
ConstantRegistry.buildScalar("kitGuild", KitGuild, { KitGuild });
ConstantRegistry.buildScalar("kitPart", KitPart, { KitPart });
ConstantRegistry.buildScalar("kitBox", KitBox, { KitBox });
ConstantRegistry.buildScalar("kitCredit", KitCredit, { KitCredit });
const kitConstant = ConstantRegistry.buildModel("kit", KitInput, KitObject, Kit, LightKit, KitInsight, {
  KitInput,
  KitObject,
  Kit,
  LightKit,
  KitInsight,
});

const access = { guards: { root: Public, get: Public, cru: Public } };
type InsightOf = Parameters<typeof DatabaseRegistry.buildModel>[5];

class KitMakerFilter extends from(KitMaker, () => ({ query: {}, sort: {} })) {}
class KitMakerDoc extends by(KitMaker) {}
class KitMakerModel extends into(KitMakerDoc, KitMakerFilter, makerConstant, () => ({})) {}
const makerDatabase = DatabaseRegistry.buildModel(
  "kitMaker",
  KitMakerInput as unknown as DatabaseCls<InstanceType<typeof KitMakerInput>>,
  KitMakerDoc,
  KitMakerModel,
  KitMakerObject,
  KitMakerInsight as unknown as InsightOf,
  KitMakerFilter,
);
class KitMakerService extends serve(makerDatabase, () => ({})) {}
const makerSrv = ServiceModel.fromModel(KitMakerService, makerConstant, makerDatabase);
class KitMakerInternal extends internal(makerSrv, () => ({})) {}
class KitMakerSlice extends slice(makerSrv, access, () => ({})) {}
class KitMakerEndpoint extends endpoint(makerSrv, () => ({})) {}

class KitFilter extends from(Kit, () => ({ query: {}, sort: {} })) {}
class KitDoc extends by(Kit) {}
class KitModel extends into(KitDoc, KitFilter, kitConstant, () => ({})) {}
const kitDatabase = DatabaseRegistry.buildModel(
  "kit",
  KitInput as unknown as DatabaseCls<InstanceType<typeof KitInput>>,
  KitDoc,
  KitModel,
  KitObject,
  KitInsight as unknown as InsightOf,
  KitFilter,
);
interface KitRooms {
  boxSaid: (room: string, box: unknown) => Promise<void>;
}
class KitService extends serve(kitDatabase, ({ signal }) => ({ kitSignal: signal<KitRooms>() })) {}
const kitSrv = ServiceModel.fromModel(KitService, kitConstant, kitDatabase);
class KitInternal extends internal(kitSrv, () => ({})) {}
class KitSlice extends slice(kitSrv, access, (init) => ({
  inPublic: init({ guards: [Public] })
    .live()
    .exec(function () {
      return (this as unknown as { kitService: KitService }).kitService.queryAny();
    }),
})) {}
class KitEndpoint extends endpoint(kitSrv, (builder) => ({
  packedBox: builder.query(KitBox, { guards: [Public] }).exec(() => boxOf("packed") as never),
  boxSaid: builder.pubsub(KitBox, { guards: [Public] }).room("roomId", String),
})) {}

const moduleOf = (parts: object) => parts as unknown as DatabaseModule;
const { server } = wireServerOf("testMapOfModels", {
  databases: [
    moduleOf({
      constant: makerConstant,
      database: makerDatabase,
      service: makerSrv,
      signal: SignalRegistry.registerDatabase(
        "kitMaker",
        KitMakerInternal,
        KitMakerEndpoint,
        KitMakerSlice,
        serverSignal(KitMakerEndpoint, KitMakerInternal),
        "testMapOfModels",
      ),
    }),
    moduleOf({
      constant: kitConstant,
      database: kitDatabase,
      service: kitSrv,
      signal: SignalRegistry.registerDatabase(
        "kit",
        KitInternal,
        KitEndpoint,
        KitSlice,
        serverSignal(KitEndpoint, KitInternal),
        "testMapOfModels",
      ),
    }),
  ],
});

const kept = "kept-on-the-server";
const madeAt = "2026-01-02T03:04:05.678Z";
const partOf = (label: string) => ({ label, code: `${kept} c`, origin: `${kept} o`, madeAt: new Date(madeAt) });
const boxOf = (name: string) => ({ name, spares: new Map([["s", partOf("spare")]]) });

interface PartAnswer {
  label: string;
  madeAt: unknown;
}
interface KitAnswer {
  id: string;
  part: PartAnswer;
  parts: Record<string, PartAnswer>;
  shelves: Record<string, PartAnswer[]>;
  boxes: Record<string, { name: string; spares: Record<string, PartAnswer> }>;
  credits?: Record<string, { share: number; maker: { id: string; name: string } }>;
}

const urlOf = (path: string) => `http://127.0.0.1:${process.env.PORT}${getApiPrefix()}/${path}`;
const textOf = async (path: string) => {
  const response = await fetch(urlOf(path));
  expect(response.status).toBe(200);
  return await response.text();
};
const expectAsInAField = (text: string, find: (answer: never) => KitAnswer = (answer) => answer) => {
  expect(text).not.toContain(kept);
  const { part, parts, shelves, boxes } = find(JSON.parse(text) as never);
  expect(part).toMatchObject({ label: "field", madeAt });
  expect(parts.a).toMatchObject({ label: "one" });
  expect(new Date(parts.a.madeAt as string).toISOString()).toBe(madeAt);
  expect(shelves.top.map(({ label }) => label)).toEqual(["two", "three"]);
  expect(boxes.red).toMatchObject({ name: "red", spares: { s: { label: "spare" } } });
};

let kitId: string;
let makerId: string;
let makerService: DatabaseService & Record<string, (...args: unknown[]) => Promise<{ id: string }>>;
let kitService: typeof makerService;
const kitOf = (title: string) => ({
  title,
  part: partOf("field"),
  parts: new Map([["a", partOf("one")]]),
  shelves: new Map([["top", [partOf("two"), partOf("three")]]]),
  boxes: new Map([["red", boxOf("red")]]),
  credits: new Map([["lead", { share: 7, maker: makerId }]]),
});

beforeAll(async () => {
  await server.init();
  makerService = liveServiceOf(server, "kitMaker");
  kitService = liveServiceOf(server, "kit");
  makerId = (await makerService.createKitMaker({ name: "Mina", pin: `${kept} p` })).id;
  kitId = (await kitService.createKit(kitOf("stored"))).id;
});
afterAll(async () => {
  await server.terminate();
});

describe("a value object in a Map is answered as one in a field", () => {
  test("by a read of one record", async () => {
    expectAsInAField(await textOf(`kit/kit/${kitId}`));
  });

  test("by a list", async () => {
    expectAsInAField(await textOf("kit/kitListInPublic"), (rows: KitAnswer[]) => rows[0]);
  });

  test("by an endpoint of its own", async () => {
    const text = await textOf("kit/packedBox");
    expect(text).not.toContain(kept);
    expect(JSON.parse(text)).toMatchObject({ name: "packed", spares: { s: { label: "spare", madeAt } } });
  });

  test("and so is the record it points at", async () => {
    const answer = JSON.parse(await textOf(`kit/kit/${kitId}`)) as KitAnswer;
    expect(answer.credits?.lead).toMatchObject({ share: 7, maker: { id: makerId, name: "Mina" } });
  });

  const listen = async (key: string, data: unknown[]) => {
    const frames: string[] = [];
    const socket = new WebSocket(urlOf("ws").replace("http", "ws"));
    socket.addEventListener("message", (event) => frames.push(String(event.data)));
    await new Promise((resolve) => socket.addEventListener("open", resolve));
    socket.send(JSON.stringify({ key, data, subscribe: true }));
    await until(() => frames.length === 1, 3_000, 10);
    return async (say: () => Promise<unknown>) => {
      await say();
      await until(() => frames.length === 2, 3_000, 10);
      socket.close();
      return frames[1];
    };
  };

  test("to a room", async () => {
    const heard = await listen("boxSaid", ["r"]);
    const { kitSignal } = kitService as unknown as { kitSignal: KitRooms };
    const said = await heard(async () => await kitSignal.boxSaid("r", boxOf("said")));
    expect(said).not.toContain(kept);
    expect(JSON.parse(said)).toMatchObject({ data: { name: "said", spares: { s: { label: "spare" } } } });
  });

  test("to a live list", async () => {
    const heard = await listen("kitLiveInPublic", []);
    const row = await heard(async () => await kitService.createKit(kitOf("live")));
    expectAsInAField(row, ({ data }: { data: { light: KitAnswer } }) => data.light);
  });

  test("to an MCP client", async () => {
    const params = { name: "kit", arguments: { kitId } };
    const response = await fetch(`http://127.0.0.1:${process.env.PORT}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params }),
    });
    const text = await response.text();
    expect(text).toContain("spare");
    expect(text).not.toContain(kept);
  });
});

test("a stored record is attached to a prompt by its model alone", async () => {
  const record = await kitService.getKit(kitId);
  expect(() => Msg.resource("akan://kit/1", record)).toThrow(
    /part\.code.*parts\.\*\.code.*boxes\.\*\.spares\.\*\.code/,
  );
  expect(JSON.stringify(Msg.resource("akan://kit/1", record, { model: Kit }))).not.toContain(kept);
});

describe("a form that sends such a Map back", () => {
  const answerOf = async () => JSON.parse(await textOf(`kit/kit/${kitId}`)) as KitAnswer;
  const save = async (data: object, changed: object) =>
    await fetch(urlOf(`kit/updateKit/${kitId}`), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ data, [changedFieldsKey]: changed }),
    });

  test("is taken where nobody else changed it since", async () => {
    const { credits: _credits, ...read } = await answerOf();
    const parts = { a: { ...read.parts.a, label: "renamed" } };
    const response = await save({ ...read, parts }, { parts: read.parts });
    expect([response.status, (await answerOf()).parts.a.label]).toEqual([200, "renamed"]);
  });

  test("leaves the ones it did not touch as they are stored", async () => {
    const { credits: _credits, ...read } = await answerOf();
    const response = await save({ ...read, title: "again" }, { title: "stored" });
    const { boxes, title } = (await kitService.getKit(kitId)) as unknown as {
      boxes: Map<string, unknown>;
      title: string;
    };
    expect([response.status, title]).toEqual([200, "again"]);
    expect(JSON.parse(JSON.stringify(boxes.get("red")))).toMatchObject({
      spares: { s: { code: `${kept} c`, origin: `${kept} o` } },
    });
  });

  test("is written whole once it is changed, as a changed field is", async () => {
    const { id } = await kitService.createKit(kitOf("both"));
    const { credits: _credits, ...read } = JSON.parse(await textOf(`kit/kit/${id}`)) as KitAnswer;
    const data = { ...read, part: { ...read.part, label: "f" }, parts: { a: { ...read.parts.a, label: "m" } } };
    const changed = { part: read.part, parts: read.parts };
    const response = await fetch(urlOf(`kit/updateKit/${id}`), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ data, [changedFieldsKey]: changed }),
    });
    const { part, parts } = (await kitService.getKit(id)) as unknown as { part: object; parts: Map<string, object> };
    expect(response.status).toBe(200);
    expect(part).toMatchObject({ label: "f", code: null });
    expect(parts.get("a")).toMatchObject({ label: "m", code: null });
  });
});

describe("what a resolved value holds", () => {
  const resolveOf = async (returnRef: unknown, value: unknown, arrDepth = 0) => {
    const option = { registry: getDefaultInjectRegistry(), live: getDefaultLiveRegistry(), arrDepth };
    const resolved = await ReturnResolver.resolveReturn(value, { ...option, returnRef: returnRef as ConstantCls });
    return JSON.parse(JSON.stringify(serialize(returnRef as ConstantCls, arrDepth, resolved, "object", {}))) as unknown;
  };

  test("is the same from an instance and from a plain object", async () => {
    const plain = { ...boxOf("b"), spares: { s: partOf("spare") } };
    const instance = new KitBox(boxOf("b") as never);
    expect(await resolveOf(KitBox, instance)).toEqual(await resolveOf(KitBox, plain));
    expect(await resolveOf(KitBox, [plain], 1)).toEqual([await resolveOf(KitBox, plain)]);
  });

  test("is a stored model's too, whole or by its id", async () => {
    const maker = { id: "0".repeat(24), name: "Mina", pin: kept };
    const resolved = await resolveOf(KitGuild, { makers: { lead: maker, next: maker.id } });
    expect(resolved).toMatchObject({ makers: { lead: { id: maker.id, name: "Mina" }, next: maker.id } });
    expect(JSON.stringify(resolved)).not.toContain(kept);
  });
});
