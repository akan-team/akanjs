import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { AkanError, Int } from "akanjs/base";
import { Logger } from "akanjs/common";
import { ConstantRegistry, via } from "akanjs/constant";
import {
  by,
  createDocumentUpdateHelper,
  type DatabaseCls,
  DatabaseRegistry,
  type DocumentSaveOptions,
  DocumentSchema,
  from,
  into,
} from "akanjs/document";
import { SignalFailure } from "../../../signal/SignalFailure";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../../test/conformance";
import { SqlDocumentStore } from "./SqlDocumentStore";

const u = createDocumentUpdateHelper();

class TakenInput extends via((f) => ({
  email: f(String),
  org: f(String).optional(),
  slug: f(String).optional(),
  hits: f(Int, { default: 0 }),
  aFieldNameLongEnoughToPushTheNameOfItsIndexPastSixtyThreeBytes: f(String).optional(),
})) {}
class TakenObject extends via(TakenInput, () => ({})) {}
class TakenLight extends via(TakenObject, ["email"] as const, () => ({})) {}
class TakenFull extends via(TakenObject, TakenLight, () => ({})) {}
class TakenInsight extends via(TakenFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const takenConstant = ConstantRegistry.buildModel(
  "takenConf",
  TakenInput,
  TakenObject,
  TakenFull,
  TakenLight,
  TakenInsight,
  { TakenInput, TakenObject, TakenFull, TakenLight, TakenInsight },
);
class TakenFilter extends from(TakenFull, () => ({ query: {}, sort: {} })) {}
class TakenDoc extends by(TakenFull) {}
class TakenModel extends into(TakenDoc, TakenFilter, takenConstant, () => ({})) {}
const takenDatabase = DatabaseRegistry.buildModel(
  "takenConf",
  TakenInput as unknown as DatabaseCls<InstanceType<typeof TakenInput>>,
  TakenDoc,
  TakenModel,
  TakenObject,
  TakenInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  TakenFilter,
);
const longField = "aFieldNameLongEnoughToPushTheNameOfItsIndexPastSixtyThreeBytes";
const taken = "someone@example.com";

const describeDriver = (kind: SqlDriverKind) => {
  describe(`a value a unique index refuses (${kind})`, () => {
    let driver: SqlDriver;
    let store: SqlDocumentStore;

    beforeAll(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      const schema = new DocumentSchema()
        .index({ email: 1 }, { unique: true })
        .index({ removedAt: 1, org: 1, slug: 1 }, { unique: true, name: "takenConf_address" })
        .index({ [longField]: 1 }, { unique: true });
      store = new SqlDocumentStore(driver.database, takenConstant, takenDatabase, schema, driver.dialect);
      await store.ensure();
    });
    afterAll(async () => {
      await driver?.close();
    });
    beforeEach(async () => {
      await driver.database.getConnection().execute(`DELETE FROM "takenConf"`);
    });

    const refusalOf = async (write: Promise<unknown>) => {
      const error: unknown = await write.then(
        () => null,
        (error: unknown) => error,
      );
      if (!AkanError.is(error, "duplicateKey"))
        throw new Error(`Expected a duplicateKey refusal, got ${String(error)}`);
      return error;
    };

    test("is told by its field on every write, and stores nothing", async () => {
      await store.create({ email: taken });
      const other = await store.create({ email: "other@example.com" });
      const id = other.id as string;
      const saving = other as unknown as {
        set: (patch: object) => { save: (option?: DocumentSaveOptions) => Promise<unknown> };
      };
      const writes: (() => Promise<unknown>)[] = [
        () => store.create({ email: taken }),
        () => store.createMany([{ email: "new@example.com" }, { email: taken }]),
        () => store.upsertById({ id, email: taken }),
        () => store.upsertById({ id, email: taken }, { where: { email: "other@example.com" } }),
        () => store.update(id, { email: taken }),
        () => saving.set({ email: taken }).save(),
        () => saving.set({ email: taken }).save({ refuseOverwrite: true }),
        () => store.updateOneByQuery({ id }, { email: taken }),
        () => store.updateOneByQuery({ email: "new@example.com" }, { email: taken }, { upsert: true }),
        () => store.updateManyByQuery({ id }, { email: taken }),
        () => store.bulkWrite([{ updateOne: { filter: { id }, update: { email: taken } } }]),
      ];
      for (const write of writes) {
        const error = await refusalOf(write());
        expect(error).toMatchObject({
          statusCode: 409,
          model: "takenConf",
          index: "takenConf_email_unique",
          fields: ["email"],
        });
        expect(Bun.inspect(error)).not.toContain(taken);
      }
      expect((await store.find({}, { sort: { email: 1 } })).map(({ email }) => email)).toEqual([
        "other@example.com",
        taken,
      ]);
    });

    test("answers the caller with a text and the field, and neither the value nor the index", async () => {
      await store.create({ email: taken });
      const error = await refusalOf(store.create({ email: taken }));
      const answer = SignalFailure.answer(error);
      expect(answer.status).toBe(409);
      const { timestamp, ...body } = (await answer.json()) as Record<string, unknown>;
      expect(timestamp).toBeString();
      expect(body).toEqual({
        error: "base.error.duplicate",
        code: "duplicateKey",
        statusCode: 409,
        data: { field: "email" },
      });
    });

    test("names every field of a compound index but removedAt, one whose name was cut, and the id", async () => {
      const { id } = await store.create({ email: "a", org: "o", slug: "s", [longField]: "x" });
      await store.updateOneByQuery({ id }, { removedAt: 5 });
      await store.create({ email: "b", org: "o", slug: "s", removedAt: null });
      const compound = await refusalOf(store.updateManyByQuery({ email: "b" }, { removedAt: 5 }));
      expect(compound).toMatchObject({ index: "takenConf_address", fields: ["org", "slug"] });
      expect(compound.toJSON()).toMatchObject({ data: { field: "org, slug" } });
      expect(await refusalOf(store.create({ email: "c", [longField]: "x" }))).toMatchObject({ fields: [longField] });
      expect(await refusalOf(store.create({ id, email: "d" }))).toMatchObject({ fields: ["id"] });
    });

    test("names the index where nothing declares it any more, and leaves another table's refusal alone", async () => {
      const connection = driver.database.getConnection();
      const createIndex = driver.dialect.createIndex({
        name: "takenConf_hits",
        table: "takenConf",
        unique: true,
        columns: [{ path: "hits", expr: driver.dialect.extract("hits"), isArray: false }],
      });
      await connection.execute(createIndex);
      await store.create({ email: "a", hits: 1 });
      const undeclared = await refusalOf(store.create({ email: "b", hits: 1 }));
      expect(undeclared).toMatchObject({ index: "takenConf_hits", fields: [] });
      expect(undeclared.toJSON()).toMatchObject({ data: { field: "takenConf_hits" } });
      await connection.execute(`DROP INDEX "takenConf_hits"`);

      await connection.execute(`CREATE TABLE "beside" ("key" TEXT PRIMARY KEY NOT NULL)`);
      const adds = `INSERT INTO "beside" ("key") VALUES ('one');`;
      if (kind === "postgres") {
        await connection.execute(
          `CREATE FUNCTION "beside_add"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ${adds} RETURN NULL; END $$`,
        );
        await connection.execute(
          `CREATE TRIGGER "beside_add" AFTER INSERT ON "takenConf" FOR EACH ROW EXECUTE FUNCTION "beside_add"()`,
        );
      } else await connection.execute(`CREATE TRIGGER "beside_add" AFTER INSERT ON "takenConf" BEGIN ${adds} END`);
      await store.create({ email: "first" });
      const beside: unknown = await store.create({ email: "second" }).catch((error: unknown) => error);
      await connection.execute(`DROP TRIGGER "beside_add"${kind === "postgres" ? ` ON "takenConf"` : ""}`);
      expect(beside).toBeInstanceOf(Error);
      expect(AkanError.is(beside)).toBe(false);
    });

    test("leaves a transaction as the same refusal, also where the work in it caught it", async () => {
      await store.create({ email: taken });
      const again = async () => await store.create({ email: taken });
      const other = async () => await store.create({ email: "other@example.com" });
      const failing = [again, async () => await Promise.all([again(), other()])];
      //? A transaction of SQLite goes on after a refusal and stores the rest.
      const caught = [
        async () => await refusalOf(again()),
        async () => await refusalOf(driver.database.transaction(again)),
        async () => {
          await refusalOf(again());
          await other();
        },
      ];
      for (const work of kind === "postgres" ? [...failing, ...caught] : failing) {
        const error = await refusalOf(driver.database.transaction<unknown>(work));
        expect(error).toMatchObject({ model: "takenConf", index: "takenConf_email_unique", fields: ["email"] });
        expect(Bun.inspect(error)).not.toContain(taken);
      }
      expect((await store.find({})).map(({ email }) => email)).toEqual([taken]);
    });

    test("one over removedAt refuses no duplicate and says so, and the one it names refuses it", async () => {
      const own = await ConformanceEnv.openSqlDriver(kind);
      const warnings: string[] = [];
      const removeSink = Logger.addSink((entry) => void warnings.push(entry.plainMessage), { minLevel: "warn" });
      const openedWith = async (schema: DocumentSchema) => {
        const opened = new SqlDocumentStore(own.database, takenConstant, takenDatabase, schema, own.dialect);
        await opened.ensure();
        return opened;
      };
      const address = { org: "o", slug: "s" };
      try {
        const loose = await openedWith(
          new DocumentSchema()
            .index({ removedAt: 1, org: 1, slug: 1 }, { unique: true })
            .index({ removedAt: 1, slug: 1 }, { unique: true, where: { org: "o" } })
            .index({ removedAt: 1, org: 1 }),
        );
        const told = warnings.filter((message) => message.includes("refuses no duplicate"));
        expect(told).toHaveLength(2);
        expect(told[0]).toContain('Unique index {"removedAt":1,"org":1,"slug":1} on takenConf');
        expect(told[0]).toContain('schema.index({"org":1,"slug":1}, { unique: true, where: {"removedAt":null} })');
        expect(told[1]).toContain('schema.index({"slug":1}, { unique: true, where: {"org":"o","removedAt":null} })');
        await loose.create({ email: "a", ...address });
        const { id } = await loose.create({ email: "b", ...address });

        const advised = new DocumentSchema().index({ org: 1, slug: 1 }, { unique: true, where: { removedAt: null } });
        await expect(openedWith(advised)).rejects.toThrow();
        await loose.updateOneByQuery({ id }, { removedAt: 5 });
        warnings.length = 0;
        const strict = await openedWith(advised);
        expect(warnings.filter((message) => message.includes("refuses no duplicate"))).toEqual([]);
        expect(await refusalOf(strict.create({ email: "c", ...address }))).toMatchObject({ fields: ["org", "slug"] });
      } finally {
        removeSink();
        await own.close();
      }
    });

    test("two writes at the same moment are one row and one refusal", async () => {
      const results = await Promise.allSettled([1, 2].map((hits) => store.create({ email: taken, hits })));
      expect(results.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
      const refused = results.find((result) => result.status === "rejected") as PromiseRejectedResult;
      expect(AkanError.is(refused.reason, "duplicateKey")).toBe(true);
      expect(await store.updateOneByQuery({ email: taken }, { hits: u.inc(1) })).toMatchObject({ modifiedCount: 1 });
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("unique key")) describeDriver(kind);
