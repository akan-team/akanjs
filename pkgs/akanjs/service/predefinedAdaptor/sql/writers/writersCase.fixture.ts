import type { DrawnChange, DrawnCondition, DrawnFields, DrawnIndex, PlainObject } from "../drawn/drawnCase.fixture";

export type Seat = "left" | "right";

export interface MarkedUpdate {
  do: "update";
  row: string;
  where?: DrawnCondition[];
  changes: DrawnChange[];
}
export interface MarkedUpsert {
  do: "upsert";
  /** `key` has a unique index over live rows, `slot` has none: there only the upsert itself keeps a second row out. */
  by: "key" | "slot";
  value: string;
  changes: DrawnChange[];
}

export type WriterStep = { after?: number } & (
  | MarkedUpdate
  | MarkedUpsert
  | { do: "updateMany"; where: DrawnCondition[]; changes: DrawnChange[]; batches?: true }
  | { do: "bulkWrite"; operations: (MarkedUpdate | MarkedUpsert)[] }
  | { do: "create"; row: string; doc: PlainObject }
  | { do: "change"; row: string; changes: DrawnChange[] }
  /** A save with `refuseOverwrite`, tried again on a refreshed document. `held` goes on with the one in hand. */
  | { do: "checkedSave"; row: string; changes: DrawnChange[]; tries: number; held?: true }
  /** A save of a field no other writer has, and with `mood` of one that each of them writes unseen. */
  | { do: "save"; row: string; mood?: true; held?: true; by?: "update" }
  | { do: "take"; row: string; seat: Seat; by: "change" | "checkedSave" | "update" }
  | { do: "leave"; row: string; seat: Seat }
  | { do: "remove"; row: string; by?: "query" }
  | { do: "removeMany"; where: DrawnCondition[] }
  | { do: "restore"; row: string }
  | { do: "purge"; row: string }
  | { do: "upsertById"; register: string; version: number; isNewer?: true }
  | { do: "transaction"; steps: WriterStep[]; fails?: true }
);

export interface Writer {
  /** Which of the two servers it writes on. */
  server: 0 | 1;
  steps: WriterStep[];
}

export interface WritersCase {
  /** The rows that are there before the first write, by name. */
  rows: Record<string, PlainObject>;
  /** The other of the two tables, whose fields have indexes: a list's is a table of its own that triggers fill. */
  indexed?: true;
  writers: Writer[];
  /** What the lists on screen ask for, on both servers; each row is then written by its documents alone. */
  live?: DrawnCondition[][];
  /** How many reads a hook of the model does after each write, before the lists hear of it, one after the other. */
  hooks?: number[];
  /** How many turns of the event loop each save waits between its read and its write, one after the other. */
  pauses: number[];
}

export const mostWriters = 4;

/** Every write that says so adds its own mark to `marks`, which so tells who wrote the row and in which order. */
export const writerFields: DrawnFields = {
  board: { kind: "String" },
  marks: { kind: "String", many: "list" },
  count: { kind: "Int", default: 0 },
  level: { kind: "Int", default: 0 },
  word: { kind: "String", default: "none" },
  tags: { kind: "String", many: "list" },
  inner: {
    kind: "Object",
    fields: { hits: { kind: "Int", default: 0 }, notes: { kind: "String", many: "list" } },
  },
  mood: { kind: "String", default: "calm" },
  left: { kind: "Boolean", default: false },
  right: { kind: "Boolean", default: false },
  version: { kind: "Int", default: 0 },
  key: { kind: "String", optional: true },
  slot: { kind: "String", optional: true },
  ...Object.fromEntries(
    Array.from({ length: mostWriters }, (_, idx) => [`mine${idx}`, { kind: "String", optional: true }] as const),
  ),
};

const unique: DrawnIndex = { fields: { board: 1, key: 1 }, unique: true, where: [{ path: "removedAt", op: "empty" }] };

export const writerIndexes: { [table in "bare" | "indexed"]: DrawnIndex[] } = {
  bare: [unique],
  indexed: [
    unique,
    { fields: { board: 1, tags: 1 } },
    { fields: { marks: 1 } },
    { fields: { board: 1, word: 1, count: -1 } },
    { fields: { board: 1, slot: 1 } },
    { fields: { removedAt: 1, word: 1 } },
  ],
};
