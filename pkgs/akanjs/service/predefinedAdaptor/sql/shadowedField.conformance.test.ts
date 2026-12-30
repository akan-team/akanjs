import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { FIELD_META, Int } from "akanjs/base";
import { documentMethodNames, Logger } from "akanjs/common";
import { ConstantRegistry, via } from "akanjs/constant";
import { by, type DatabaseCls, DatabaseRegistry, DocumentSchema, from, into } from "akanjs/document";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../../test/conformance";
import { SqlDocumentStore } from "./SqlDocumentStore";

const buildModel = DatabaseRegistry.buildModel.bind(DatabaseRegistry);
type InsightCls = Parameters<typeof buildModel>[5];

class ShadowInput extends via((f) => ({ title: f(String), refresh: f.hidden(String).optional() })) {}
class ShadowObject extends via(ShadowInput, () => ({})) {}
class ShadowLight extends via(ShadowObject, ["title"] as const, () => ({})) {}
class ShadowFull extends via(ShadowObject, ShadowLight, () => ({})) {}
class ShadowInsight extends via(ShadowFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const shadowConstant = ConstantRegistry.buildModel(
  "shadowConf",
  ShadowInput,
  ShadowObject,
  ShadowFull,
  ShadowLight,
  ShadowInsight,
  { ShadowInput, ShadowObject, ShadowFull, ShadowLight, ShadowInsight },
);
class ShadowFilter extends from(ShadowFull, () => ({ query: {}, sort: {} })) {}
class ShadowDoc extends by(ShadowFull) {}
class ShadowModel extends into(ShadowDoc as never, ShadowFilter, shadowConstant, () => ({})) {}
const shadowDatabase = buildModel(
  "shadowConf",
  ShadowInput as unknown as DatabaseCls<InstanceType<typeof ShadowInput>>,
  ShadowDoc as never,
  ShadowModel as never,
  ShadowObject,
  ShadowInsight as unknown as InsightCls,
  ShadowFilter,
);

const describeDriver = (kind: SqlDriverKind) => {
  describe(`a field that has the name of a document's method (${kind})`, () => {
    let driver: SqlDriver;
    let store: SqlDocumentStore;
    const warned: string[] = [];

    beforeAll(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      const warn = Logger.prototype.warn;
      Logger.prototype.warn = mock((text: string) => void warned.push(text));
      try {
        store = new SqlDocumentStore(
          driver.database,
          shadowConstant,
          shadowDatabase,
          new DocumentSchema(),
          driver.dialect,
        );
      } finally {
        Logger.prototype.warn = warn;
      }
      await store.ensure();
    });
    afterAll(async () => {
      await driver?.close();
    });

    test("is told when the server starts, and by the read that fails", async () => {
      expect(warned).toEqual([expect.stringContaining('Field "refresh" of shadowConf has the name of a method')]);
      const { id } = await store.create({ title: "made" });
      await expect(store.pickById(id as string)).rejects.toThrow(
        'Field "refresh" of shadowConf has the name of a method every document has',
      );
      expect(await store.count({})).toBe(1);
    });

    test("leaves an error of another cause as it is", () => {
      const refusing = Object.defineProperty({ title: "read" }, "label", {
        enumerable: true,
        get: () => {
          throw new RangeError("of the app's own");
        },
      });
      expect(() => store.hydrate(refusing)).toThrow(RangeError);
    });

    test("covers every method a document has", () => {
      const prototype = Object.getPrototypeOf(store.hydrate({ id: "", title: "read" }));
      const own = Object.getOwnPropertyNames(prototype).filter((name) => name !== "constructor");
      expect(own.toSorted()).toEqual(documentMethodNames.toSorted());
      expect(Object.keys(ShadowFull[FIELD_META])).toContain("refresh");
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("shadowed field")) describeDriver(kind);
