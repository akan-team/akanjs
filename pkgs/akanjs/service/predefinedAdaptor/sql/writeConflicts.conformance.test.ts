import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, type Mock, spyOn, test } from "bun:test";
import { Int } from "akanjs/base";
import { Logger } from "akanjs/common";
import { ConstantRegistry, via } from "akanjs/constant";
import {
  by,
  createDocumentId,
  type DatabaseCls,
  DatabaseRegistry,
  documentQueryHelper as q,
  DocumentSchema,
  documentUpdateHelper as u,
  from,
  into,
} from "akanjs/document";
import { ConformanceEnv, type SqlDriver } from "../../../test/conformance";
import { DatabaseUnavailableError } from "../../databaseUnavailableError";
import { SqlDocumentStore } from "./SqlDocumentStore";

class CrossedInput extends via((f) => ({ title: f(String), stock: f(Int, { default: 0 }) })) {}
class CrossedObject extends via(CrossedInput, () => ({})) {}
class CrossedLight extends via(CrossedObject, ["title"] as const, () => ({})) {}
class CrossedFull extends via(CrossedObject, CrossedLight, () => ({})) {}
class CrossedInsight extends via(CrossedFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const modelOf = (name: string) => {
  const constant = ConstantRegistry.buildModel(
    name,
    CrossedInput,
    CrossedObject,
    CrossedFull,
    CrossedLight,
    CrossedInsight,
    { CrossedInput, CrossedObject, CrossedFull, CrossedLight, CrossedInsight },
  );
  class CrossedFilter extends from(CrossedFull, () => ({ query: {}, sort: {} })) {}
  class CrossedDoc extends by(CrossedFull) {}
  class CrossedModel extends into(CrossedDoc, CrossedFilter, constant, () => ({})) {}
  const database = DatabaseRegistry.buildModel(
    name,
    CrossedInput as unknown as DatabaseCls<InstanceType<typeof CrossedInput>>,
    CrossedDoc,
    CrossedModel,
    CrossedObject,
    CrossedInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
    CrossedFilter,
  );
  return { constant, database };
};
const crossedModel = modelOf("crossedConf");
const lockedModel = modelOf("locked");

interface Server {
  database: SqlDriver["database"];
  store: SqlDocumentStore;
  driver: SqlDriver;
}

const failureOf = async (work: Promise<unknown>) =>
  await work.then(
    () => null,
    (error: unknown) => error,
  );

describe.if(ConformanceEnv.has("write conflicts", "postgres"))("two writes that cross on Postgres", () => {
  const table = `"crossedConf"`;
  let direct: SqlDriver;
  /** The one Postgres ends: it looks for a deadlock once, this long after a wait began, and by then there is one. */
  let hasty: Server;
  /** Looks for none before the test is over. */
  let patient: Server;
  /** Reads one snapshot in each transaction and statement, and fails where a row changed since. */
  let strict: Server;
  const ids = { a: "", b: "" };
  const ran: string[] = [];
  let warned: Mock<Logger["warn"]>;
  const again = () => warned.mock.calls.map(([text]) => String(text)).filter((text) => text.includes("sent again"));

  const serverWith = async (settings: { [name: string]: string }): Promise<Server> => {
    const [row] = await direct.database
      .getConnection()
      .prepare(`SELECT current_schema() AS "schema"`)
      .all<{ schema: string }>();
    const url = new URL(ConformanceEnv.url("postgres") ?? "");
    for (const [name, value] of Object.entries({ search_path: row?.schema ?? "", ...settings }))
      url.searchParams.set(name, value);
    const driver = await direct.through(url.toString());
    const schema = new DocumentSchema().index({ title: 1 }, { unique: true });
    schema.pre("create", () => void ran.push("pre"));
    schema.post("create", () => void ran.push("post"));
    const store = new SqlDocumentStore(
      driver.database,
      crossedModel.constant,
      crossedModel.database,
      schema,
      driver.dialect,
    );
    await store.ensure();
    return { driver, database: driver.database, store };
  };
  const add = async ({ database }: Server, id: string, stock: number) =>
    await database
      .getConnection()
      .prepare(
        `UPDATE ${table} SET "_doc" = jsonb_set("_doc", '{stock}', to_jsonb((_doc->>'stock')::int + ?)) WHERE "id" = ?`,
      )
      .run(stock, id);
  const stocks = async () => {
    const docs = await direct.database
      .getConnection()
      .prepare(`SELECT "_doc"->>'title' AS "title", ("_doc"->>'stock')::int AS "stock" FROM ${table} ORDER BY 1`)
      .all<{ title: string; stock: number }>();
    return Object.fromEntries(docs.map(({ title, stock }) => [title, stock]));
  };
  /** Settles once a statement on the table waits for a lock. */
  const waiting = async () => {
    for (;;) {
      const [row] = await direct.database
        .getConnection()
        .prepare(
          `SELECT count(*)::int AS "count" FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE ?`,
        )
        .all<{ count: number }>(`%crossedConf%`);
      if (row?.count) return;
      await Bun.sleep(5);
    }
  };
  /**
   * A transaction holds row b, `write` takes row a and waits for b, and the transaction asks for a: a deadlock, for
   * which Postgres ends `write`.
   */
  const crossed = async <T>(write: () => Promise<T>) => {
    let written: Promise<T> | null = null;
    await patient.database.transaction(async () => {
      await add(patient, ids.b, 10);
      written = write();
      void written.catch(() => undefined);
      await waiting();
      await add(patient, ids.a, 10);
    });
    return await failureOf(written ?? Promise.reject(new Error("not begun")));
  };

  beforeAll(async () => {
    direct = await ConformanceEnv.openSqlDriver("postgres");
    hasty = await serverWith({ deadlock_timeout: "500ms" });
    patient = await serverWith({ deadlock_timeout: "60s" });
    strict = await serverWith({ default_transaction_isolation: "repeatable read" });
  });

  beforeEach(async () => {
    [ids.a, ids.b] = [createDocumentId(1_000), createDocumentId(2_000)];
    await hasty.store.create({ id: ids.a, title: "a", stock: 1 });
    await hasty.store.create({ id: ids.b, title: "b", stock: 1 });
    ran.length = 0;
    warned = spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
  });

  afterEach(async () => {
    warned.mockRestore();
    await direct.database.getConnection().execute(`DELETE FROM ${table}`);
  });

  afterAll(async () => {
    for (const { store, driver } of [hasty, patient, strict]) {
      await store.close();
      await driver.close();
    }
    await direct.close();
  });

  test("an update of many rows in no transaction goes through once the other is done, and the log says why it took long", async () => {
    expect(await crossed(async () => await hasty.store.updateManyByQuery({}, { stock: u.mul(2) }))).toBeNull();
    expect(await stocks()).toEqual({ a: 22, b: 22 });
    expect(again()).toHaveLength(1);
    expect(again()[0]).toStartWith("update of crossedConf crossed another write and is sent again: ");
    expect(again()[0]).toContain("deadlock detected");
  });

  const addedTo = (rows: string[], options: { upsert?: boolean } = {}) =>
    rows.map((id) => ({ updateOne: { filter: { id, stock: q.gte(0) }, update: { stock: u.inc(1) }, ...options } }));
  const waitInLine: [name: string, write: () => Promise<unknown>][] = [
    ["an update of many rows", async () => await hasty.store.updateManyByQuery({}, { stock: u.inc(1) })],
    [
      "an update in batches",
      async () => await hasty.store.updateManyByQuery({}, { stock: u.inc(1) }, { batches: true }),
    ],
    ["a removal of many rows", async () => await hasty.store.removeManyByQuery({})],
    ["a bulkWrite that names row b first", async () => await hasty.store.bulkWrite(addedTo([ids.b, ids.a]))],
    [
      "such a bulkWrite in a transaction of the app",
      async () => await hasty.database.transaction(async () => await hasty.store.bulkWrite(addedTo([ids.b, ids.a]))),
    ],
    [
      "such a bulkWrite that may insert",
      async () => await hasty.store.bulkWrite(addedTo([ids.b, ids.a], { upsert: true })),
    ],
    [
      "a bulkWrite that passes over row a at first and names it again after row b",
      async () =>
        await hasty.store.bulkWrite([
          { updateOne: { filter: { id: ids.a, title: "other" }, update: { stock: 0 } } },
          ...addedTo([ids.b, ids.a]),
        ]),
    ],
  ];
  test.each(waitInLine)(
    "%s takes them in the order of their ids, whatever order they are stored in",
    async (_, write) => {
      //? Written anew, row a lies behind row b, which a plain UPDATE would take first.
      await add(patient, ids.a, 0);
      let written: Promise<unknown> = Promise.resolve();
      await patient.database.transaction(async () => {
        await add(patient, ids.a, 10);
        written = write();
        void written.catch(() => undefined);
        await waiting();
        await add(patient, ids.b, 10);
      });
      expect(await written).toMatchObject({ modifiedCount: 2 });
      expect(again()).toEqual([]);
    },
  );

  test("an update of many rows lets a row be stored that a foreign key ties to one of them", async () => {
    const connection = direct.database.getConnection();
    await connection.execute(`CREATE TABLE "crossedLine" ("crossed" text REFERENCES ${table} ("id"))`);
    const line = async ({ database }: Server) =>
      await database.getConnection().prepare(`INSERT INTO "crossedLine" VALUES (?)`).run(ids.a);
    try {
      let counted: Promise<unknown> = Promise.resolve();
      await patient.database.transaction(async () => {
        await line(patient);
        counted = hasty.database.transaction(async () => {
          await line(hasty);
          await hasty.store.updateManyByQuery({}, { stock: u.inc(1) });
        });
        void counted.catch(() => undefined);
        await Promise.race([counted, waiting()]);
        await patient.store.updateManyByQuery({}, { stock: u.inc(1) });
      });
      expect(await failureOf(counted)).toBeNull();
      expect(await stocks()).toEqual({ a: 3, b: 3 });
    } finally {
      await connection.execute(`DROP TABLE "crossedLine"`);
    }
  });

  test("an update of many rows reaches a model named like the rows it locks", async () => {
    const { constant, database } = lockedModel;
    const store = new SqlDocumentStore(direct.database, constant, database, new DocumentSchema(), direct.dialect);
    await store.ensure();
    await store.create({ title: "a", stock: 1 });
    expect(await store.updateManyByQuery({ title: "a" }, { stock: u.inc(1) })).toMatchObject({ modifiedCount: 1 });
    await store.close();
  });

  test("a bulkWrite goes through whole", async () => {
    const operations = [ids.a, ids.b].map((id) => ({ updateOne: { filter: { id }, update: { stock: u.mul(2) } } }));
    expect(await crossed(async () => await hasty.store.bulkWrite(operations))).toBeNull();
    expect(await stocks()).toEqual({ a: 22, b: 22 });
    expect(again()).toHaveLength(1);
  });

  test("a bulkWrite runs its operations in the order given, whatever order it takes its rows in", async () => {
    const written = await hasty.store.bulkWrite([
      { updateOne: { filter: { id: ids.b }, update: { stock: 5 } } },
      { updateOne: { filter: { id: ids.a, title: "other" }, update: { stock: 9 } } },
      { updateOne: { filter: { title: "a" }, update: { stock: u.inc(1) } } },
      { updateOne: { filter: { id: ids.b, stock: 5 }, update: { stock: u.mul(3) } } },
      { updateOne: { filter: { id: ids.b }, update: { stock: u.inc(1) } } },
    ]);
    expect(written).toEqual({ acknowledged: true, matchedCount: 4, modifiedCount: 4, upsertedId: null });
    expect(await stocks()).toEqual({ a: 2, b: 16 });
  });

  test("a bulkWrite given in the order of the ids does not wait for a row it passes over", async () => {
    const impatient = await serverWith({ lock_timeout: "200ms" });
    try {
      await patient.database.transaction(async () => {
        await add(patient, ids.a, 10);
        const [soldOut, left] = addedTo([ids.a, ids.b]);
        const written = impatient.store.bulkWrite([
          { updateOne: { ...soldOut.updateOne, filter: { id: ids.a, stock: 0 } } },
          left,
        ]);
        expect(await written).toMatchObject({ matchedCount: 1, modifiedCount: 1 });
      });
    } finally {
      await impatient.store.close();
      await impatient.driver.close();
    }
  });

  test("a bulkWrite that may insert is not run again, since hooks of the app run in it", async () => {
    const operations = [ids.a, ids.b].map((id) => ({
      updateOne: { filter: { id }, update: { stock: u.mul(2) }, upsert: true },
    }));
    const outcome = await crossed(async () => await hasty.store.bulkWrite(operations));
    expect(DatabaseUnavailableError.is(outcome, "databaseConflict")).toBe(true);
    expect(await stocks()).toEqual({ a: 11, b: 11 });
    expect(again()).toEqual([]);
  });

  test("many rows made at once are stored once, and their hooks run once", async () => {
    let made: Promise<unknown> = Promise.resolve();
    const rollback = new Error("rolled back");
    const other = patient.database.transaction(async () => {
      const insert = async (title: string) =>
        await patient.database
          .getConnection()
          .prepare(
            `INSERT INTO ${table} ("id", "createdAt", "updatedAt", "_doc") VALUES (?, 1, 1, jsonb_build_object('title', ?::text, 'stock', 0))`,
          )
          .run(createDocumentId(3_000), title);
      await insert("d");
      made = hasty.store.createMany([{ title: "c" }, { title: "d" }]);
      void made.catch(() => undefined);
      await waiting();
      await insert("c");
      throw rollback;
    });
    expect(await failureOf(other)).toBe(rollback);
    expect(await failureOf(made)).toBeNull();
    expect(Object.keys(await stocks())).toEqual(["a", "b", "c", "d"]);
    expect(ran).toEqual(["pre", "pre", "post", "post"]);
    //? Sent again, "c" may be stored before the other's waiting insert of it wakes: then the two cross once more.
    expect(again().length).toBeGreaterThan(0);
  });

  test("a transaction is told by a typed error, nothing of it is stored, and it can be run again", async () => {
    let runs = 0;
    const move = async () =>
      await hasty.database.transaction(async () => {
        runs++;
        await hasty.store.updateOneByQuery({ id: ids.a }, { stock: u.inc(100) });
        await hasty.store.updateOneByQuery({ id: ids.b }, { stock: u.inc(-100) });
      });
    const outcome = await crossed(move);
    expect(DatabaseUnavailableError.is(outcome, "databaseConflict")).toBe(true);
    expect(outcome).toMatchObject({ statusCode: 503, data: { seconds: 1 }, cause: { code: "40P01" } });
    expect(String(outcome)).toContain("deadlock detected");
    expect(runs).toBe(1);
    expect(await stocks()).toEqual({ a: 11, b: 11 });
    await move();
    expect(await stocks()).toEqual({ a: 111, b: -89 });
  });

  test("a transaction that caught the refusal of a statement ends with the same error", async () => {
    const outcome = await crossed(async () => {
      await hasty.database.transaction(async () => {
        await hasty.store.updateOneByQuery({ id: ids.a }, { stock: u.inc(100) });
        await hasty.store.updateOneByQuery({ id: ids.b }, { stock: u.inc(-100) }).catch(() => null);
      });
    });
    expect(DatabaseUnavailableError.is(outcome, "databaseConflict")).toBe(true);
    expect(await stocks()).toEqual({ a: 11, b: 11 });
  });

  test("a change of one document is not run twice", async () => {
    let changes = 0;
    const outcome = await crossed(async () => {
      await hasty.database.transaction(async () => {
        await add(hasty, ids.a, 0);
        await hasty.store.change(ids.b, (doc) => {
          changes++;
          return doc;
        });
      });
    });
    expect(DatabaseUnavailableError.is(outcome, "databaseConflict")).toBe(true);
    expect(changes).toBe(0);
  });

  /** A transaction writes row a, `write` finds it as it was, waits for it, and may not write over what is there then. */
  const outrun = async (write: () => Promise<unknown>) => {
    let written: Promise<unknown> = Promise.resolve();
    await patient.database.transaction(async () => {
      await add(patient, ids.a, 10);
      written = write();
      void written.catch(() => undefined);
      await waiting();
    });
    return await failureOf(written);
  };

  test("a statement that a stricter isolation level refuses goes through as well", async () => {
    expect(await outrun(async () => await strict.store.updateManyByQuery({}, { stock: u.mul(2) }))).toBeNull();
    expect(await stocks()).toEqual({ a: 22, b: 2 });
    expect(again()).toHaveLength(1);
    expect(again()[0]).toContain("could not serialize access");
  });

  test("a transaction that a stricter isolation level refuses is told by the same error", async () => {
    const outcome = await outrun(
      async () =>
        await strict.database.transaction(async () => await strict.store.updateManyByQuery({}, { stock: u.mul(2) })),
    );
    expect(DatabaseUnavailableError.is(outcome, "databaseConflict")).toBe(true);
    expect(outcome).toMatchObject({ statusCode: 503, cause: { code: "40001" } });
    expect(await stocks()).toEqual({ a: 11, b: 1 });
  });

  test("gives up after five tries", async () => {
    const connection = direct.database.getConnection();
    //? A sequence keeps its count where Postgres undoes the rest.
    await connection.execute(`CREATE SEQUENCE "crossedTries"`);
    await connection.execute(
      `CREATE FUNCTION "crossedRefusal"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM nextval('"crossedTries"'); RAISE EXCEPTION 'crossed again' USING ERRCODE = '40P01'; END $$`,
    );
    await connection.execute(
      `CREATE TRIGGER "crossedRefusal" BEFORE UPDATE ON ${table} FOR EACH ROW EXECUTE FUNCTION "crossedRefusal"()`,
    );
    try {
      const outcome = await failureOf(hasty.store.updateOneByQuery({ id: ids.a }, { stock: u.inc(1) }));
      expect(DatabaseUnavailableError.is(outcome, "databaseConflict")).toBe(true);
      const [tries] = await connection
        .prepare(`SELECT last_value::int AS "count" FROM "crossedTries"`)
        .all<{ count: number }>();
      expect(tries?.count).toBe(5);
    } finally {
      await connection.execute(`DROP TRIGGER "crossedRefusal" ON ${table}`);
    }
  });
});
