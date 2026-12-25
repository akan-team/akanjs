import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { AkanError, Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import { by, type DatabaseCls, DatabaseRegistry, DocumentSchema, from, into } from "akanjs/document";
import { SignalFailure } from "../../../signal/SignalFailure";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../../test/conformance";
import { SqlDocumentStore } from "./SqlDocumentStore";

class LongInput extends via((f) => ({
  title: f(String),
  slug: f(String).optional(),
  body: f(String).optional(),
  tags: f([String]),
  marks: f([String]),
  note: f(String).optional(),
  short: f(String, { maxlength: 100 }).optional(),
})) {}
class LongObject extends via(LongInput, () => ({})) {}
class LongLight extends via(LongObject, ["title"] as const, () => ({})) {}
class LongFull extends via(LongObject, LongLight, () => ({})) {}
class LongInsight extends via(LongFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const longConstant = ConstantRegistry.buildModel("longConf", LongInput, LongObject, LongFull, LongLight, LongInsight, {
  LongInput,
  LongObject,
  LongFull,
  LongLight,
  LongInsight,
});
class LongFilter extends from(LongFull, () => ({ query: {}, sort: {} })) {}
class LongDoc extends by(LongFull) {}
class LongModel extends into(LongDoc, LongFilter, longConstant, () => ({})) {}
const longDatabase = DatabaseRegistry.buildModel(
  "longConf",
  LongInput as unknown as DatabaseCls<InstanceType<typeof LongInput>>,
  LongDoc,
  LongModel,
  LongObject,
  LongInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  LongFilter,
);

//* No two letters repeat in a row, so Postgres finds nothing to compress.
const korean = (length: number) => {
  let seed = 7;
  return Array.from({ length }, () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return String.fromCharCode(0xac00 + (seed % 11172));
  }).join("");
};
const [long, longer] = [korean(1000), korean(9000)];

const refusalOf = async (write: Promise<unknown>) => {
  const error: unknown = await write.then(
    () => null,
    (error: unknown) => error,
  );
  if (!AkanError.is(error, "valueTooLong")) throw new Error(`Expected a valueTooLong refusal, got ${String(error)}`);
  return error;
};

const describeDriver = (kind: SqlDriverKind) => {
  describe(`a text longer than an index of Postgres takes (${kind})`, () => {
    let driver: SqlDriver;
    let store: SqlDocumentStore;
    const storeOf = (schema: DocumentSchema) =>
      new SqlDocumentStore(driver.database, longConstant, longDatabase, schema, driver.dialect);
    const schemaOf = () =>
      new DocumentSchema()
        .index({ removedAt: 1, title: 1, id: 1 })
        .index({ slug: 1 }, { unique: true })
        .index({ removedAt: 1, short: 1 })
        .index({ tags: 1 })
        .index({ marks: 1, note: 1 });

    beforeAll(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      store = storeOf(schemaOf());
      await store.ensure();
    });
    afterAll(async () => {
      await driver?.close();
    });
    beforeEach(async () => {
      await driver.database.getConnection().execute(`DELETE FROM "longConf"`);
    });

    const writesOf = (id: string, text: string): (() => Promise<unknown>)[] => [
      () => store.create({ title: text }),
      () => store.createMany([{ title: "new" }, { title: text }]),
      () => store.upsertById({ id, title: text }),
      () => store.update(id, { title: text }),
      () => store.updateOneByQuery({ id }, { title: text }),
      () => store.updateManyByQuery({ id }, { title: text }),
      () => store.importRows([{ id, createdAt: 1, updatedAt: 1, removedAt: null, _doc: { title: text } }]),
      () => driver.database.transaction(async () => await store.create({ title: text })),
      () => driver.database.transaction(async () => await store.create({ title: text }).catch(() => null)),
    ];

    test("fits up to 870 letters, and in a list or a field without an index at any length", async () => {
      const kept = await store.create({ title: korean(870), slug: korean(890), body: longer, tags: [longer] });
      expect(await store.find({ id: kept.id as string })).toMatchObject([{ body: longer, tags: [longer] }]);
    });

    test(`is ${kind === "postgres" ? "refused by its field, and nothing is stored" : "stored"} on every write`, async () => {
      const { id } = await store.create({ title: "first" });
      for (const text of [long, longer])
        for (const write of writesOf(id as string, text)) {
          if (kind === "sqlite") {
            await write();
            continue;
          }
          const error = await refusalOf(write());
          expect(error).toMatchObject({ statusCode: 400, model: "longConf" });
          expect((error as unknown as { fields: string[] }).fields).toContain("title");
          expect(error.message).not.toContain(text.slice(0, 20));
          expect((await store.find({})).map(({ title }) => title)).toEqual(["first"]);
        }
    });

    if (kind === "sqlite") return;

    test("is told by its field where the table of a list's elements refuses it", async () => {
      await store.create({ title: "a", marks: [longer], note: korean(520) });
      const refused = await refusalOf(store.create({ title: "a", marks: ["one"], note: long }));
      expect((refused as unknown as { fields: string[] }).fields).toContain("note");
    });

    test("answers the caller with a text and the field", async () => {
      const answer = SignalFailure.answer(await refusalOf(store.create({ title: "a", slug: long })));
      expect(answer.status).toBe(400);
      expect(await answer.json()).toMatchObject({
        error: "base.error.tooLong",
        code: "valueTooLong",
        statusCode: 400,
        data: { field: "slug" },
      });
    });

    test("names the index and the field where a stored one keeps a new index from being built", async () => {
      const { id } = await store.create({ title: "a", body: long });
      const indexed = () => storeOf(schemaOf().index({ body: 1 }));
      const refused: unknown = await indexed()
        .ensure()
        .catch((error: unknown) => error);
      expect(refused).toMatchObject({ code: "invalidSchema" });
      expect(String(refused)).toContain("a stored value of body is longer");
      await store.update(id as string, { body: "short" });
      await indexed().ensure();
      await refusalOf(store.create({ title: "b", body: long }));
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("long text")) describeDriver(kind);
