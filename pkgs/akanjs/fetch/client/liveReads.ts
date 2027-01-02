import type { FetchPolicy } from "akanjs/common";
import type { LimitRetry } from "./callBudget";

export interface LiveRoomReads {
  /** Asked for as each subscribe is sent, a reconnect's too. */
  cursors(): string[] | undefined;
  /** `current` is what the server answered, absent from one that knows no cursors. */
  subscribed(current?: boolean): void;
  /** Whether rows were read since the socket was last heard of, which a replay of what it missed would tell twice. */
  hasReadSince?(at: number): boolean;
}

export interface LiveSubscribePolicy extends FetchPolicy {
  reads?: LiveRoomReads;
}

export interface OwnReadPolicy extends FetchPolicy {
  /** Goes after the declared search arguments, for what a store asks of its list and no app does. */
  beside?: string;
  retry?: LimitRetry;
}

//? On globalThis: a server bundle can carry its own copy of this module beside the one that built the fetch client.
const CURSORS_KEY = Symbol.for("akanjs.fetch.liveReadCursors");
const globalWithCursors = globalThis as typeof globalThis & { [CURSORS_KEY]?: WeakMap<object, string[]> };
const cursors = globalWithCursors[CURSORS_KEY] ?? new WeakMap<object, string[]>();
globalWithCursors[CURSORS_KEY] = cursors;

const isObject = (value: unknown): value is object => typeof value === "object" && value !== null;

/** The live cursors an answer came with, kept beside the rows through every copy the client makes of them. */
export class LiveReads {
  static readonly initKey = "liveReads";

  static note<Value>(value: Value, cursor: string | null): Value {
    if (cursor && isObject(value)) cursors.set(value, [cursor]);
    return value;
  }

  static carry<Value>(from: unknown, to: Value): Value {
    const held = isObject(from) ? cursors.get(from) : undefined;
    if (held && isObject(to)) cursors.set(to, held);
    return to;
  }

  static of(...values: unknown[]): string[] | undefined {
    const held = values.flatMap((value) => (isObject(value) ? (cursors.get(value) ?? []) : []));
    return held.length ? held : undefined;
  }

  static initOf(...values: unknown[]): { [LiveReads.initKey]?: string[] } {
    const held = LiveReads.of(...values);
    return held ? { [LiveReads.initKey]: held } : {};
  }

  static seed<List extends object>(init: object, list: List): List {
    const held = (init as { [LiveReads.initKey]?: string[] })[LiveReads.initKey];
    if (held) cursors.set(list, held);
    return list;
  }
}
