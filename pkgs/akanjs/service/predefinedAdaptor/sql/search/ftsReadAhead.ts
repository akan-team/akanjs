import { totalmem } from "node:os";
import { quoteIdent } from "../values";
import type { SearchIndexOwner } from "./types";

/** Reads an index from the disk a little at a time, so that its drop, which holds the server, finds it in memory. */
export class FtsReadAhead {
  static readonly #aimMs = 30;
  static readonly #rows = { first: 32, least: 8, most: 8192 };
  //* From memory the drop of so much takes 0.6 to 2.5 s, and a gateway restarts a server that is silent for 5.
  static readonly #mostBytes = 512 * 1024 * 1024;
  readonly #owner: SearchIndexOwner;
  readonly #index: string;

  constructor(owner: SearchIndexOwner, index: string) {
    this.#owner = owner;
    this.#index = index;
  }

  static get mostBytes() {
    return Math.min(FtsReadAhead.#mostBytes, (process.constrainedMemory() || totalmem()) / 4);
  }

  /** Returns false for an index of more than `mostBytes`. Ends where `onStep`, told how long a step took, says so. */
  async run(onStep: (ms: number) => Promise<boolean>) {
    let left = FtsReadAhead.mostBytes;
    let rows = FtsReadAhead.#rows.first;
    for (const [table, value] of [
      ["data", "block"],
      ["docsize", "sz"],
    ])
      for (let after = 0; ;) {
        const from = performance.now();
        const step = await this.#read(`${this.#index}_${table}`, value, after, rows);
        const ms = performance.now() - from;
        if (step.last === null) break;
        after = step.last;
        left -= step.bytes;
        if (left < 0) return false;
        const { least, most } = FtsReadAhead.#rows;
        const fits = (rows * FtsReadAhead.#aimMs) / Math.max(1, ms);
        rows = Math.round(Math.max(least, Math.min(fits, rows * 2, most)));
        if (!(await onStep(ms))) return true;
      }
    return true;
  }

  async #read(table: string, value: string, after: number, rows: number) {
    //? `length` alone reads the head of a row, and leaves what of it lies on further pages.
    const step = await this.#owner
      .getConnection()
      .prepare(
        `SELECT max("id") AS "last", total(length("value")) AS "bytes", count(substr("value", -1)) FROM
         (SELECT "id", ${quoteIdent(value)} AS "value" FROM ${quoteIdent(table)} WHERE "id" > ? ORDER BY "id" LIMIT ${rows})`,
      )
      .get<{ last: number | null; bytes: number }>(after);
    return { last: step?.last ?? null, bytes: Number(step?.bytes ?? 0) };
  }
}
