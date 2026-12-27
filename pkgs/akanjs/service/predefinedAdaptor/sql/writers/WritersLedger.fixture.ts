import type { PlainObject } from "../drawn/drawnCase.fixture";
import type { ReferenceRow } from "../drawn/ReferenceValues.fixture";
import type { Seat, WriterStep } from "./writersCase.fixture";

/** Between them the write ran, on a clock that goes up by one with each call and each answer. */
export interface Span {
  calledAt: number;
  answeredAt: number;
}

export interface MarkedWrite extends Span {
  mark: string;
  writer: number;
  /** The one row it named, where it named one. */
  row?: string;
  needs?: "live" | "removed";
  /** What it makes of a row, `null` for one it made itself, or in words why it could not have written it. */
  made: (row: ReferenceRow | null) => ReferenceRow | string;
  /** The document it was answered with. */
  answer?: PlainObject;
}

export type UnmarkedWrite = Span & { mark: string; writer: number } & (
    | { do: "save"; row: string; isMood: boolean }
    | { do: "seat"; row: string; seat: Seat; isTaken: boolean }
    | { do: "remove"; rows: number; row?: string }
    | { do: "purge"; rows: number; row: string }
    | { do: "register"; register: string; version: number; isNewer: boolean; isWritten: boolean; isInsert: boolean }
  );

/** In how many rows the marks of one answer have to be, all of them counted together. */
export interface Count {
  marks: string[];
  rows: number;
}

export interface Landed {
  marked: MarkedWrite[];
  unmarked: UnmarkedWrite[];
  counts: Count[];
}

export interface Refused {
  code: string;
  writer: number;
  mark: string;
  step: WriterStep;
  row?: string;
  /** When the document was read whose save was refused. */
  readAt?: number;
  /** Its own transaction wrote the row since then, which the ledger is not told of when all of it is undone. */
  isOwn?: boolean;
  refusedAt: number;
}

export class WritersLedger {
  readonly marked = new Map<string, MarkedWrite & { landedAt: number }>();
  readonly unmarked: (UnmarkedWrite & { landedAt: number })[] = [];
  readonly counts: Count[] = [];
  readonly refused: Refused[] = [];
  #clock = 0;

  tick() {
    return ++this.#clock;
  }

  static nothing(): Landed {
    return { marked: [], unmarked: [], counts: [] };
  }

  /** What an answered call, or a transaction that committed, wrote. */
  land({ marked, unmarked, counts }: Landed) {
    const landedAt = this.tick();
    for (const write of marked) this.marked.set(write.mark, { ...write, landedAt });
    this.unmarked.push(...unmarked.map((write) => ({ ...write, landedAt })));
    this.counts.push(...counts);
  }
}
