import { totalmem } from "node:os";
import { LoopTurn } from "../../../loopTurn";
import { quoteIdent } from "../values";
import type { SearchIndexOwner } from "./types";

/** Reads an index from the disk a little at a time, so that its drop, which holds the server, finds it in memory. */
export class FtsReadAhead {
  static readonly #aimMs = 30;
  static readonly #rows = { first: 32, least: 8 };
  //* A row of `data` is a page of the disk. A quick step may have found its pages in memory, and tells nothing of the next.
  static readonly #tables = [
    { table: "data", value: "block", most: 256 },
    { table: "docsize", value: "sz", most: 16_384 },
  ];
  //* From memory the drop of so much takes 0.6 to 2.5 s, and a gateway restarts a server that is silent for 5.
  static readonly #mostBytes = 512 * 1024 * 1024;
  //* What fts5 fills a page of an index with, by default.
  static readonly #pageBytes = 4096;
  readonly #owner: SearchIndexOwner;
  readonly #index: string;

  constructor(owner: SearchIndexOwner, index: string) {
    this.#owner = owner;
    this.#index = index;
  }

  static get mostBytes() {
    return Math.min(FtsReadAhead.#mostBytes, (process.constrainedMemory() || totalmem()) / 4);
  }

  /** About how large the index is, by the last page of each of its segments: adding all pages up would read them. */
  async size() {
    const pages = quoteIdent(`${this.#index}_idx`);
    const told = await this.#owner
      .getConnection()
      .prepare(
        `WITH RECURSIVE "segment"("id") AS (
           SELECT min("segid") FROM ${pages}
           UNION ALL
           SELECT (SELECT min("segid") FROM ${pages} WHERE "segid" > "id") FROM "segment" WHERE "id" IS NOT NULL
         )
         SELECT total((SELECT "pgno" >> 1 FROM ${pages} WHERE "segid" = "id" ORDER BY "term" DESC LIMIT 1)) AS "pages"
         FROM "segment"`,
      )
      .get<{ pages: number }>();
    return Number(told?.pages ?? 0) * FtsReadAhead.#pageBytes;
  }

  /** Ends where `onStep`, told how long a step took, says so. */
  async run(onStep: (ms: number) => Promise<boolean>) {
    let rows = FtsReadAhead.#rows.first;
    for (const { table, value, most } of FtsReadAhead.#tables)
      for (let after = 0; ;) {
        //? Before the clock: a wait for other requests says nothing of how long a step takes.
        await LoopTurn.before("read");
        const from = performance.now();
        const last = await this.#read(`${this.#index}_${table}`, value, after, rows);
        const ms = performance.now() - from;
        if (last === null) break;
        after = last;
        const fits = (rows * FtsReadAhead.#aimMs) / Math.max(1, ms);
        rows = Math.round(Math.max(FtsReadAhead.#rows.least, Math.min(fits, rows * 2, most)));
        if (!(await onStep(ms))) return;
      }
  }

  async #read(table: string, value: string, after: number, rows: number) {
    //? Not `length`: that reads the head of a row, and leaves what of it lies on further pages.
    const step = await this.#owner
      .getConnection()
      .prepare(
        `SELECT max("id") AS "last", count(substr("value", -1)) FROM
         (SELECT "id", ${quoteIdent(value)} AS "value" FROM ${quoteIdent(table)} WHERE "id" > ? ORDER BY "id" LIMIT ${rows})`,
      )
      .get<{ last: number | null }>(after);
    return step?.last ?? null;
  }
}
