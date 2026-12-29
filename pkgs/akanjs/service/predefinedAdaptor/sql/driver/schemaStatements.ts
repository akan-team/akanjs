import { Database, type Statement } from "bun:sqlite";

/** The statements of one connection, each prepared under the schema its file has now. */
export class SchemaStatements {
  static readonly #limit = 1024;
  static readonly #byConnection = new WeakMap<Database, SchemaStatements>();
  static #forgets: boolean | null = null;
  readonly #db: Database;
  readonly #kept = new Map<string, Statement>();
  #version = -1;
  #passing: Statement | null = null;
  #made = 0;

  constructor(db: Database) {
    this.#db = db;
  }

  //? After a change of the schema SQLite prepares a statement again by itself, and may then read an index whose condition
  //? the bound values meet. Up to 3.53 it forgets that the plan holds for those values alone, and finds no row for any
  //? other. Bun brings 3.54 everywhere but on macOS, where it takes the system's.
  /** Null where SQLite needs no help. */
  static on(db: Database): SchemaStatements | null {
    SchemaStatements.#forgets ??= SchemaStatements.#isForgetful();
    if (!SchemaStatements.#forgets) return null;
    return SchemaStatements.#byConnection.getOrInsertComputed(db, () => new SchemaStatements(db));
  }

  static #isForgetful(): boolean {
    using db = new Database(":memory:");
    db.run(`CREATE TABLE "row" ("value" INTEGER, "at" INTEGER)`);
    db.run(`INSERT INTO "row" VALUES (1, 1), (2, 2)`);
    using counted = db.prepare(`SELECT count(*) FROM "row" WHERE "value" = ? AND "at" > 0`);
    counted.values(1);
    db.run(`CREATE INDEX "ones" ON "row" ("at") WHERE "value" = 1`);
    counted.values(1);
    return counted.values(2)[0]?.[0] !== 1;
  }

  of(sql: string): Statement {
    const version = Number(this.#db.query("PRAGMA schema_version").values()[0]?.[0]);
    if (version !== this.#version) {
      //? A connection takes in a new schema only as it runs a statement, and one prepared before that is prepared again.
      this.#db.query(`SELECT 1 FROM "sqlite_master" LIMIT 1`).get();
      //? A change that is rolled back leaves its number to the next one.
      if (this.#db.inTransaction) {
        this.#passing?.finalize();
        this.#passing = this.#prepared(sql);
        return this.#passing;
      }
      this.#letGo();
      this.#version = version;
    }
    const kept = this.#kept.get(sql);
    if (kept) return kept;
    if (this.#kept.size >= SchemaStatements.#limit) this.#letGo();
    const statement = this.#prepared(sql);
    this.#kept.set(sql, statement);
    return statement;
  }

  //? A connection that is closed takes along what `query()` made, not what `prepare()` did, and SQLite holds the file
  //? until the last statement is gone. A text it has seen would bring back the statement of the schema before.
  #prepared(sql: string): Statement {
    this.#made += 1;
    return this.#db.query(`/* ${this.#made} */ ${sql}`);
  }

  #letGo() {
    for (const statement of this.#kept.values()) statement.finalize();
    this.#kept.clear();
  }
}
