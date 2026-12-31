import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { Int } from "akanjs/base";
import { Logger } from "akanjs/common";
import { ConstantRegistry, via } from "akanjs/constant";
import type { SerializedSignal } from "akanjs/signal";
import { AppScope } from "../appScope";
import { RenderScope } from "../renderScope";
import { ClientHandlers } from "./clientHandlers";
import { FetchClient } from "./fetchClient";
import { FetchTarget } from "./fetchTarget";
import { argOf, SentRequests } from "./sentRequests.fixture";
import { makeArgSerializer } from "./signalCatalog";
import { WsClient } from "./wsClient";

const SignalCrateInput = via((f) => ({ label: f(String), weight: f(Int, { default: 0 }) }));
const SignalCrateObject = via(SignalCrateInput, () => ({}));
const SignalCrateLight = via(SignalCrateObject, ["label"] as const, () => ({}));
const SignalCrateFull = via(SignalCrateObject, SignalCrateLight, () => ({}));
const SignalCrateInsight = via(SignalCrateFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) }));
ConstantRegistry.buildModel(
  "signalCrate",
  SignalCrateInput,
  SignalCrateObject,
  SignalCrateFull,
  SignalCrateLight,
  SignalCrateInsight,
  { SignalCrateInput, SignalCrateObject, SignalCrateLight, SignalCrateFull, SignalCrateInsight },
);

const origin = "https://api.example/api";
const id = "1234567890abcdef12345678";
const returns = { refName: "String", nullable: true };
const plain = (): SerializedSignal => ({
  prefix: "yard",
  endpoint: {
    weather: { type: "query", args: [argOf("param", "place")], returns },
    ring: { type: "mutation", args: [argOf("body", "times", "Int")], returns },
    gate: { type: "pubsub", args: [argOf("room", "side"), argOf("room", "level", "Int")], returns },
    shout: {
      type: "message",
      args: [argOf("msg", "words"), argOf("msg", "bytes", "Binary", { nullable: true })],
      returns,
    },
  },
});
const model = (facts: Partial<SerializedSignal> = {}): SerializedSignal => ({
  prefix: "crate",
  getGuards: ["Public"],
  cruGuards: ["Admin"],
  slice: { "": { args: [], guards: ["Public"] } },
  endpoint: {},
  ...facts,
});
const clientOf = (signal: { [refName: string]: SerializedSignal }) => new FetchClient(origin, {}, signal);

/** The names a client learns of from `run`, in the order it does, each with the model whose slice made it. */
const learnt = (run: () => void) => {
  const names: string[] = [];
  const { set } = ClientHandlers.prototype;
  const spy = spyOn(ClientHandlers.prototype, "set").mockImplementation(function (
    this: ClientHandlers,
    ...[key, factory, generatedBy]
  ) {
    names.push(generatedBy ? `${key} (${generatedBy})` : key);
    set.call(this, key, factory, generatedBy);
  });
  run();
  spy.mockRestore();
  return names;
};

beforeEach(() => {
  FetchClient.resetSharedRegistry();
});
afterEach(() => {
  FetchClient.setBridge(null);
  FetchClient.resetSharedClient();
});

describe("a plain endpoint", () => {
  test("is a call of its own name, a room one to subscribe to, and a message one to send and one to hear", () => {
    const client = clientOf({});
    expect(learnt(() => client.applySignal({ yard: plain() }))).toEqual([
      "weather",
      "ring",
      "subscribeGate",
      "shout",
      "listenShout",
    ]);
    for (const name of ["gate", "initYard", "yard", "addYardFiles"]) expect(name in client.handler).toBe(false);
    expect([Object.keys(client.slice), client.sortKeyMap.size, client.filterQueryMap.size]).toEqual([[], 0, 0]);
  });

  test("of a kind no client can call is said in the log and learnt by no name", () => {
    const error = spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
    const job = { type: "process", args: [], returns } as unknown as SerializedSignal["endpoint"][string];
    const client = clientOf({});
    expect(learnt(() => client.applySignal({ yard: { endpoint: { job } } }))).toEqual([]);
    expect(error.mock.calls).toEqual([["Unsupported endpoint type: process"]]);
    error.mockRestore();
  });

  test("is built at its first use and once, and again after its signal is applied again", () => {
    const client = clientOf({ yard: plain() });
    const { weather } = client.handler;
    expect(client.handler.weather).toBe(weather);
    client.applySignal({ yard: plain() });
    expect(client.handler.weather).not.toBe(weather);
  });
});

