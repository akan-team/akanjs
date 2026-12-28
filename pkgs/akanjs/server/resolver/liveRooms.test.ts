import { afterEach, beforeEach, describe, expect, jest, spyOn, test } from "bun:test";
import { ID, Int } from "akanjs/base";
import { adapt, getDefaultInjectRegistry, getDefaultLiveRegistry, SolidPubSub } from "akanjs/service";
import { endpoint, type EndpointCls } from "../../signal/endpoint";
import type { Guard, GuardScope } from "../../signal/guard";
import { Public } from "../../signal/guards";
import { Ws } from "../../signal/internalArg";
import type { SignalContext } from "../../signal/signalContext";
import type { WebsocketSubscribeAck } from "../../signal/types";
import { WsCleanups } from "../../signal/wsCleanups";
import { RoomReplay } from "../routing/roomReplay";
import {
  makeEnv,
  ServerResolverTestRoomGuard,
  serverResolverTestServiceModel,
  validId,
} from "./resolver.contract.fixture";
import { SignalResolver } from "./signal.resolver";

const otherId = "507f1f77bcf86cd799439012";

class FakeAdaptor extends adapt("liveRoomsPubsub") {}

/** One line for each thing a socket, its adaptor and the app's handlers see, in the order they see it. */
const roomsOf = (Endpoint: EndpointCls, failJoin?: () => boolean) => {
  const seen: string[] = [];
  const registry = getDefaultInjectRegistry();
  registry.adaptor.set(
    SolidPubSub,
    Object.assign(new FakeAdaptor(), {
      setEventHandler: () => undefined,
      publish: () => undefined,
      joinRoom: async (_ws: unknown, roomId: string) => {
        seen.push(`adaptor joins ${roomId}`);
        await Bun.sleep(1);
        if (failJoin?.()) throw new Error("the broker is away");
        seen.push(`adaptor joined ${roomId}`);
      },
      leaveRoom: (_ws: unknown, roomId: string) => void seen.push(`adaptor leaves ${roomId}`),
      registerSocket: () => void seen.push("adaptor takes the socket"),
      unregisterSocket: () => void seen.push("adaptor lets the socket go"),
    }) as never,
  );
  const live = getDefaultLiveRegistry();
  const { wsRoutes } = SignalResolver.resolveEndpoint(Endpoint, new Endpoint(), {
    registry,
    env: makeEnv() as never,
    live,
    middleware: new Map(),
  });
  const socket = (account?: object) =>
    ({
      data: { account },
      subscribe: (roomId: string) => void seen.push(`socket subscribes ${roomId}`),
      unsubscribe: (roomId: string) => void seen.push(`socket unsubscribes ${roomId}`),
      send: (frame: string) => void seen.push(`socket gets ${JSON.parse(frame).seq}`),
      close: (code: number, reason: string) => void seen.push(`socket closed ${code} ${reason}`),
    }) as unknown as Bun.ServerWebSocket<unknown> & { data: { account?: object } };
  const recheck = (ws: Bun.ServerWebSocket<unknown>) => SignalResolver.revalidateWsRooms(ws, registry, live);
  const close = (ws: Bun.ServerWebSocket<unknown>) => SignalResolver.handleWsClose(ws, registry, live);
  const open = (ws: Bun.ServerWebSocket<unknown>) => SignalResolver.handleWsOpen(ws, registry);
  const flushed = () => seen.splice(0);
  return { wsRoutes, socket, recheck, open, close, seen, flushed };
};

