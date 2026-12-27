import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Any, dayjs, FIELD_META, Int } from "akanjs/base";
import { Logger } from "akanjs/common";
import { ConstantRegistry, via } from "akanjs/constant";
import {
  by,
  createDocumentQueryHelper,
  createDocumentUpdateHelper,
  type DatabaseCls,
  DatabaseRegistry,
  type DocumentQuery,
  DocumentQueryEvaluator,
  DocumentSchema,
  from,
  into,
} from "akanjs/document";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../../test/conformance";
import { LiveSyncHub } from "../../liveSyncHub";
import { SqlDocumentStore } from "./SqlDocumentStore";
import { descriptorHash } from "./values";

const q = createDocumentQueryHelper();
const u = createDocumentUpdateHelper();

class PollPrice extends via((f) => ({
  amount: f(Int, { default: 0 }),
  label: f(String).optional(),
  byDay: f(Map, { of: Int }).optional(),
})) {}
class PollBallot extends via((f) => ({ votes: f(Map, { of: Int }).optional() })) {}
class PollInput extends via((f) => ({
  title: f(String),
  votes: f(Map, { of: Int }).optional(),
  names: f(Map, { of: String }).optional(),
  seen: f(Map, { of: Date }).optional(),
  teams: f(Map, { of: [String] }).optional(),
  prices: f(Map, { of: PollPrice }).optional(),
  extra: f(Map, { of: Any }).optional(),
  ballot: f(PollBallot).optional(),
})) {}
class PollObject extends via(PollInput, () => ({})) {}
class PollLight extends via(PollObject, ["title"] as const, () => ({})) {}
class PollFull extends via(PollObject, PollLight, () => ({})) {}
class PollInsight extends via(PollFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const pollConstant = ConstantRegistry.buildModel(
  "mapKeyConf",
  PollInput,
  PollObject,
  PollFull,
  PollLight,
  PollInsight,
  { PollInput, PollObject, PollFull, PollLight, PollInsight },
);
class PollFilter extends from(PollFull, () => ({ query: {}, sort: {} })) {}
class PollDoc extends by(PollFull) {}
class PollModel extends into(PollDoc, PollFilter, pollConstant, () => ({})) {}
const pollDatabase = DatabaseRegistry.buildModel(
  "mapKeyConf",
  PollInput as unknown as DatabaseCls<InstanceType<typeof PollInput>>,
  PollDoc,
  PollModel,
  PollObject,
  PollInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  PollFilter,
);

interface PollRecord {
  votes: Map<string, number>;
  names: Map<string, string>;
  seen: Map<string, unknown>;
  teams: Map<string, string[]>;
  save: () => Promise<unknown>;
}

const schemaOf = () => new DocumentSchema().index({ "votes.a.b": 1 }).index({ "votes.plain": 1 });
const bootOn = async ({ database, dialect }: Pick<SqlDriver, "database" | "dialect">) => {
  const store = new SqlDocumentStore(database, pollConstant, pollDatabase, schemaOf(), dialect);
  await store.ensure();
  return store;
};

const keys = [
  "plain",
  "좋아요",
  "two words",
  "k[0]",
  'k"q',
  '"quoted"',
  "",
  "a\\b",
  "a\\",
  "a\nb",
  "Really?",
  "it's",
  "{a,b}",
  "$&",
  "$x",
  "0",
  "null",
  " padded ",
  "constructor",
  "__proto__",
  "a.b",
  "a..b",
  ".",
  "me@akanjs.com",
  '1.5" [new]?',
  '\\"',
  "\\u0022",
  "\u0001",
];
const awkward = ['k"q', "a\\b", "a\nb", '\\"'];

const describeDriver = (kind: SqlDriverKind) => {
  describe(`any key in a path to a Map (${kind})`, () => {
    let driver: SqlDriver;
    let store: SqlDocumentStore;
    const evaluator = new DocumentQueryEvaluator(PollFull[FIELD_META]);

    beforeAll(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      store = await bootOn(driver);
    });
    afterAll(async () => {
      await driver?.close();
    });

    const make = async (data: Record<string, unknown> = {}) =>
      (await store.create({ title: "poll", ...data })).id as string;
    const storedOf = async (id: string) =>
      (await store.exportRows("", 10_000)).find((row) => row.id === id)?._doc as Record<string, unknown>;
    const mapsOf = async (id: string) => {
      const { votes, names, seen, teams } = await storedOf(id);
      const entries = (held: unknown) => Object.entries((held ?? {}) as Record<string, unknown>).sort();
      return { votes: entries(votes), names: entries(names), seen: entries(seen), teams: entries(teams) };
    };
    const foundBy = async (query: DocumentQuery) => {
      const ids = (await store.find(query, { skip: null, limit: null })).map(({ id }) => id as string).sort();
      const rows = await store.find({}, { skip: null, limit: null });
      const live = rows.filter((doc) => evaluator.evaluate(query, DocumentQueryEvaluator.rowViewOf(doc)));
      expect(live.map(({ id }) => id as string).sort()).toEqual(ids);
      return ids;
    };

    test.each(keys)("%j is written where a saved Map holds it", async (key) => {
      const title = `key ${JSON.stringify(key)}`;
      const saved = await make({ title, votes: new Map([["x", 1]]) });
      const doc = (await store.pickById(saved)) as PollRecord;
      doc.votes.set(key, 3);
      doc.names = new Map([[key, "n"]]);
      doc.seen = new Map([[key, dayjs(5)]]);
      doc.teams = new Map([[key, ["a", "b"]]]);
      await doc.save();
      const stored = await mapsOf(saved);
      expect(stored.votes).toContainEqual([key, 3]);

      const at = await make({ title, votes: new Map([["x", 1]]) });
      const write = (update: Record<string, unknown>) => store.updateOneByQuery({ id: at }, update as never);
      await write({ [`votes.${key}`]: u.inc(1), [`names.${key}`]: "n", [`teams.${key}`]: u.push("a") });
      await write({ [`votes.${key}`]: u.inc(2), [`seen.${key}`]: dayjs(5), [`teams.${key}`]: u.addToSet("b") });
      expect(await mapsOf(at)).toEqual(stored);
      for (const [path, value] of [
        [`votes.${key}`, 3],
        [`votes.${key}`, q.gt(2)],
        [`votes.${key}`, q.oneOf([3, 4])],
        [`names.${key}`, "n"],
        [`names.${key}`, q.contains("N")],
        [`seen.${key}`, dayjs(5)],
        [`teams.${key}`, q.has("b")],
      ] as const)
        expect(await foundBy({ title, [path]: value } as DocumentQuery)).toEqual([at, saved].sort());
      expect(await store.count(q.all({ title }, q.exists(`votes.${key}`)))).toBe(2);
      expect(await store.count(q.all({ title }, q.missing(`votes.${key}`)))).toBe(0);

      await write({ [`votes.${key}`]: u.unset(), [`names.${key}`]: u.unset() });
      expect(await mapsOf(at)).toMatchObject({ votes: [["x", 1]], names: [] });
      expect(await foundBy(q.all({ title }, q.empty(`votes.${key}`)))).toEqual([at]);
    });

    //? The insert goes through the document, which takes no key of a plain object that JavaScript reads as its prototype.
    test.each(keys.filter((key) => !["constructor", "__proto__"].includes(key)))(
      "%j goes into the row an upsert inserts, and below an object",
      async (key) => {
        const title = `upsert ${JSON.stringify(key)}`;
        const { upsertedId } = await store.updateOneByQuery(
          { title, [`votes.${key}`]: 3 } as DocumentQuery,
          { [`votes.${key}`]: u.inc(1), [`ballot.votes.${key}`]: u.inc(2), [`names.${key}`]: u.setOnInsert("n") },
          { upsert: true },
        );
        expect(await storedOf(upsertedId as string)).toMatchObject({
          votes: Object.fromEntries([[key, 4]]),
          ballot: { votes: Object.fromEntries([[key, 2]]) },
          names: Object.fromEntries([[key, "n"]]),
        });
        await store.updateManyByQuery({ title }, { [`ballot.votes.${key}`]: u.mul(5) });
        expect(await foundBy({ title, [`ballot.votes.${key}`]: 10 } as DocumentQuery)).toEqual([upsertedId as string]);
      },
    );

    test.each(awkward)("%j is written, and left alone, where a plain key is", async (key) => {
      const [none, held] = [null, { amount: 1, byDay: { k: 1 } }];
      const cases: [data: Record<string, unknown>, update: Record<string, unknown>][] = [
        [{ votes: { x: 1 } }, { "votes.k": 1, "votes.x": u.unset(), "names.k": "n", "teams.k": u.push("a") }],
        [
          { votes: none, ballot: none },
          { "votes.k": u.max(2), "ballot.votes.k": 1 },
        ],
        [{ teams: none }, { "teams.k": u.pull("a") }],
        [{ teams: { x: ["a"] } }, { "teams.k": u.pull("a"), "teams.x": u.pull("a") }],
        [{}, { "teams.k": u.pull("a"), "votes.k": u.unset() }],
        [{ prices: { k: none, x: none } }, { "prices.k.amount": u.inc(2), "prices.x.amount": 1 }],
        [{ prices: { k: held } }, { "prices.k.byDay.k": u.inc(2), "prices.x.byDay.k": 1, "prices.k.label": "l" }],
        [{ votes: { x: 1 } }, { votes: { y: 2 }, "votes.k": 3 }],
        [{ extra: { k: 5 } }, { "extra.k.k": 1 }],
        [{ extra: { x: 5 } }, { "extra.x.k": 1, "extra.y.k": u.push({ k: "k" }) }],
      ];
      const writtenBy = async (name: string, [data, update]: (typeof cases)[number]) => {
        const id = await make();
        const text = JSON.stringify(data).replaceAll('"k":', `${JSON.stringify(name)}:`);
        const doc = driver.kind === "postgres" ? "?::text::jsonb" : "?";
        await driver.database
          .getConnection()
          .execute(`UPDATE "mapKeyConf" SET "_doc" = ${doc} WHERE "id" = ?`, [text, id]);
        const entries = Object.entries(update).map(([path, value]) => [path.replaceAll(/\bk\b/g, () => name), value]);
        await store.updateOneByQuery({ id }, Object.fromEntries(entries));
        return JSON.stringify(await storedOf(id)).replaceAll(`${JSON.stringify(name)}:`, '"k":');
      };
      for (const each of cases)
        expect(JSON.parse(await writtenBy(key, each))).toEqual(JSON.parse(await writtenBy("k", each)));
    });

    test("one update writes many keys and fields", async () => {
      const id = await make({ votes: new Map([["n0", 5]]) });
      for (const name of ["n", 'n"']) {
        const names = Array.from({ length: 60 }, (_, idx) => `${name}${idx}`);
        await store.updateOneByQuery({ id }, Object.fromEntries(names.map((each) => [`votes.${each}`, u.inc(1)])));
        const stored = Object.fromEntries((await mapsOf(id)).votes);
        expect(names.map((each) => stored[each])).toEqual(names.map((each) => (each === "n0" ? 6 : 1)));
      }
    });

    if (kind === "sqlite")
      test("what stands beside such a key stays as it was written", async () => {
        const id = await make();
        const connection = driver.database.getConnection();
        const beside = String.raw`"extra":{"big":12345678901234567,"price":1.10,"text":"\\u0022 \"\\ \n é"}`;
        await connection.execute(`UPDATE "mapKeyConf" SET "_doc" = ? WHERE "id" = ?`, [`{${beside}}`, id]);
        await store.updateOneByQuery({ id }, { 'votes.k"q': 1 });
        const read = connection.prepare(`SELECT "_doc" AS "doc" FROM "mapKeyConf" WHERE "id" = ?`);
        expect((await read.get<{ doc: string }>(id))?.doc).toBe(`{${beside},"votes":{"k\\"q":1}}`);
      });

    test("a live room by a key with a dot hears of the documents that hold it", async () => {
      const hub = new LiveSyncHub();
      const path = "names.me@akanjs.com";
      hub.join({
        refName: "mapKeyConf",
        roomId: "mine",
        query: { [path]: "owner" } as DocumentQuery,
        fallback: null,
        fields: PollFull[FIELD_META],
      });
      const id = await make({ names: new Map([["me@akanjs.com", "owner"]]) });
      const doc = (await store.pickById(id)) as Record<string, unknown>;
      expect(hub.route("mapKeyConf", doc)).toMatchObject([{ roomId: "mine", op: "enter" }]);
      expect(hub.touches("mine", DocumentQueryEvaluator.rowViewOf(doc), null)).toBe(true);
      await store.updateOneByQuery({ id }, { [path]: "guest" });
      const next = (await store.pickById(id)) as Record<string, unknown>;
      expect(hub.route("mapKeyConf", next, doc)).toMatchObject([{ roomId: "mine", op: "leave" }]);
    });

    test("in a Map of objects the name after the key is a field of them, else the path is refused by name", async () => {
      const id = await make({ prices: new Map([["k[0]", { amount: 1 }]]) });
      await store.updateOneByQuery(
        { id },
        { "prices.k[0].amount": u.inc(4), "prices.k[0].byDay.2026.12": 7, "prices.whole": { amount: 2 } },
      );
      expect((await storedOf(id)).prices).toMatchObject({
        "k[0]": { amount: 5, byDay: { "2026.12": 7 } },
        whole: { amount: 2 },
      });
      expect(await foundBy({ "prices.k[0].amount": 5, "prices.k[0].byDay.2026.12": 7 } as DocumentQuery)).toEqual([id]);

      const refused = { code: "invalidQuery", message: expect.stringContaining("prices.set(key, value)") as string };
      for (const path of ["prices.a.b", "prices.a.b.amount"]) {
        await expect(store.updateOneByQuery({ id }, { [path]: 1 })).rejects.toMatchObject(refused);
        await expect(store.updateOneByQuery({ id }, { [path]: u.unset() })).rejects.toMatchObject(refused);
        await expect(store.find({ [path]: 1 } as DocumentQuery)).rejects.toMatchObject(refused);
        await expect(
          store.updateOneByQuery({ title: "none", [path]: 1 } as DocumentQuery, { title: "new" }, { upsert: true }),
        ).rejects.toMatchObject(refused);
      }
    });

    test("a text at a key is put in order as one in a field of its own", async () => {
      const texts = ["B", "a", "É", "한글"];
      for (const text of ["한글", "a", "É", "B"])
        await make({ title: text, names: new Map([["ko", text]]), prices: new Map([["x", { label: text }]]) });
      const asked = { title: q.oneOf(texts) } as DocumentQuery;
      const titlesOf = async (query: DocumentQuery, path: string) =>
        (await store.find(query, { sort: { [path]: 1 } })).map(({ title }) => title);
      for (const path of ["title", "names.ko", "prices.x.label"]) {
        expect(await titlesOf(asked, path)).toEqual(texts);
        expect(await titlesOf(q.all(asked, { [path]: q.gt("Z") } as DocumentQuery), path)).toEqual(texts.slice(1));
      }
    });

    test("of the indexes an earlier release built on a key, a start rebuilds the one it read level by level", async () => {
      const indexesNow = async () => {
        const { sql, params } = driver.dialect.indexesOf("mapKeyConf");
        const rows = await driver.database
          .getConnection()
          .prepare(sql)
          .all<{ name: string; definition: string }>(...params);
        return rows.map(({ name, definition }) => ({ name, definition })).sort((a, b) => a.name.localeCompare(b.name));
      };
      const built = await indexesNow();
      for (const descriptor of schemaOf().indexes) {
        const [path = ""] = Object.keys(descriptor.fields);
        const name = `mapKeyConf_${path.replaceAll(".", "_")}`;
        const columns = [{ path, expr: driver.dialect.extract(path, "json"), isArray: false }];
        await driver.database.getConnection().execute(`DROP INDEX "${name}"`);
        await driver.database
          .getConnection()
          .execute(driver.dialect.createIndex({ name, table: "mapKeyConf", unique: false, columns }));
        await driver.database.setMeta(`index:mapKeyConf:${name}`, await descriptorHash(descriptor));
      }
      expect(await indexesNow()).not.toEqual(built);

      const warnings: string[] = [];
      const removeSink = Logger.addSink((entry) => void warnings.push(entry.plainMessage), { minLevel: "warn" });
      try {
        for (let boot = 0; boot < 2; boot++) {
          const next = await driver.sibling();
          await bootOn(next).finally(() => next.close());
        }
      } finally {
        removeSink();
      }
      expect(await indexesNow()).toEqual(built);
      expect(warnings.filter((message) => message.includes("changed its descriptor"))).toEqual([
        expect.stringContaining("Index mapKeyConf_votes_a_b on mapKeyConf"),
      ]);
    });

    test("a sum reads the key too", async () => {
      for (const votes of [2, 3]) await make({ title: "summed", votes: new Map([["1.5 h", votes]]) });
      expect(await store.sum("votes.1.5 h", { title: "summed" })).toBe(5);
    });

    test("a Map of anything is read level by level, as nobody declares what lies in it", async () => {
      const id = await make({ extra: new Map([["a", { b: 1 }]]) });
      await store.updateOneByQuery({ id }, { "extra.a.b": u.inc(1), "extra.c.d": true });
      expect((await storedOf(id)).extra).toEqual({ a: { b: 2 }, c: { d: true } });
      expect(await foundBy({ "extra.a.b": 2 } as DocumentQuery)).toEqual([id]);
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("map key")) describeDriver(kind);
