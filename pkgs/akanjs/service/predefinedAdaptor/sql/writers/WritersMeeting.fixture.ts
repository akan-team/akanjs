import type { DocumentQuery } from "akanjs/document";
import type { DrawnCondition } from "../drawn/drawnCase.fixture";
import { DrawnQueries } from "../drawn/DrawnQueries.fixture";
import { type ReferenceRow, ReferenceValues } from "../drawn/ReferenceValues.fixture";
import type { SqlDocumentStore } from "../SqlDocumentStore";
import { LiveLists } from "./LiveLists.fixture";
import { PagedLists } from "./PagedLists.fixture";
import { WriterRun } from "./WriterRun.fixture";
import { writerFields, type WritersCase } from "./writersCase.fixture";
import { type Fault, WritersJudge } from "./WritersJudge.fixture";
import { WritersLedger } from "./WritersLedger.fixture";
import { WritersTable } from "./WritersTable.fixture";

/** Lets the writers of a case write at once, and says what they left that no order of their writes allows. */
export class WritersMeeting {
  readonly #table: WritersTable;
  readonly #case: WritersCase;
  readonly #board = WritersTable.newId();
  readonly #ids = new Map<string, string>();
  readonly #ledger = new WritersLedger();

  constructor(table: WritersTable, drawn: WritersCase) {
    this.#table = table;
    this.#case = drawn;
  }

  async fault(): Promise<Fault | null> {
    const servers = this.#table.servers(!!this.#case.indexed);
    const [{ store }] = servers;
    for (const [name, doc] of Object.entries(this.#case.rows))
      await store.create({ ...doc, id: this.#idOf(name), board: this.#board });
    const before = await this.#rows(store);
    const { live, pauses, hooks = [0], writers } = this.#case;
    const lists =
      live &&
      (await LiveLists.open(
        servers,
        live.map((where) => this.#queryOf(where)),
      ));
    let [saves, written] = [0, 0];
    this.#table.ears = {
      pause: async () => await WriterRun.turns(pauses[saves++ % pauses.length] ?? 0),
      hook: async () => {
        for (let read = hooks[written++ % hooks.length] ?? 0; read > 0; read--) await store.count(this.#queryOf([]));
      },
      wrote: (...said) => lists?.wrote(...said),
    };
    const pages = new PagedLists(servers, this.#board);
    try {
      const writing = Promise.all(
        writers.map(async ({ server, steps }, writer) => {
          const idOf = (row: string) => this.#idOf(row);
          const run = { ...servers[server], writer, ledger: this.#ledger, board: this.#board, idOf };
          await new WriterRun(run).run(steps);
        }),
      );
      await pages.readDuring(writing);
    } finally {
      this.#table.ears = null;
    }
    const after = await this.#rows(store);
    const judge = new WritersJudge({
      kind: this.#table.kind,
      drawn: this.#case,
      ledger: this.#ledger,
      before,
      after,
      idOf: (row) => this.#idOf(row),
    });
    const fault =
      judge.fault() ?? (await pages.fault()) ?? (await this.#readFault(judge)) ?? (await lists?.difference()) ?? null;
    return fault && { ...fault, refused: this.#ledger.refused.map(({ code, mark }) => `${mark} ${code}`) };
  }

  #idOf(row: string) {
    const id = this.#ids.get(row) ?? WritersTable.newId();
    this.#ids.set(row, id);
    return id;
  }

  #queryOf(where: DrawnCondition[]) {
    return DrawnQueries.objectOf([{ path: "board", op: "is", value: this.#board }, ...where], writerFields);
  }

  async #rows(store: SqlDocumentStore): Promise<ReferenceRow[]> {
    const boards = [this.#board, WriterRun.registersOf(this.#board)];
    const docs: object[] = await store.find({ board: { oneOf: boards } } as DocumentQuery, { withRemoved: true });
    return docs.map((doc) => {
      const { id, createdAt, updatedAt, removedAt, ...values } = JSON.parse(JSON.stringify(doc));
      const at = (date: string | null) => (date ? new Date(date).getTime() : null);
      return {
        id,
        createdAt: at(createdAt) ?? 0,
        updatedAt: at(updatedAt) ?? 0,
        removedAt: at(removedAt),
        doc: values,
      };
    });
  }

  /** Both servers find, by whichever way they look, the rows that are stored. */
  async #readFault(judge: WritersJudge): Promise<Fault | null> {
    for (const [server, { store }] of this.#table.servers(!!this.#case.indexed).entries())
      for (const where of WritersJudge.reads) {
        const query = () => this.#queryOf(where);
        const expected = judge
          .matching(where)
          .map(({ id }) => id)
          .sort();
        const found = [...(await store.findIds(query()))].sort();
        const count = await store.count(query());
        if (!ReferenceValues.isSame(found, expected) || count !== expected.length)
          return { what: "a read finds other rows than are stored", server, where, expected, found, count };
      }
    return null;
  }
}