describe("the rooms of a socket", () => {
  class TalkEndpoint extends endpoint(serverResolverTestServiceModel, (builder) => ({
    talk: builder
      .pubsub(Int, { guards: [Public] })
      .room("roomId", ID)
      .with(Ws)
      .exec((roomId, ws) => {
        ws.on("unsubscribe", () => void heard.push(`unsubscribe ${roomId}`));
        ws.on("disconnect", () => void heard.push(`disconnect ${roomId}`));
      }),
    staff: builder
      .pubsub(Int, { guards: [ServerResolverTestRoomGuard] })
      .room("roomId", ID)
      .with(Ws)
      .exec((roomId, ws) => {
        ws.on("unsubscribe", () => {
          heard.push(`unsubscribe staff ${roomId}`);
          if (roomId === validId) throw new Error("the cleanup broke");
        });
      }),
  })) {}
  let heard: string[] = [];
  const mount = (failJoin?: () => boolean) => {
    const rooms = roomsOf(TalkEndpoint, failJoin);
    heard = rooms.seen;
    return rooms;
  };
  const talk = `talk-${validId}`;

  test("are joined at the adaptor first, then at the socket, then told what they missed, then acked", async () => {
    const { wsRoutes, socket, flushed } = mount();
    const replay = new RoomReplay({ vouches: true });
    const adaptor = Object.assign(new FakeAdaptor(), { setEventHandler: () => undefined }) as never;
    SignalResolver.setLocalPublish(() => undefined, adaptor, undefined, replay);
    try {
      const first = (await wsRoutes.talk?.(socket(), [validId], "subscribe")) as WebsocketSubscribeAck;
      expect(flushed()).toEqual([`adaptor joins ${talk}`, `adaptor joined ${talk}`, `socket subscribes ${talk}`]);
      for (const n of [1, 2]) replay.frameOf({ type: "pub", roomId: talk, data: { n } }, true);

      const since = { epoch: first.cursor?.epoch ?? "", seq: 0 };
      const again = await wsRoutes.talk?.(socket(), [validId], "subscribe", { since, token: 7 });
      expect(flushed()).toEqual([
        `adaptor joins ${talk}`,
        `adaptor joined ${talk}`,
        `socket subscribes ${talk}`,
        "socket gets 1",
        "socket gets 2",
      ]);
      expect(again).toMatchObject({ roomId: talk, subscribe: true, replayed: true, cursor: { seq: 2 }, token: 7 });
    } finally {
      SignalResolver.setLocalPublish(() => undefined, adaptor);
    }
  });

  test("are left by the socket and the adaptor before a cleanup runs, and a room not held is left by nobody", async () => {
    const { wsRoutes, socket, flushed } = mount();
    const ws = socket();
    await wsRoutes.talk?.(ws, [validId], "subscribe");
    flushed();
    const left = { type: "sub", roomId: talk, requestRoomId: talk, subscribe: false };
    expect(await wsRoutes.talk?.(ws, [validId], "unsubscribe")).toEqual(left);
    expect(flushed()).toEqual([`socket unsubscribes ${talk}`, `adaptor leaves ${talk}`, `unsubscribe ${validId}`]);
    expect(await wsRoutes.talk?.(ws, [validId], "unsubscribe")).toEqual(left);
    expect(flushed()).toEqual([]);
  });

  test("are taken back one by one from a caller its guard refuses now, and no other room is", async () => {
    const { wsRoutes, socket, recheck, flushed } = mount();
    const ws = socket({ role: "member" });
    await wsRoutes.staff?.(ws, [validId], "subscribe");
    await wsRoutes.talk?.(ws, [validId], "subscribe");
    await wsRoutes.staff?.(ws, [otherId], "subscribe");
    flushed();
    expect(await recheck(ws)).toEqual([]);
    expect(flushed()).toEqual([]);

    ws.data.account = { role: "guest" };
    const error = spyOn(SignalResolver.logger, "error").mockImplementation(() => undefined);
    try {
      expect(await recheck(ws)).toEqual([`staff-${validId}`, `staff-${otherId}`]);
      expect(error.mock.calls).toEqual([["WebSocket cleanup handler failed: Error: the cleanup broke"]]);
    } finally {
      error.mockRestore();
    }
    expect(flushed()).toEqual(
      [validId, otherId].flatMap((id) => [
        `socket unsubscribes staff-${id}`,
        `adaptor leaves staff-${id}`,
        `unsubscribe staff ${id}`,
      ]),
    );
    expect(await wsRoutes.talk?.(ws, [validId], "unsubscribe")).toMatchObject({ roomId: talk });
    expect(flushed()).toContain(`adaptor leaves ${talk}`);
  });

  test("are cleaned up before the adaptor lets a closed socket go, and hold nothing after", async () => {
    const { wsRoutes, socket, recheck, open, close, flushed } = mount();
    const ws = socket();
    await open(ws);
    await wsRoutes.talk?.(ws, [validId], "subscribe");
    expect(flushed()[0]).toBe("adaptor takes the socket");
    await close(ws);
    expect(flushed()).toEqual([`unsubscribe ${validId}`, `disconnect ${validId}`, "adaptor lets the socket go"]);
    expect(await recheck(ws)).toEqual([]);
    expect(await wsRoutes.talk?.(ws, [validId], "unsubscribe")).toMatchObject({ subscribe: false });
    expect(flushed()).toEqual([]);
    expect(await wsRoutes.talk?.(ws, [validId], "subscribe")).toMatchObject({ subscribe: false });
    expect(flushed()).toEqual([`unsubscribe ${validId}`, `disconnect ${validId}`]);
  });

  test("give up a room that cannot be joined, tell the caller why, and take it on the next try", async () => {
    let isAway = true;
    const { wsRoutes, socket, close, flushed } = mount(() => isAway);
    const ws = socket();
    await expect(wsRoutes.talk?.(ws, [validId], "subscribe")).rejects.toThrow("the broker is away");
    expect(flushed()).toEqual([
      `adaptor joins ${talk}`,
      `socket unsubscribes ${talk}`,
      `adaptor leaves ${talk}`,
      `unsubscribe ${validId}`,
    ]);
    isAway = false;
    expect(await wsRoutes.talk?.(ws, [validId], "subscribe")).toMatchObject({ subscribe: true });
    await close(ws);
  });
});

