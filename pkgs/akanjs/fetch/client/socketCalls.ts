import type { FetchPolicy } from "akanjs/common";
import type { SerializedEndpoint } from "akanjs/signal";
import type { CallHost } from "./callHost";
import { refuseInApp, refuseInRender } from "./callRefusals";
import type { FetchHandler } from "./fetchClientTypes";
import type { LiveSubscribePolicy } from "./liveReads";
import { roomHandlersOf, roomIdOf } from "./roomHandlers";
import { makeArgSerializer, makeReturnParser, sendsRawBytes } from "./signalCatalog";
import { ViewBridge } from "./viewBridge";

export const subscribeCallOf = (host: CallHost, key: string, endpoint: SerializedEndpoint): FetchHandler => {
  const roomArgs = endpoint.args.filter((arg) => arg.type === "room");
  const roomArgLength = roomArgs.length;
  const serializerMap = makeArgSerializer(endpoint.args);
  const parseReturn = makeReturnParser(endpoint.returns);
  return (...argData) => {
    refuseInApp(key, host.ErrorCls);
    //? A bridged tab has no socket to subscribe on: the room never fires, and a queued frame would never leave.
    if (ViewBridge.current) return () => undefined;
    const args = argData.slice(0, roomArgLength);
    const handleEvent = argData[roomArgLength] as (data: unknown) => void;
    const fetchPolicy = argData[roomArgLength + 1] as LiveSubscribePolicy | undefined;
    const data = roomArgs.map((arg, idx) => serializerMap.get(arg.name)?.(args[idx]) ?? null);
    const wrapped = (data: unknown) => {
      host.inflight.detach();
      const parsedReturn = parseReturn(data, { crystalize: fetchPolicy?.crystalize ?? true });
      handleEvent(parsedReturn);
    };
    const ws = host.target.wsOf(fetchPolicy?.origin);
    const detach = () => host.inflight.detach();
    const roomId = roomIdOf(key, roomArgs, data);
    const room = { key, data, roomId, handleEvent: wrapped, ...roomHandlersOf(fetchPolicy, detach) };
    ws.subscribe(room);
    return () => ws.unsubscribe(room);
  };
};

export const emitCallOf = (host: CallHost, key: string, endpoint: SerializedEndpoint): FetchHandler => {
  const msgArgs = endpoint.args.filter((arg) => arg.type === "msg");
  const msgArgLength = msgArgs.length;
  const serializerMap = makeArgSerializer(endpoint.args);
  return (...argData) => {
    refuseInApp(key, host.ErrorCls);
    const fetchPolicy = argData[msgArgLength] as FetchPolicy | undefined;
    refuseInRender(key, fetchPolicy, host.ErrorCls);
    if (ViewBridge.current) return;
    const args = argData.slice(0, msgArgLength);
    const data = msgArgs.map((arg, idx) =>
      sendsRawBytes(arg, args[idx]) ? args[idx] : (serializerMap.get(arg.name)?.(args[idx]) ?? null),
    );
    if (!fetchPolicy?.keepsReads) host.inflight.forget();
    host.target.wsOf(fetchPolicy?.origin).emit(key, data);
  };
};

export const listenCallOf = (host: CallHost, key: string, endpoint: SerializedEndpoint): FetchHandler => {
  const parseReturn = makeReturnParser(endpoint.returns);
  return ((handleEvent: (data: unknown) => void, fetchPolicy: FetchPolicy = {}) => {
    const wrapped = (data: unknown) => {
      host.inflight.detach();
      const parsedReturn = parseReturn(data, { crystalize: fetchPolicy?.crystalize ?? true });
      handleEvent(parsedReturn);
    };
    const ws = host.target.wsOf(fetchPolicy.origin);
    ws.on(key, wrapped);
    return () => ws.off(key, wrapped);
  }) as FetchHandler;
};
