import { createDocumentId } from "akanjs/document";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../../../test/conformance";
import { DrawnModel } from "../drawn/DrawnModel.fixture";
import type { SqlDocumentStore } from "../SqlDocumentStore";
import type { DocumentRecord } from "../types";
import { writerFields, writerIndexes } from "./writersCase.fixture";

export interface WriterServer {
  database: SqlDriver["database"];
  store: SqlDocumentStore;
}

/** Listens to the documents one server wrote, before and after. */
export interface TableEars {
  /** Holds a save between its read and its write. */
  pause: () => Promise<void>;
  /** Holds what was written before it is heard of. */
  hook: () => Promise<void>;
  wrote: (server: number, next: DocumentRecord, previous?: DocumentRecord) => void;
}

/** One database with two servers on it, and two tables: one whose fields have indexes and one that has the unique one. */
export class WritersTable {
  //? A page is read along its sort only where the index of its filter leads to many times the rows it shows.
  static readonly #crowd = 600;
  readonly kind: SqlDriverKind;
  readonly #drivers: SqlDriver[];
  readonly #servers: { bare: WriterServer[]; indexed: WriterServer[] } = { bare: [], indexed: [] };
  ears: TableEars | null = null;

  private constructor(kind: SqlDriverKind, drivers: SqlDriver[]) {
    this.kind = kind;
    this.#drivers = drivers;
  }

  static async open(kind: SqlDriverKind) {
    const driver = await ConformanceEnv.openSqlDriver(kind);
    const servers =
      kind === "sqlite"
        ? [driver, await driver.sibling()]
        : [await WritersTable.#hasty(driver), await WritersTable.#hasty(driver)];
    const table = new WritersTable(kind, kind === "sqlite" ? servers : [driver, ...servers]);
    for (const name of ["bare", "indexed"] as const) {
      const model = new DrawnModel({
        fields: writerFields,
        indexes: writerIndexes[name],
        sorts: name === "indexed" ? [[["count", -1]], [["createdAt", -1]]] : [],
        insight: [],
        steps: [],
      });
      for (const [server, on] of servers.entries()) {
        const { store } = await model.open(on);
        table.#listen(server, store);
        table.#servers[name].push({ database: on.database, store });
      }
    }
    const [{ store }] = table.#servers.indexed;
    for (let row = 0; row < WritersTable.#crowd; row++)
      await store.create({ id: WritersTable.newId(), board: "crowd", word: ["one", "two"][row % 2], count: row % 9 });
    return table;
  }

  /** Postgres looks for a deadlock after a second, and drawn transactions meet in one often. */
  static async #hasty(driver: SqlDriver) {
    const [row] = await driver.database
      .getConnection()
      .prepare(`SELECT current_schema() AS "schema"`)
      .all<{ schema: string }>();
    const url = new URL(ConformanceEnv.url("postgres") ?? "");
    url.searchParams.set("search_path", row?.schema ?? "");
    url.searchParams.set("deadlock_timeout", "20ms");
    return await driver.through(url.toString());
  }

  #listen(server: number, { schema }: SqlDocumentStore) {
    schema.pre("save", async () => await this.ears?.pause());
    schema.pre("remove", async () => await this.ears?.pause());
    const hook = async () => await this.ears?.hook();
    const wrote = (next: DocumentRecord, previous?: DocumentRecord) => this.ears?.wrote(server, next, previous);
    for (const type of ["create", "update", "remove"] as const)
      schema.post<DocumentRecord>(type, async function (_next, _type, previous) {
        await hook();
        wrote(this, previous);
      });
  }

  servers(isIndexed: boolean) {
    return this.#servers[isIndexed ? "indexed" : "bare"];
  }

  static newId() {
    return createDocumentId(Date.now());
  }

  async close() {
    for (const { store } of [...this.#servers.bare, ...this.#servers.indexed]) await store.close();
    for (const driver of this.#drivers.toReversed()) await driver.close();
  }
}
