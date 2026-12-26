import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { TraceContext } from "../common/TraceContext";

//? Security: what shows a gateway that one of its replicas made a call, and for which request. The id alone shows
//? nothing: every answer names it to its caller, and a proxy on this machine passes on whatever a caller sends.
export class OwnCall {
  static readonly keyEnv = "AKAN_OWN_CALL_KEY";
  static readonly #shape = /^([0-9a-f]{32})\.([\w-]{43})$/;

  static newKey(): string {
    return randomBytes(32).toString("base64url");
  }

  static mark(traceId: string, key = process.env[OwnCall.keyEnv]): string | undefined {
    return key ? `${traceId}.${OwnCall.#mac(traceId, key).toString("base64url")}` : undefined;
  }

  /** The id of the request a call was made for, or `null` unless a holder of `key` made it. */
  static madeFor(headers: Headers, key: string): string | null {
    const [, traceId, mac] = OwnCall.#shape.exec(headers.get(TraceContext.ownCallHeader) ?? "") ?? [];
    if (!traceId || !mac) return null;
    return timingSafeEqual(Buffer.from(mac, "base64url"), OwnCall.#mac(traceId, key)) ? traceId : null;
  }

  static #mac(traceId: string, key: string): Buffer {
    return createHmac("sha256", key).update(traceId).digest();
  }
}
