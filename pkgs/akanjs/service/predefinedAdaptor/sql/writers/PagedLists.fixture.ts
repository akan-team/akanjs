import type { DocumentQuery } from "akanjs/document";
import type { DocumentRecord } from "../types";
import { WriterRun } from "./WriterRun.fixture";
import type { Fault } from "./WritersJudge.fixture";
import type { WriterServer } from "./WritersTable.fixture";

interface PagedList {
  where: object;
  /** Of every case that was drawn so far, so that a page is full before an index of its filter ends. */
  isOfAll?: true;
  sort: Record<string, 1 | -1>;
  limit: number;
  skip?: number;
}

/** Pages that both servers read over and over while others write, each time the way they read them last. */
export class PagedLists {
  static readonly #lists: PagedList[] = [
    { where: { word: "one", count: { gte: 1 } }, sort: { createdAt: -1 }, limit: 2 },
    { where: { count: { gte: 2 } }, isOfAll: true, sort: { createdAt: -1 }, limit: 3 },
    { where: { count: { gte: 9 } }, isOfAll: true, sort: { createdAt: -1 }, limit: 2 },
    //? A look goes along 64 rows at first. These pages need nearly all that match among those, and a write makes them short.
    ...[20, 28].map((limit): PagedList => {
      return { where: { word: { oneOf: ["one", "two"] } }, isOfAll: true, sort: { createdAt: -1 }, limit, skip: 2 };
    }),
    { where: { word: { oneOf: ["one", "two"] } }, isOfAll: true, sort: { count: -1 }, limit: 4 },
  ];
  readonly #servers: WriterServer[];
  readonly #board: string;

  constructor(servers: WriterServer[], board: string) {
    this.#servers = servers;
    this.#board = board;
  }

  async readDuring(writing: Promise<unknown>) {
    let isOver = false;
    const over = writing.finally(() => {
      isOver = true;
    });
    const reading = this.#servers.map(async ({ store }) => {
      while (!isOver) {
        for (const list of PagedLists.#lists) await this.#page(store, list);
        await WriterRun.turns(1);
      }
    });
    await Promise.all([over, ...reading]);
  }

  /** A page read the way that was kept before the last write, where a plain read of every row has another. */
  async fault(): Promise<Fault | null> {
    for (const [server, { store }] of this.#servers.entries())
      for (const list of PagedLists.#lists) {
        const { sort, limit, skip = 0 } = list;
        const rows: DocumentRecord[] = await store.find(this.#queryOf(list), { withRemoved: true });
        const expected = rows
          .filter(({ removedAt }) => !removedAt)
          .sort(PagedLists.#orderOf(sort))
          .slice(skip, skip + limit)
          .map(({ id }) => String(id));
        const found = (await this.#page(store, list)).map(({ id }) => String(id));
        if (!Bun.deepEquals(found, expected))
          return { what: "a page is not the one of the rows stored", server, ...list, expected, found };
      }
    return null;
  }

  static #orderOf(sort: PagedList["sort"]) {
    const [[path, direction]] = Object.entries(sort);
    return (one: DocumentRecord, other: DocumentRecord) => {
      const apart = Number(one[path]) - Number(other[path]);
      return direction * (apart || (String(one.id) < String(other.id) ? -1 : 1));
    };
  }

  #queryOf({ where, isOfAll }: PagedList) {
    return { ...(isOfAll ? {} : { board: this.#board }), ...where } as DocumentQuery;
  }

  async #page(store: WriterServer["store"], list: PagedList): Promise<DocumentRecord[]> {
    const { sort, limit, skip } = list;
    return await store.find(this.#queryOf(list), { sort, limit, skip });
  }
}
