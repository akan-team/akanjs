export type PageFaultKind = "error" | "rejection" | "caught" | "blank" | "stalled" | "chunk" | "circle";

export interface FaultRow {
  kind: PageFaultKind;
  name: string;
  message: string;
  place: string;
  code: string;
  num: number;
}

interface HeldRow {
  row: FaultRow;
  sentAt: number;
}

//* What one page tells of its faults: each cause once at once and then as a count, a few causes an hour, a few sends an hour, so a page that breaks over and over costs a handful of calls.
export class FaultBuffer {
  static readonly causesPerHour = 8;
  static readonly sendsPerHour = 12;
  static readonly againMs = 5 * 60_000;
  static readonly maxNum = 1_000;
  static readonly #hourMs = 3_600_000;
  readonly #rows = new Map<string, HeldRow>();
  #hourAt = Number.NEGATIVE_INFINITY;
  #sendNum = 0;

  add(row: FaultRow, now: number) {
    this.#turnHour(now);
    const key = JSON.stringify([row.kind, row.name, row.message, row.place]);
    const held = this.#rows.get(key);
    if (held) {
      held.row.num = Math.min(held.row.num + row.num, FaultBuffer.maxNum);
      return;
    }
    if (this.#rows.size >= FaultBuffer.causesPerHour) return;
    this.#rows.set(key, { row: { ...row }, sentAt: Number.NEGATIVE_INFINITY });
  }

  take(now: number, isLeaving = false) {
    this.#turnHour(now);
    if (this.#sendNum >= FaultBuffer.sendsPerHour) return [];
    const dueList = [...this.#rows.values()].filter(
      ({ row, sentAt }) => row.num > 0 && (isLeaving || now - sentAt >= FaultBuffer.againMs),
    );
    if (!dueList.length) return [];
    this.#sendNum += 1;
    return dueList.map((held) => {
      const row = { ...held.row };
      held.row.num = 0;
      held.sentAt = now;
      return row;
    });
  }

  #turnHour(now: number) {
    if (now - this.#hourAt < FaultBuffer.#hourMs) return;
    this.#hourAt = now;
    this.#sendNum = 0;
    for (const [key, { row }] of this.#rows) if (!row.num) this.#rows.delete(key);
  }
}
