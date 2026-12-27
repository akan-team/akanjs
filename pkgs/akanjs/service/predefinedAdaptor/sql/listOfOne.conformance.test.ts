import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { dayjs, FIELD_META } from "akanjs/base";
import {
  createDocumentQueryHelper,
  createDocumentUpdateHelper,
  type DocumentQuery,
  DocumentQueryEvaluator,
  type DocumentUpdate,
} from "akanjs/document";
import { ConformanceEnv, type SqlDriver } from "../../../test/conformance";
import { gearConstant, gearDatabase, gearFields, gearSchema } from "./listOfOne.fixture";
import { queryPlanOf, sentQueries } from "./sentStatements.fixture";
import { SqlDocumentStore } from "./SqlDocumentStore";

const q = createDocumentQueryHelper();
const u = createDocumentUpdateHelper();

interface Kind {
  path: string;
  /** What the row holds, and what a filter asks for it. */
  held: unknown;
  asked: unknown;
  other: unknown;
  docOf?: (value: unknown) => Record<string, unknown>;
}
const inBox = (name: string) => (value: unknown) => ({ box: { [name]: value } });
const kinds: Kind[] = [
  ...["tags", "words", "riding"].flatMap((path) =>
    ["a", "", "42", "true", "null", "[draft]", '["a"', "{a}", 'a "quoted" \\ word', "한글"].map((held) => ({
      path,
      held,
      asked: held,
      other: "b",
    })),
  ),
  { path: "owners", held: "0".repeat(24), asked: "0".repeat(24), other: "1".repeat(24) },
  { path: "nums", held: 7, asked: 7, other: 8 },
  { path: "nums", held: 0, asked: 0, other: 8 },
  { path: "flags", held: true, asked: true, other: false },
  { path: "days", held: 1000, asked: dayjs(1000), other: dayjs(2000) },
  { path: "parts", held: { file: "a", size: 1 }, asked: { size: 1, file: "a" }, other: { file: "b", size: 1 } },
  { path: "box.marks", held: "a", asked: "a", other: "b", docOf: inBox("marks") },
  { path: "box.parts", held: { file: "a" }, asked: { file: "a" }, other: { file: "b" }, docOf: inBox("parts") },
  { path: "byKey.k", held: "a", asked: "a", other: "b", docOf: (value) => ({ byKey: { k: value } }) },
];

const filtersOf = ({ path, asked, other }: Kind): Record<string, DocumentQuery> => {
  const isTop = !path.includes(".");
  return Object.fromEntries(
    Object.entries({
      has: q.has(asked),
      "has another": q.has(other),
      "has all of one": q.has([asked]),
      "has all of one, twice": q.has([asked, asked]),
      "has all of two": q.has([asked, other]),
      "has all of none": q.has([]),
      "the whole list, asked for one value": q.eq(asked),
      "not the whole list, asked for one value": q.ne(asked),
      "none of, asked for one value": q.notOneOf([asked]),
      "the whole list": q.eq([asked]),
      "not the whole list": q.ne([asked]),
      "another whole list": q.eq([other]),
      "not another whole list": q.ne([other]),
      ...(isTop && {
        "one value": asked,
        "the whole list, short": [asked],
        "one of": q.oneOf([other, asked]),
        "one of others": q.oneOf([other]),
        "none of": q.notOneOf([other, asked]),
        "none of others": q.notOneOf([other]),
      }),
      empty: q.empty(path)[path],
      exists: q.exists(path)[path],
      missing: q.missing(path)[path],
      "some value": q.ne(null),
    }).flatMap(([name, condition]) => {
      const filter = { [path]: condition } as DocumentQuery;
      return [
        [name, filter],
        [`not: ${name}`, q.not(filter)],
      ];
    }),
  );
};
const updatesOf = ({ path, asked, other }: Kind): Record<string, DocumentUpdate> => ({
  push: { [path]: u.push(other) },
  "push itself": { [path]: u.push(asked) },
  pull: { [path]: u.pull(asked) },
  "pull another": { [path]: u.pull(other) },
  addToSet: { [path]: u.addToSet(other) },
  "addToSet itself": { [path]: u.addToSet(asked) },
  set: { [path]: u.set([other]) },
  unset: { [path]: u.unset() },
});
const labelOf = ({ path, held }: Kind) => `${path} = ${JSON.stringify(held)}`;
const plain = (value: unknown) =>
  JSON.stringify(value, (_key, held: unknown) => (held instanceof Map ? { map: [...held] } : held));