describe("a model", () => {
  test("is its CRUD calls and the helpers built on them, each marked as its slice's own", () => {
    const client = clientOf({});
    const names = learnt(() => client.applySignal({ signalCrate: model() }));
    expect(names).toEqual([
      "signalCrate (signalCrate)",
      "lightSignalCrate (signalCrate)",
      "createSignalCrate (signalCrate)",
      "updateSignalCrate (signalCrate)",
      "removeSignalCrate (signalCrate)",
      "viewSignalCrate (signalCrate)",
      "getSignalCrateView (signalCrate)",
      "editSignalCrate (signalCrate)",
      "getSignalCrateEdit (signalCrate)",
      "mergeSignalCrate (signalCrate)",
      "signalCrateList",
      "signalCrateInsight",
      "initSignalCrate",
      "getSignalCrateInit",
    ]);
  });

  test("that only reads has no write and no helper of one", () => {
    const names = learnt(() => clientOf({ signalCrate: model({ cruGuards: ["None"] }) }));
    expect(names.filter((name) => name.endsWith("(signalCrate)"))).toEqual([
      "signalCrate (signalCrate)",
      "lightSignalCrate (signalCrate)",
      "viewSignalCrate (signalCrate)",
      "getSignalCrateView (signalCrate)",
    ]);
  });

  test("with no slice is its endpoints alone", () => {
    const { weather } = plain().endpoint;
    const signal = model({ slice: undefined, endpoint: { weather: weather as SerializedSignal["endpoint"][string] } });
    expect(learnt(() => clientOf({ signalCrate: signal })).filter((name) => !name.includes("ploadFiles"))).toEqual([
      "weather",
    ]);
  });

  test("keeps its sort keys and its filters under its name", () => {
    const byLabel = [argOf("param", "label")];
    const sorts = { latest: { createdAt: -1 as const } };
    const client = clientOf({
      signalCrate: model({ filter: { sortKeys: ["latest"], sorts, filter: { byLabel } } }),
      yard: plain(),
    });
    expect([...client.sortKeyMap]).toEqual([["signalCrate", ["latest"]]]);
    expect([...client.sortValueMap]).toEqual([["signalCrate", sorts]]);
    expect([...client.filterQueryMap]).toEqual([["signalCrate", { byLabel }]]);
  });

  test("merges only the fields it is given, by its id or by the record, with the call's own options", async () => {
    using sent = new SentRequests();
    const { handler } = clientOf({ signalCrate: model() });
    const failed = (call: unknown) => (call as Promise<unknown>).catch(() => undefined);
    await failed(handler.mergeSignalCrate(id, { weight: 4, label: undefined }, { token: "given" }));
    await failed(handler.mergeSignalCrate({ id }, { label: "Glass" }));
    expect(sent.all.map(({ method, url }) => `${method} ${url}`)).toEqual([
      `POST ${origin}/crate/updateSignalCrate/${id}`,
      `POST ${origin}/crate/updateSignalCrate/${id}`,
    ]);
    expect(sent.all.map(({ body }) => (body as { $changed: string[] }).$changed)).toEqual([["weight"], ["label"]]);
    expect(sent.headerOf("authorization")).toEqual(["Bearer given", null]);
  });
});

