import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import { by, createDocumentId, DatabaseRegistry, DocumentSchema, from, into } from "akanjs/document";
import { Scheduler, type SqlDocumentStore, SqliteDatabase } from "akanjs/service";

import * as cnst from "../lib/cnst";
import { FileHolders } from "./fileHolders";

class HeldSection extends via((f) => ({ photo: f(cnst.File).optional(), more: f([cnst.File]) })) {}
ConstantRegistry.buildScalar("heldSection", HeldSection, { HeldSection });

class HeldPageInput extends via((f) => ({
  cover: f(cnst.File).optional(),
  photos: f([cnst.File]),
  head: f(HeldSection).optional(),
  sections: f([HeldSection]),
  body: f(String, { default: "" }),
})) {}
class HeldPageObject extends via(HeldPageInput, () => ({})) {}
class LightHeldPage extends via(HeldPageObject, ["cover"] as const, () => ({})) {}
class HeldPage extends via(HeldPageObject, LightHeldPage, () => ({})) {}
class HeldPageInsight extends via(HeldPage, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const classes = { HeldPageInput, HeldPageObject, HeldPage, LightHeldPage, HeldPageInsight };
const constant = ConstantRegistry.buildModel(
  "heldPage",
  HeldPageInput,
  HeldPageObject,
  HeldPage,
  LightHeldPage,
  HeldPageInsight,
  classes,
);
class HeldPageFilter extends from(HeldPage, () => ({ query: {}, sort: {} })) {}
class HeldPageDoc extends by(HeldPage) {}
class HeldPageInputDoc extends by(HeldPageInput) {}
class HeldPageInsightDoc extends by(HeldPageInsight) {}
class HeldPageModel extends into(HeldPageDoc, HeldPageFilter, constant, () => ({})) {}
const database = DatabaseRegistry.buildModel(
  "heldPage",
  HeldPageInputDoc,
  HeldPageDoc,
  HeldPageModel,
  HeldPageObject,
  HeldPageInsightDoc,
  HeldPageFilter,
);

describe("FileHolders", () => {
  const scheduler = new Scheduler();
  const sqlite = new SqliteDatabase();
  let holders: FileHolders;
  let store: SqlDocumentStore;
  const pageWith = async (data: Record<string, unknown>) => {
    const file = createDocumentId();
    const page = (await store.create(JSON.parse(JSON.stringify(data).replaceAll("FILE", file)))) as { id: string };
    return { file, page };
  };

  beforeAll(async () => {
    const config = { filePath: ":memory:", journalMode: "MEMORY", synchronous: "OFF", foreignKeys: true };
    Object.assign(sqlite, { scheduler, config: { ...config, search: { enabled: false } } });
    await sqlite.onInit();
    store = sqlite.getStore(constant, database, new DocumentSchema());
    await store.ensure();
    holders = new FileHolders(sqlite);
  });
  afterAll(async () => {
    await sqlite.onDestroy();
    await scheduler.onDestroy();
  });

  test("finds a file in a field, a list, an embedded value and a list of those, and names the field", async () => {
    const named = [
      ["heldPage.cover", await pageWith({ cover: "FILE" })],
      ["heldPage.photos", await pageWith({ photos: [createDocumentId(), "FILE"] })],
      ["heldPage.head.photo", await pageWith({ head: { photo: "FILE", more: [] } })],
      ["heldPage.head", await pageWith({ head: { more: ["FILE"] } })],
      ["heldPage.sections", await pageWith({ sections: [{ more: [] }, { photo: "FILE", more: [] }] })],
      ["heldPage.sections", await pageWith({ sections: [{ more: [createDocumentId(), "FILE"] }] })],
    ] as const;
    const free = [createDocumentId(), createDocumentId()];
    const found = await holders.fieldsNaming([free[0] ?? "", ...named.map(([, { file }]) => file), free[1] ?? ""]);
    expect(found).toEqual(new Map(named.map(([field, { file }]) => [file, field])));
    for (const [field, { file }] of named) expect(await holders.fieldsNaming([file])).toEqual(new Map([[file, field]]));
  });

  test("counts no removed row, and sees no file a text alone speaks of", async () => {
    const removed = await pageWith({ cover: "FILE" });
    await store.remove(removed.page.id);
    const told = await pageWith({ body: "![](https://cdn.test/FILE-token.png)" });
    expect(await holders.fieldsNaming([removed.file, told.file])).toEqual(new Map());
    expect(await holders.fieldsNaming([])).toEqual(new Map());
  });

  test("asks each field once for files nothing names", async () => {
    const files = Array.from({ length: 200 }, () => createDocumentId());
    const exists = spyOn(store, "exists");
    try {
      expect(await holders.fieldsNaming(files)).toEqual(new Map());
      expect(exists).toHaveBeenCalledTimes(5);
    } finally {
      exists.mockRestore();
    }
  });

  test("takes a module this server does not run for one that names the file, once its table holds a row", async () => {
    const unmounted = new FileHolders({
      ...{ dialect: sqlite.dialect, getConnection: () => sqlite.getConnection(), stores: () => [] },
      ...{ getStore: () => store, transaction: async (fn) => await fn(), afterCommit: async () => {} },
      getSearchIndex: () => null,
    });
    const file = createDocumentId();
    expect(await unmounted.fieldsNaming([file])).toEqual(new Map([[file, "heldPage.cover"]]));
    await store.removeManyByQuery({});
    expect(await unmounted.fieldsNaming([file])).toEqual(new Map());
  });
});
