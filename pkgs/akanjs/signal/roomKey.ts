import { Any, type Cls, type PrimitiveScalar } from "akanjs/base";
import { isRecord } from "akanjs/common";
import { type ConstantModelRef, InputParser, serialize } from "akanjs/constant";
import { canonicalJson, websocketRoomContract } from "../common/websocketContract";
import type { ArgInfo } from "./endpointInfo";

export class RoomKey {
  static idOf(key: string, args: ArgInfo[], values: unknown[]): string {
    return websocketRoomContract.roomOf(
      key,
      args.map((arg, idx) =>
        arg.argRef === Any
          ? websocketRoomContract.jsonTokenOf(values[idx])
          : websocketRoomContract.tokenOf(RoomKey.#entriesUnordered(values[idx])),
      ),
    );
  }

  //? The order a page or a publisher filled a Map in is no part of the room: as a record, its keys are sorted.
  static #entriesUnordered(value: unknown): unknown {
    if (Array.isArray(value)) return value.map((item) => RoomKey.#entriesUnordered(item));
    const isPlain = isRecord(value) && Object.getPrototypeOf(value) === Object.prototype;
    const entries = value instanceof Map ? [...value] : isPlain ? Object.entries(value) : null;
    return entries ? Object.fromEntries(entries.map(([key, item]) => [key, RoomKey.#entriesUnordered(item)])) : value;
  }

  //? A publisher's arguments take the subscriber's wire round trip, so parser defaults and relation ids line up.
  static idOfPublished(key: string, args: ArgInfo[], values: unknown[]): string {
    return RoomKey.idOf(
      key,
      args,
      args.map((arg, idx) => RoomKey.#asReceived(arg, values[idx])),
    );
  }

  static #asReceived(arg: ArgInfo, value: unknown): unknown {
    try {
      const nullable = arg.option?.nullable;
      const sent = serialize(arg.argRef as ConstantModelRef | PrimitiveScalar, arg.arrDepth, value, "input", {
        nullable,
      });
      const wire: unknown = JSON.parse(JSON.stringify(sent) ?? "null");
      return InputParser.parse(arg.argRef as Cls, arg.arrDepth, wire, { key: arg.name, nullable, enum: arg.enum });
    } catch {
      return value;
    }
  }

  //? The query is in the digest: two subscribers whose queries differ never share the room one of them is routed by.
  static liveIdOf(baseId: string, internalArgs: unknown[], query: unknown): string {
    const internal = internalArgs.map((value) => {
      const id = value && typeof value === "object" ? (value as { id?: unknown }).id : undefined;
      return typeof id === "string" ? { id } : (value ?? null);
    });
    return websocketRoomContract.liveOf(baseId, RoomKey.digest(canonicalJson({ internal, query: query ?? null })));
  }

  static digest(text: string): string {
    return new Bun.CryptoHasher("sha256").update(text).digest("hex").slice(0, 32);
  }
}
