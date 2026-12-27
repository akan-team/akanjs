import { describe, expect, test } from "bun:test";
import { ConstantRegistry, via } from "akanjs/constant";
import { by, type DatabaseCls, DatabaseRegistry, DocumentSchema, from, into } from "akanjs/document";
import { ConformanceEnv, type SqlDriverKind } from "../../../test/conformance";
import { SqlDocumentStore } from "./SqlDocumentStore";

class KeyInput extends via((f) => ({ owner: f(String), label: f(String), token: f.secret(String) })) {}
class KeyObject extends via(KeyInput, () => ({})) {}
class KeyLight extends via(KeyObject, ["label"] as const, () => ({})) {}
class KeyFull extends via(KeyObject, KeyLight, () => ({})) {}
class KeyInsight extends via(KeyFull, () => ({})) {}
const constant = ConstantRegistry.buildModel("latestKey", KeyInput, KeyObject, KeyFull, KeyLight, KeyInsight, {
  KeyInput,
  KeyObject,
  KeyFull,
  KeyLight,
  KeyInsight,
});
class KeyFilter extends from(KeyFull, () => ({ query: {}, sort: {} })) {}
class KeyDoc extends by(KeyFull) {}
class KeyModel extends into(KeyDoc, KeyFilter, constant, () => ({})) {}
const database = DatabaseRegistry.buildModel(
  "latestKey",
  KeyInput as unknown as DatabaseCls<InstanceType<typeof KeyInput>>,
  KeyDoc,
  KeyModel,
  KeyObject,
  KeyInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  KeyFilter,
);

const describeDriver = (kind: SqlDriverKind) => {
  describe(`the latest document of each value (${kind})`, () => {
    test.each([false, true])(
      "leaves a secret field out as every other read does, with an index: %p",
      async (indexed) => {
        const driver = await ConformanceEnv.openSqlDriver(kind);
        try {
          const schema = new DocumentSchema();
          if (indexed) schema.index({ removedAt: 1, owner: 1, createdAt: -1 });
          const store = new SqlDocumentStore(driver.database, constant, database, schema, driver.dialect);
          await store.ensure();
          await store.create({ owner: "ann", label: "first", token: "aaa" });
          await store.create({ owner: "ben", label: "second", token: "bbb" });
          const latest = await store.latestPer({}, { by: "owner" });
          const held = latest.map(({ owner, label, token }) => ({ owner, label, token }));
          expect(held.toSorted((one, other) => String(one.owner).localeCompare(String(other.owner)))).toEqual([
            { owner: "ann", label: "first", token: undefined },
            { owner: "ben", label: "second", token: undefined },
          ]);
          expect(await store.latestPer({ owner: "ann" }, { by: "owner" })).toMatchObject([{ label: "first" }]);
          const [ann] = await store.find({ owner: "ann" });
          expect(ann).not.toHaveProperty("token", "aaa");
          const [asked] = await store.find({ owner: "ann" }, { select: { token: true } });
          expect(asked).toHaveProperty("token", "aaa");
        } finally {
          await driver.close();
        }
      },
    );
  });
};

for (const kind of ConformanceEnv.sqlDrivers("latestPer and a secret")) describeDriver(kind);