for (const kind of ConformanceEnv.sqlDrivers("a list field that holds one value"))
  describe(`a list field that holds one value (${kind})`, () => {
    let driver: SqlDriver;
    let store: SqlDocumentStore;
    const open = async (on: SqlDriver) => {
      const opened = new SqlDocumentStore(on.database, gearConstant, gearDatabase, gearSchema(), on.dialect);
      await opened.ensure();
      return opened;
    };
    const put = async (...docs: Record<string, unknown>[]) => {
      await store.purgeManyByQuery({ createdAt: q.gte(0) });
      await store.importRows(
        docs.map((_doc, idx) => ({ id: idOf(idx), createdAt: 1, updatedAt: 1, removedAt: null, _doc })),
      );
    };
    const idOf = (idx: number) => (idx + 1).toString(16).padStart(24, "0");
    const twinsOf = ({ path, held, docOf = (value) => ({ [path]: value }) }: Kind) => [docOf(held), docOf([held])];
    const outcomeOf = async (act: () => Promise<unknown>) => {
      try {
        return plain(await act());
      } catch (error) {
        return `failed: ${error instanceof Error ? error.message.slice(0, 80) : error}`;
      }
    };
    const rowsNow = async () => (await store.exportRows("", 9)).map(({ _doc }) => _doc);

    beforeAll(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      store = await open(driver);
    });
    afterEach(async () => await store.purgeManyByQuery({ createdAt: q.gte(0) }));
    afterAll(async () => await driver.close());

    const isSameOnAll = async (cases: Record<string, unknown>, compare: (name: string) => Promise<unknown>) => {
      const answers: Record<string, unknown> = {};
      for (const name of Object.keys(cases)) answers[name] = await outcomeOf(async () => await compare(name));
      expect(answers).toEqual(Object.fromEntries(Object.keys(cases).map((name) => [name, '"same"'])));
    };
    const cases = kinds.map((each) => [labelOf(each), each] as const);

    test.each(cases)("%s is found as the list of it, here and in a live list", async (_, each) => {
      const twins = twinsOf(each);
      await put(...twins);
      const filters = filtersOf(each);
      const live = new DocumentQueryEvaluator(gearFields[FIELD_META]);
      await isSameOnAll(filters, async (name) => {
        const filter = filters[name];
        const found = await store.findIds(filter);
        const held = [0, 1].map((idx) => found.includes(idOf(idx)));
        const counted = await store.count(filter);
        const removed = await store.count(filter, { withRemoved: true });
        const isKeyAsked = / exists| missing|^exists|^missing/.test(name);
        const told = twins.map((doc, idx) =>
          isKeyAsked
            ? held[idx]
            : live.evaluate(filter, { id: idOf(idx), createdAt: 1, updatedAt: 1, removedAt: null, doc }),
        );
        const isSame = held[0] === held[1] && counted === found.length && removed === counted;
        return isSame && plain(told) === plain(held) ? "same" : { held, counted, removed, told };
      });
    });

    test.each(cases)("%s is updated as the list of it", async (_, each) => {
      const updates = updatesOf(each);
      await isSameOnAll(updates, async (name) => {
        await put(...twinsOf(each));
        const { matchedCount } = await store.updateManyByQuery({ createdAt: 1 }, updates[name]);
        const [one, list] = (await rowsNow()).map(plain);
        return one === list && matchedCount === 2 ? "same" : { one, list, matchedCount };
      });
    });

    test.each(cases)("%s is read as the list of it, and by a save as well", async (_, each) => {
      await put(...twinsOf(each));
      const [root = ""] = each.path.split(".");
      const isSame = ([one, list]: Record<string, unknown>[]) =>
        expect(plain({ ...one, id: null })).toBe(plain({ ...list, id: null }));
      const byId = { sort: { id: 1 } } as const;
      isSame(await store.find({}, byId));
      isSame(await store.find({}, { ...byId, select: { [root]: true } }));
      const saved: Record<string, unknown>[] = [];
      for (const doc of await store.find({}, byId)) {
        doc.name = "renamed";
        saved.push({ ...(await doc.save()), updatedAt: null });
      }
      isSame(saved);
      isSame((await store.find({}, byId)).map((doc) => ({ ...doc, updatedAt: null })));
    });

    test("a save writes it out as a list, and leaves alone what another put into it meanwhile", async () => {
      await put({ tags: "a", words: "a" }, { tags: "a", words: "a" });
      const [loaded, overtaken] = await store.find({}, { sort: { id: 1 } });
      loaded.name = "renamed";
      await loaded.save();
      await store.updateOneByQuery({ id: idOf(1) }, { tags: u.push("b") });
      overtaken.name = "renamed";
      overtaken.words.push("c");
      await overtaken.save();
      expect(await rowsNow()).toMatchObject([
        { name: "renamed", tags: ["a"], words: ["a"] },
        { name: "renamed", tags: ["a", "b"], words: ["a", "c"] },
      ]);
    });

    test("an index on the list is still read for one of its values", async () => {
      const part = { file: "a", size: 1 };
      await put({ tags: "a", parts: part }, { tags: ["a"], parts: [part] });
      const asked = {
        tags: [{ tags: "a" }, { tags: q.oneOf(["a", "b"]) }],
        ...(kind === "postgres" && {
          listOfOne_parts: [{ parts: q.has(part) }, { parts: q.oneOf([part, { file: "b", size: 1 }]) }],
        }),
      };
      for (const [index, filters] of Object.entries(asked))
        for (const filter of filters) {
          //? With the live rows alone asked for, a table this small is read by its index on `removedAt`.
          const options = { withRemoved: index === "listOfOne_parts" };
          const [{ sql, params } = { sql: "", params: [] }] = await sentQueries(driver, () =>
            store.count(filter, options),
          );
          expect(await queryPlanOf(driver, { sql, params })).toContain(index);
        }
    });

    test("an insight counts it, and a sort takes it", async () => {
      await put({ tags: "a", words: "a" }, { tags: ["a"], words: ["a"] }, { tags: "b", words: ["b"] }, {});
      expect(await store.insight({})).toMatchObject({ count: 4, tagged: 2, worded: 2 });
      expect(await store.insight({ words: "a" })).toMatchObject({ count: 2, tagged: 2, worded: 2 });
      expect(await store.findIds({}, { sort: { tags: 1 } })).toHaveLength(4);
    });

    test("an update that removes by it, and one that inserts where it is not found, see it", async () => {
      await put({ tags: "a" }, { tags: ["a"] }, { tags: "b" });
      await store.updateOneByQuery({ tags: "b" }, { rank: 1 }, { upsert: true });
      expect(await store.count({})).toBe(3);
      await store.removeManyByQuery({ tags: "a" });
      expect(await store.findIds({})).toEqual([idOf(2)]);
      expect(await store.findIds({ tags: "a" })).toEqual([]);
    });

    const single = {
      title: { asked: "a", other: "b" },
      rank: { asked: 7, other: 8 },
      on: { asked: true, other: false },
      day: { asked: dayjs(1000), other: dayjs(2000) },
      part: { asked: { file: "a" }, other: { file: "b" } },
    };
    test.each(Object.entries(single))("a list in %s, which holds one value, is no value of it", async (path, each) => {
      const { asked, other } = each;
      const stored = JSON.parse(JSON.stringify(asked instanceof dayjs ? Number(asked) : asked)) as unknown;
      await put({ [path]: [stored] }, { [path]: stored });
      const isOrdered = path !== "part" && path !== "on";
      const filters: Record<string, unknown> = {
        "one value": asked,
        eq: q.eq(asked),
        "one of": q.oneOf([asked, other]),
        ...(isOrdered && { between: q.between(asked, asked) }),
      };
      for (const [name, condition] of Object.entries(filters))
        expect([name, await store.findIds({ [path]: condition } as DocumentQuery)]).toEqual([name, [idOf(1)]]);
      for (const condition of [q.ne(asked), q.notOneOf([asked, other]), q.ne(null)])
        expect(await store.findIds({ [path]: condition } as DocumentQuery)).toContain(idOf(0));
      if (isOrdered) await store.count({ [path]: q.gt(asked) } as DocumentQuery);
      if (path === "title") expect(await store.findIds({ title: q.contains("a") })).toContain(idOf(1));
      expect(await store.findIds({}, { sort: { [path]: 1 } })).toHaveLength(2);
      expect((await store.find({}, { sort: { id: 1 } })).map((doc) => Array.isArray(doc[path]))).toEqual([true, false]);
      await store.updateManyByQuery({ createdAt: 1 }, { [path]: asked } as DocumentUpdate);
      expect(await store.count({ [path]: asked } as DocumentQuery)).toBe(2);
    });
  });