describe("a slice", () => {
  const inYard = {
    args: [argOf("param", "yardId", "ID"), argOf("search", "tag", "String", { nullable: true })],
    guards: ["Public"],
    live: { sort: ["latest"] },
  };

  test("is its list, its count, its live room and its first read, and is known by its name", () => {
    const client = clientOf({});
    const names = learnt(() => client.applySignal({ signalCrate: model({ slice: { inYard } }) }));
    expect(names.slice(names.indexOf("mergeSignalCrate (signalCrate)") + 1)).toEqual([
      "signalCrateListInYard",
      "signalCrateInsightInYard",
      "subscribeSignalCrateLiveInYard",
      "initSignalCrateInYard",
      "getSignalCrateInitInYard",
    ]);
    expect(client.slice).toEqual({
      signalCrateInYard: { refName: "signalCrate", sliceName: "signalCrateInYard", argLength: 2 },
    });
  });

  test("reads a page of its list and its count at once, with what the caller asks of each", async () => {
    using sent = new SentRequests([], { count: 0 }, [], { count: 0 }, []);
    const { handler } = clientOf({ signalCrate: model({ slice: { inYard } }) });
    const list = `GET ${origin}/crate/signalCrateListInYard/${id}`;
    const insight = `GET ${origin}/crate/signalCrateInsightInYard/${id}`;
    await handler.initSignalCrateInYard(id, "red", { page: 3, limit: 10, sort: "oldest", token: "given" });
    await handler.initSignalCrateInYard(id);
    await handler.initSignalCrateInYard(id, null, { insight: false });
    expect(sent.lines).toEqual([
      `${list}?tag=red&skip=20&limit=10&sort=oldest`,
      `${insight}?tag=red`,
      `${list}?skip=0&limit=20&sort=latest`,
      insight,
      `${list}?skip=0&limit=20&sort=latest`,
    ]);
    expect(sent.headerOf("authorization")).toEqual(["Bearer given", "Bearer given", null, null, null]);
  });

  test("answers the first read alone to who asks for that", async () => {
    using _sent = new SentRequests([{ id, label: "Glass" }], { count: 41 });
    const { handler } = clientOf({ signalCrate: model({ slice: { inYard } }) });
    expect(await handler.getSignalCrateInitInYard(id, "red", { limit: 20 })).toMatchObject({
      refName: "signalCrate",
      sliceName: "signalCrateInYard",
      argLength: 2,
      signalCrateObjList: [{ label: "Glass" }],
      lastPageOfSignalCrate: 3,
      queryArgsOfSignalCrate: [id, "red"],
    });
  });
});

describe("a room and a message", () => {
  const socketOf = (client: FetchClient) => {
    const { ws } = client;
    return {
      subscribe: spyOn(ws, "subscribe").mockImplementation(() => ws),
      unsubscribe: spyOn(ws, "unsubscribe").mockImplementation(() => ws),
      emit: spyOn(ws, "emit").mockImplementation(() => ws),
    };
  };

  test("subscribe under the arguments of the room, hand over what it says as declared, and leave that very room", () => {
    const client = clientOf({ yard: plain() });
    const socket = socketOf(client);
    const heard: unknown[] = [];
    const leave = client.handler.subscribeGate("north", 2, (said: unknown) => void heard.push(said)) as () => void;
    const [room] = socket.subscribe.mock.calls[0] ?? [];
    expect(room).toMatchObject({ key: "gate", data: ["north", 2] });
    room?.handleEvent("open");
    room?.handleEvent(null);
    expect(heard).toEqual(["open", null]);
    leave();
    expect(socket.unsubscribe.mock.calls[0]?.[0]).toBe(room as NonNullable<typeof room>);
  });

  test("send a message as its arguments, its bytes as they are", () => {
    const client = clientOf({ yard: plain() });
    const socket = socketOf(client);
    const bytes = new Uint8Array([1, 2]);
    client.handler.shout("hey", bytes);
    client.handler.shout("hey");
    expect(socket.emit.mock.calls).toEqual([
      ["shout", ["hey", bytes]],
      ["shout", ["hey", null]],
    ]);
  });

  test("go to the socket of the server the call names", () => {
    const client = clientOf({ yard: plain() });
    const edge = new WsClient("wss://edge.example/ws");
    const asked: (string | undefined)[] = [];
    const spy = spyOn(FetchTarget.prototype, "wsOf").mockImplementation((server) => {
      asked.push(server);
      return edge;
    });
    const emit = spyOn(edge, "emit").mockImplementation(() => edge);
    const subscribe = spyOn(edge, "subscribe").mockImplementation(() => edge);
    client.handler.shout("hey", null, { origin: "https://edge.example" });
    client.handler.subscribeGate("north", 2, () => undefined, { origin: "https://edge.example" });
    client.handler.listenShout(() => undefined, { origin: "https://edge.example" });
    client.handler.shout("hey", null);
    spy.mockRestore();
    expect(asked).toEqual([...Array<string>(3).fill("https://edge.example"), undefined]);
    expect([emit.mock.calls.length, subscribe.mock.calls.length]).toEqual([2, 1]);
  });

  test("are refused in an app's load, and a message in a render too", () => {
    const client = clientOf({ yard: plain() });
    const socket = socketOf(client);
    const { subscribeGate, shout } = client.handler as Record<string, (...args: unknown[]) => unknown>;
    const inApp = expect.objectContaining({ error: "base.error.mutationInApp" });
    expect(() => AppScope.run("board", () => subscribeGate?.("north", 2, () => undefined))).toThrow(inApp);
    expect(() => AppScope.run("board", () => shout?.("hey", null))).toThrow(inApp);
    expect(() => RenderScope.run(() => shout?.("hey", null))).toThrow(
      expect.objectContaining({ error: "base.error.mutationInRender" }),
    );
    expect([socket.subscribe.mock.calls, socket.emit.mock.calls]).toEqual([[], []]);
    RenderScope.run(() => shout?.("hey", null, { duringRender: true }));
    expect(socket.emit.mock.calls).toHaveLength(1);
  });
});

