import { decodeJwtPayload, isRecord } from "akanjs/common";
import { canonicalJson } from "../common/websocketContract";
import { RoomKey } from "./roomKey";
import type { SignalContext } from "./signalContext";

const tokenTimes = ["iat", "exp", "nbf", "jti"];

/** The query a live room is routed by, and the `.with()` arguments it was built for, to tell whether either changed. */
export class RoomQuery {
  static readonly #marks = new WeakMap<object, { args: string | null; query: string | null }>();

  static keepArgs(context: SignalContext) {
    if (!context.endpointInfo.signalOption.live) return;
    RoomQuery.#marks.set(context, { args: RoomQuery.#argsMarkOf(context, context.internalArgs), query: null });
  }

  static keep(context: SignalContext, query: unknown) {
    if (!context.endpointInfo.signalOption.live) return;
    const args = RoomQuery.#marks.get(context)?.args ?? null;
    RoomQuery.#marks.set(context, { args, query: RoomQuery.#markOf(query) });
  }

  static isBuiltFor(context: SignalContext, internalArgs: unknown[]): boolean {
    const mark = RoomQuery.#argsMarkOf(context, internalArgs);
    return mark !== null && mark === RoomQuery.#marks.get(context)?.args;
  }

  static isRoutedBy(context: SignalContext, query: unknown): boolean {
    return RoomQuery.#markOf(query) === RoomQuery.#marks.get(context)?.query;
  }

  static #argsMarkOf(context: SignalContext, internalArgs: unknown[]): string | null {
    const token = context.getWebSocketContext<{ credentialToken?: () => string | null }>().ws.data.credentialToken?.();
    return RoomQuery.argsMarkOf(token ? RoomQuery.withoutTimesOf(token, internalArgs) : internalArgs);
  }

  //? Each renewal writes them anew for the same caller. A field of the app's that has such a name can hold another value.
  static withoutTimesOf(token: string, internalArgs: unknown[]): unknown[] {
    const claims = RoomQuery.#claimsOf(token);
    const isTime = (key: string, value: unknown) => tokenTimes.includes(key) && claims[key] === value;
    return internalArgs.map((arg) =>
      isRecord(arg) && Object.getPrototypeOf(arg) === Object.prototype
        ? Object.fromEntries(Object.entries(arg).filter(([key, value]) => !isTime(key, value)))
        : arg,
    );
  }

  //? A device's key is no JWT, and carries no times.
  static #claimsOf(token: string): Record<string, unknown> {
    try {
      const claims = decodeJwtPayload<unknown>(token);
      return isRecord(claims) ? claims : {};
    } catch {
      return {};
    }
  }

  /** `null` where a value holds more than data, such as a socket or a function: two of those can print the same. */
  static argsMarkOf(internalArgs: unknown[]): string | null {
    return RoomQuery.#isData(internalArgs) ? RoomQuery.#markOf(internalArgs) : null;
  }

  static #markOf(value: unknown): string {
    return RoomKey.digest(canonicalJson(value ?? null));
  }

  static #isData(value: unknown, within: object[] = []): boolean {
    if (value === null || value === undefined || typeof value === "string" || typeof value === "boolean") return true;
    if (typeof value === "number") return Number.isFinite(value);
    if (typeof value !== "object" || within.includes(value)) return false;
    if (!Array.isArray(value) && ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return false;
    return Object.values(value).every((item) => RoomQuery.#isData(item, [...within, value]));
  }
}
