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

    const makes = [
      ...["a", "", "42", "null", "{a}", 42, true, { file: "a" }, { file: "b", size: 42 }, null, undefined, [], [null]],
      ...[["a"], ["42", 42], ["a", { file: "a" }], [{ file: "a" }, { file: "b", size: 42 }], [["a"]], ["a", "a", "b"]],
    ];
    const askedOf = (path: string) => [
      "a",
      42,
      ...(/parts/.test(path) ? [{ file: "a" }, { size: 42, file: "b" }] : ["42", true, "[]"]),
    ];
    const matrix = ["tags", "words", "riding", "parts", "box.marks", "box.parts"].flatMap((path) =>
      askedOf(path).map((asked) => ({
        path,
        asked,
        other: "b",
        docOf: path.startsWith("box.") ? inBox(path.slice(4)) : null,
      })),
    );
    const isEqual = (one: unknown, other: unknown) => Bun.deepEquals(one, other, true);

    test.each(matrix)("among values of any make, $path answers for $asked", async ({ path, asked, other, docOf }) => {
      const docs = makes.map((held) => docOf?.(held) ?? { [path]: held });
      const row = { createdAt: 1, updatedAt: 1, removedAt: null };
      const live = new DocumentQueryEvaluator(gearFields[FIELD_META]);
      await put(...docs);
      //? Neither is answered in memory: they ask whether the key is there.
      const {
        exists: _,
        missing: __,
        "not: exists": ___,
        "not: missing": ____,
        ...filters
      } = filtersOf({
        path,
        held: asked,
        asked,
        other,
      });
      await isSameOnAll(filters, async (name) => {
        const found = await store.findIds(filters[name], { sort: { id: 1 } });
        const told = docs.map((doc, idx) => ({ id: idOf(idx), ...row, doc: JSON.parse(JSON.stringify(doc)) }));
        const missed = told.filter((each) => live.evaluate(filters[name], each) !== found.includes(each.id));
        return missed.length ? missed.map(({ doc }) => doc as unknown) : "same";
      });

      const listOf = (held: unknown) =>
        Array.isArray(held) ? held : held === null || held === undefined ? [] : [held];
      const expected: Record<string, (list: unknown[]) => unknown[]> = {
        push: (list) => [...list, asked],
        pull: (list) => list.filter((held) => !isEqual(held, asked)),
        addToSet: (list) => (list.some((held) => isEqual(held, asked)) ? list : [...list, asked]),
      };
      await isSameOnAll(expected, async (name) => {
        await put(...docs);
        await store.updateManyByQuery({ createdAt: 1 }, { [path]: u[name as "push"](asked) });
        const wrong = (await rowsNow()).map((doc, idx) => {
          const held = docOf ? (doc.box as Record<string, unknown>)[path.slice(4)] : doc[path];
          return isEqual(listOf(held), expected[name](listOf(makes[idx]))) ? null : { was: makes[idx], held };
        });
        return wrong.some((each) => each) ? wrong.filter((each) => each) : "same";
      });
    });

    test("an object of any make is found in an index, alone and in a list, and no part of it is", async () => {
      const objects: Record<string, unknown>[] = [
        { file: `"quoted" 'text' \\ \n \t ? $[*] {} && 한 \u2028` },
        { 'a "key" ? of \\ its own': 1, "": "" },
        { file: "a", size: -1.5e-7 },
        { file: "a", size: 1e21 },
        { file: "a", size: null, isKept: false },
        { file: { name: { at: "deep" } }, size: 1 },
        { file: { name: { at: ["deep", { x: 1 }] } }, size: 1 },
        { file: { name: { at: ["deep"] } }, size: 1 },
        { size: 1 },
        { file: ["a"] },
      ];
      await put(...objects.flatMap((parts) => [{ parts }, { parts: [parts] }, { parts: [{ file: "z" }, parts] }]), {});
      const at = (idx: number) => [0, 1, 2].map((twin) => idOf(3 * idx + twin));
      for (const [idx, part] of objects.entries()) {
        const found = await store.findIds({ parts: q.has(part) }, { sort: { id: 1 } });
        expect([part, found]).toEqual([part, at(idx)]);
        const both = { parts: q.oneOf([part, objects[(idx + 1) % objects.length]]) };
        expect(await store.count(both)).toBe(6);
        expect(await store.count(q.not(both))).toBe(3 * objects.length + 1 - 6);
      }
      expect(await store.count({ parts: q.oneOf(objects) })).toBe(3 * objects.length);
      expect(await store.count({ parts: q.oneOf([...objects, { file: "none" }]) })).toBe(3 * objects.length);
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