describe("a signal one client applies", () => {
  test("is its own, and reaches another only as that one looks for a name it lacks", () => {
    const first = clientOf({ yard: plain() });
    const second = clientOf({});
    expect(Object.keys(first.ownSerializedSignal)).toEqual(["yard"]);
    expect([Object.keys(second.serializedSignal), Object.keys(second.ownSerializedSignal)]).toEqual([[], []]);
    expect("weather" in second.handler).toBe(true);
    expect([Object.keys(second.serializedSignal), Object.keys(second.ownSerializedSignal)]).toEqual([["yard"], []]);
    expect(Object.keys(FetchClient.sharedSerializedSignal)).toEqual(["yard"]);
  });

  test("with `share: false` stays with that client", () => {
    const client = clientOf({});
    client.applySignal({ yard: plain() }, { share: false });
    expect("weather" in client.handler).toBe(true);
    expect([client.ownSerializedSignal, FetchClient.sharedSerializedSignal]).toEqual([{}, {}]);
  });

  const look = (client: FetchClient) => learnt(() => void ("nothingOfThisName" in client.handler)).length;

  test("is applied once by the client that shares it, and once by each that looks for it", () => {
    const [first, second] = [clientOf({}), clientOf({})];
    expect(look(first)).toBe(0);
    first.applySignal({ yard: plain() });
    expect(look(first)).toBe(0);
    expect([look(second), look(second)]).toEqual([5, 0]);
  });

  test("is a clone's own from its source, and makes no client apply it again, the clone neither", () => {
    const [source, other] = [clientOf({}), clientOf({})];
    look(source);
    source.applySignal({ yard: plain() });
    look(other);
    const { instance } = source.clone({ connect: false });
    expect(Object.keys(instance.ownSerializedSignal)).toEqual(["yard"]);
    expect([look(source), look(other), look(instance)]).toEqual([0, 0, 0]);
    clientOf({ dock: { endpoint: { tide: { type: "query", args: [], returns } } } });
    expect([look(source), look(other), look(instance)]).toEqual([6, 6, 6]);
  });

  test("answers the client itself, so that applying goes on from it", () => {
    const client = clientOf({});
    expect(client.applySignal({ yard: plain() })).toBe(client);
  });

  test("leaves the upload of files to an endpoint an app names so, applied with it or after", () => {
    const own: SerializedSignal = { endpoint: { uploadFiles: { type: "query", args: [], returns } } };
    const uploads = (signal: { [refName: string]: SerializedSignal }) =>
      learnt(() => clientOf(signal)).filter((name) => name.includes("ploadFiles"));
    expect(uploads({ yard: plain() })).toEqual(["akan:uploadFiles", "uploadFiles"]);
    expect(uploads({ yard: own })).toEqual(["uploadFiles", "akan:uploadFiles"]);
  });
});

test("names the argument and the field that a wrong or missing value was given in", () => {
  const serializers = makeArgSerializer([
    argOf("body", "weight", "Int"),
    argOf("body", "data", "signalCrate", { modelType: "input" }),
  ]);
  const send = (name: string, value: unknown) => () => serializers.get(name)?.(value);
  expect(send("weight", 1.5)).toThrow('Invalid Int value: 1.5 in "weight"');
  expect(send("weight", null)).toThrow('Missing value for "weight" (Int)');
  expect(send("data", { label: "a", weight: 2.5 })).toThrow('Invalid Int value: 2.5 in "data.weight"');
  expect(send("data", { label: "a", weight: 2 })()).toEqual({ label: "a", weight: 2 } as never);
});