describe("a subscribe that is still running", () => {
  test("asks its guards again for every recheck that came meanwhile, one that came while they were asked included", async () => {
    const asked: string[] = [];
    const entered = Promise.withResolvers<void>();
    const held = Promise.withResolvers<void>();
    let onAsk: () => Promise<unknown> = () => Promise.resolve();
    class Counted {
      static name = "Counted";
      static scope = "account" as const;
      async canPass(context: SignalContext) {
        const role = context.get<{ role?: string }>("account")?.role ?? "none";
        asked.push(role);
        await onAsk();
        return role === "member";
      }
    }
    class SlowEndpoint extends endpoint(serverResolverTestServiceModel, (builder) => ({
      slow: builder
        .pubsub(Int, { guards: [Counted] })
        .room("roomId", ID)
        .exec(async () => {
          entered.resolve();
          await held.promise;
        }),
    })) {}
    const { wsRoutes, socket, recheck, flushed } = roomsOf(SlowEndpoint);
    const ws = socket({ role: "member" });
    const subscribing = wsRoutes.slow?.(ws, [validId], "subscribe");
    await entered.promise;
    await recheck(ws);
    onAsk = async () => {
      onAsk = () => Promise.resolve();
      ws.data.account = { role: "guest" };
      await recheck(ws);
    };
    held.resolve();
    await expect(subscribing).rejects.toMatchObject({
      statusCode: 403,
      message: expect.stringContaining('"slow" was withdrawn while it was subscribed to'),
    });
    expect(asked).toEqual(["member", "member", "guest"]);
    expect(flushed()).toEqual([]);
  });
});

describe("a look at many rooms", () => {
  const looks: (() => void)[] = [];
  let isWaiting = false;
  class Slow implements Guard {
    static name = "Slow";
    static scope: GuardScope = "account";
    async canPass() {
      if (isWaiting) await new Promise<void>((resolve) => looks.push(resolve));
      return true;
    }
  }
  class SlowEndpoint extends endpoint(serverResolverTestServiceModel, (builder) => ({
    slow: builder
      .pubsub(Int, { guards: [Slow] })
      .room("roomId", ID)
      .exec(() => undefined),
  })) {}
  const idOf = (n: number) => n.toString(16).padStart(24, "0");
  const started = async (count: number) => {
    for (let turn = 0; turn < 1_000 && looks.length < count; turn++) await Promise.resolve();
    expect(looks).toHaveLength(count);
    return looks.splice(0);
  };
  const joined = async (count: number) => {
    const { wsRoutes, socket, recheck } = roomsOf(SlowEndpoint);
    const ws = socket();
    for (let n = 0; n < count; n++) await wsRoutes.slow?.(ws, [idOf(n)], "subscribe");
    isWaiting = true;
    jest.useFakeTimers();
    return () => recheck(ws);
  };
  beforeEach(() => void (isWaiting = false));
  afterEach(() => void jest.useRealTimers());

  test("keeps every room that is judged within ten seconds, however long all of them take", async () => {
    const recheck = await joined(40);
    const revoked = recheck();
    for (let round = 0; round < 5; round++) {
      const ends = await started(8);
      jest.advanceTimersByTime(9_000);
      for (const end of ends) end();
    }
    expect(await revoked).toEqual([]);
  });

  test("gives up one that never answers after ten seconds, and goes on with the rooms after it", async () => {
    const recheck = await joined(12);
    const revoked = recheck();
    await started(8);
    jest.advanceTimersByTime(10_000);
    for (const end of await started(4)) end();
    expect(await revoked).toEqual(Array.from({ length: 8 }, (_, n) => `slow-${idOf(n)}`));
  });
});

test("a socket that is left with too many cleanups by its subscribes is closed, and told why", async () => {
  class HoardingEndpoint extends endpoint(serverResolverTestServiceModel, (builder) => ({
    hoard: builder
      .pubsub(Int, { guards: [Public] })
      .room("roomId", ID)
      .with(Ws)
      .exec((_roomId, ws) => {
        for (let at = 0; at <= WsCleanups.max; at += 1) ws.on("disconnect", () => undefined);
      }),
  })) {}
  const { wsRoutes, socket, close, flushed } = roomsOf(HoardingEndpoint);
  const warn = spyOn(SignalResolver.logger, "warn").mockImplementation(() => undefined);
  const ws = socket();
  try {
    await wsRoutes.hoard?.(ws, [validId], "subscribe");
    expect(flushed()[0]).toBe("socket closed 1013 too many cleanups");
    expect(warn.mock.calls.map(([line]) => String(line))).toEqual([
      expect.stringContaining(`"hoard" left more than ${WsCleanups.max} cleanups on one socket`),
    ]);
  } finally {
    warn.mockRestore();
    await close(ws);
  }
});
