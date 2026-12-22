import { describe, expect, test } from "bun:test";
import { Any, ENDPOINT_META, Int } from "akanjs/base";
import { adapt, serve, ServiceModel } from "akanjs/service";
import type { GetFetchTypeFromEndpoint } from "../fetch/fetchType/endpointFetch.type";
import { getDefaultInjectRegistry, getDefaultLiveRegistry } from "../service/injectInfo";
import { endpoint } from "./endpoint";
import { buildEndpoint, type EndpInfoClientReturns, EndpointInfo } from "./endpointInfo";
import { Public } from "./guards";
import { CallerAccount, Ip, Ws } from "./internalArg";
import { SignalContext } from "./signalContext";

type Equal<Left, Right> =
  (<Value>() => Value extends Left ? 1 : 2) extends <Value>() => Value extends Right ? 1 : 2 ? true : false;
type Expect<Type extends true> = Type;
type WsArg = ReturnType<Ws["getArg"]>;

describe("EndpointInfo.entriesOf", () => {
  test("lists a class's endpoints in declaration order, and none for a class without metadata", () => {
    const getTitle = buildEndpoint.query(String, { guards: [Public] }).exec(() => "title");
    const rename = buildEndpoint.mutation(Boolean, { guards: [Public] }).exec(() => true);
    const cls = { [ENDPOINT_META]: { getTitle, rename } };

    expect(EndpointInfo.entriesOf(cls)).toEqual([
      ["getTitle", getTitle],
      ["rename", rename],
    ]);
    expect(EndpointInfo.metaOf(cls).rename).toBe(rename);
    expect(EndpointInfo.entriesOf({})).toEqual([]);
    expect(EndpointInfo.metaOf({})).toEqual({});
  });
});

class RoomService extends serve("roomArg" as const, () => ({})) {}
const roomModel = ServiceModel.from(RoomService);

const subscribe = async (endpointInfo: EndpointInfo) => {
  const ws = { data: { socketId: "socket-1", account: { id: "u1" } }, remoteAddress: "10.0.0.1" };
  const context = new SignalContext("room", { ws, data: ["room-1"], eventType: "subscribe" } as never, {
    endpointInfo,
    adaptor: new (adapt("roomArgAdaptor"))(),
    registry: getDefaultInjectRegistry(),
    env: {} as never,
    live: getDefaultLiveRegistry(),
    middleware: new Map(),
  });
  await context.init();
  return await context.exec();
};

describe("a pubsub handler's arguments", () => {
  const room = () => buildEndpoint.pubsub(Int, { guards: [Public] }).room("roomId", String);

  test("end with Ws when no .with() is written", async () => {
    const seen: unknown[][] = [];
    await subscribe(
      room().exec((...args) => {
        type _Args = Expect<Equal<typeof args, [arg: string, ws: WsArg]>>;
        seen.push([args.length, args[0], args[1].socketId, args[1].subscribe]);
      }),
    );
    expect(seen).toEqual([[2, "room-1", "socket-1", true]]);
  });

  test("end with Ws after the ones another .with() declares", async () => {
    const seen: unknown[][] = [];
    await subscribe(
      room()
        .with(Ip)
        .with(CallerAccount)
        .exec((...args) => {
          type _Ip = Expect<Equal<(typeof args)[1], string>>;
          type _Ws = Expect<Equal<(typeof args)[3], WsArg>>;
          seen.push([args.length, args[0], args[1], args[2], args[3].socketId]);
        }),
    );
    expect(seen).toEqual([[4, "room-1", "10.0.0.1", { id: "u1" }, "socket-1"]]);
  });

  test("stay as declared when .with(Ws) is written, wherever it stands", async () => {
    const seen: unknown[][] = [];
    await subscribe(
      room()
        .with(Ws)
        .with(Ip)
        .exec((...args) => {
          type _Args = Expect<Equal<typeof args, [arg: string, arg: WsArg, arg: string]>>;
          seen.push([args.length, args[1].socketId, args[2]]);
        }),
    );
    await subscribe(
      room()
        .with(Ws, { nullable: true })
        .exec((...args) => {
          type _Args = Expect<Equal<typeof args, [arg: string, arg: WsArg | null]>>;
          seen.push([args.length, args[1]?.socketId]);
        }),
    );
    expect(seen).toEqual([
      [3, "socket-1", "10.0.0.1"],
      [2, "socket-1"],
    ]);
  });

  test("a message still takes Ws only by name", async () => {
    let count = 0;
    await subscribe(
      buildEndpoint
        .message(Int, { guards: [Public] })
        .msg("roomId", String)
        .exec((...args) => {
          type _Args = Expect<Equal<typeof args, [arg: string]>>;
          count = args.length;
          return count;
        }),
    );
    expect(count).toBe(1);
  });
});

describe("an endpoint with no exec", () => {
  test("is complete for a pubsub, whose payload type comes from its declared return", async () => {
    class RoomEndpoint extends endpoint(roomModel, ({ pubsub }) => ({
      counted: pubsub(Int, { guards: [Public] }).room("roomId", String),
      handled: pubsub(Int, { guards: [Public] })
        .room("roomId", String)
        .exec(() => undefined),
    })) {}
    const { counted, handled } = RoomEndpoint[ENDPOINT_META];
    type _Payload = Expect<Equal<EndpInfoClientReturns<typeof counted>, number>>;
    type _Same = Expect<Equal<EndpInfoClientReturns<typeof counted>, EndpInfoClientReturns<typeof handled>>>;
    type RoomFetch = GetFetchTypeFromEndpoint<typeof RoomEndpoint>;
    type _Fetch = Expect<Equal<RoomFetch["subscribeCounted"], RoomFetch["subscribeHandled"]>>;

    expect(counted.lacksExec).toBe(false);
    expect(await subscribe(counted)).toBeUndefined();
  });

  test("is a type error on any other kind, and fails when called", async () => {
    // @ts-expect-error -- "unread has no .exec()"
    class QueryEndpoint extends endpoint(roomModel, ({ query }) => ({
      unread: query(String, { guards: [Public] }).param("id", String),
      read: query(Any, { guards: [Public] }).exec(() => 1),
    })) {}
    // @ts-expect-error -- "unwritten has no .exec()"
    class MutationEndpoint extends endpoint(roomModel, ({ mutation }) => ({
      unwritten: mutation(String, { guards: [Public] }),
    })) {}
    // @ts-expect-error -- "unsent has no .exec()"
    class MessageEndpoint extends endpoint(roomModel, ({ message }) => ({
      unsent: message(String, { guards: [Public] }).msg("roomId", String),
    })) {}
    const lacking = [QueryEndpoint, MutationEndpoint, MessageEndpoint].flatMap((cls) =>
      EndpointInfo.entriesOf(cls).flatMap(([key, info]) => (info.lacksExec ? [key] : [])),
    );
    expect(lacking).toEqual(["unread", "unwritten", "unsent"]);
    await expect(subscribe(EndpointInfo.metaOf(MessageEndpoint).unsent)).rejects.toThrow("Exec function is not set");
  });

  test("a handler that only throws, or returns Any, still counts as one", () => {
    class ThrowingEndpoint extends endpoint(roomModel, ({ query, mutation }) => ({
      refused: mutation(String, { guards: [Public] }).exec(() => {
        throw new RangeError("refused");
      }),
      loose: query(Any, { guards: [Public] }).exec((): unknown => null),
    })) {}
    expect(Object.keys(ThrowingEndpoint[ENDPOINT_META])).toEqual(["refused", "loose"]);
  });
});
