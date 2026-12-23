import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type Dayjs, dayjs, Float, ID, Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import {
  by,
  type DatabaseCls,
  DatabaseRegistry,
  type DocumentQuery,
  documentQueryHelper as q,
  DocumentSchema,
  from,
  into,
  type Mdl,
} from "akanjs/document";
import { modelFacadeOf } from "../../../server/resolver/modelFacade";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../../test/conformance";
import { queryPlanOf, sentQueries } from "./sentStatements.fixture";
import { SqlDocumentStore } from "./SqlDocumentStore";

class PostInput extends via((f) => ({
  org: f(ID),
  room: f(ID).optional(),
  status: f(String),
  pinned: f(Boolean, { default: false }),
  stars: f(Int, { default: 0 }),
  price: f(Float, { default: 0 }),
  sentAt: f(Date).optional(),
  tags: f([String]),
  text: f(String, { text: "desc" }),
})) {}
class PostObject extends via(PostInput, () => ({})) {}
class PostLight extends via(PostObject, ["status"] as const, () => ({})) {}
class PostFull extends via(PostObject, PostLight, () => ({})) {}
class PostInsight extends via(PostFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const constant = ConstantRegistry.buildModel("groupPost", PostInput, PostObject, PostFull, PostLight, PostInsight, {
  PostInput,
  PostObject,
  PostFull,
  PostLight,
  PostInsight,
});
class PostFilter extends from(PostFull, () => ({ query: {}, sort: {} })) {}
class PostDoc extends by(PostFull) {}
class PostModel extends into(PostDoc, PostFilter, constant, () => ({})) {}
const database = DatabaseRegistry.buildModel(
  "groupPost",
  PostInput as unknown as DatabaseCls<InstanceType<typeof PostInput>>,
  PostDoc,
  PostModel,
  PostObject,
  PostInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  PostFilter,
);

// Compiled, never run: each line is one the types refuse.
const refusedByType = async (Post: Mdl<PostDoc, PostFull>) => {
  // @ts-expect-error -- `status` was not asked for
  void (await Post.group({}, { by: ["room"] }))[0]?.key.status;
  // @ts-expect-error -- no day was asked for
  void (await Post.group({}, { by: ["status"] }))[0]?.day;
  // @ts-expect-error -- a list of texts is no key
  void Post.group({}, { by: ["tags"] });
  // @ts-expect-error -- a text is not added up
  void Post.group({}, { by: ["status"], sum: ["text"] });
  // @ts-expect-error -- a number is not a date
  void Post.latestPer({}, { by: "room", at: "stars" });
};
void refusedByType;

const typed = async (Post: Mdl<PostDoc, PostFull>) => {
  const [group] = await Post.group(
    { status: "open" },
    { by: ["room", "pinned"], day: { of: "createdAt" }, sum: ["stars"], max: ["sentAt"] },
  );
  if (!group) return null;
  const room: string | null = group.key.room;
  const pinned: boolean | null = group.key.pinned;
  const sentAt: Dayjs | null = group.max.sentAt;
  const day: string | null = group.day;
  const newest: PostDoc[] = await Post.latestPer({}, { by: "room" });
  return { room, pinned, sentAt, day, stars: group.sum.stars, newest };
};

const idOf = (kind: string, idx: number) => `${kind}${idx.toString(16).padStart(23, "0")}`;
const hour = 3_600_000;
const start = Date.UTC(2026, 0, 1);

interface Row {
  id: string;
  createdAt: number;
  removedAt: number | null;
  org: string;
  room?: string | null;
  status: string;
  pinned: boolean;
  stars: number;
  price: number;
  sentAt?: number;
  tags: string[];
  text: string;
}

const rows: Row[] = Array.from({ length: 600 }, (_, idx) => ({
  id: idOf("a", (idx * 7) % 600),
  //? Two rows share each time, so a tie is settled by the id.
  createdAt: start + Math.floor(idx / 2) * 5 * hour,
  removedAt: idx % 11 === 0 ? start : null,
  org: idOf("b", idx % 3),
  ...(idx % 13 === 0 ? {} : { room: idx % 17 === 0 ? null : idOf("c", (idx % 3) * 10 + (idx % 5)) }),
  status: ["open", "Done", "열림"][idx % 7 > 4 ? 2 : idx % 2],
  pinned: idx % 4 === 0,
  stars: idx % 6,
  price: (idx % 9) / 4,
  ...(idx % 5 === 0 ? {} : { sentAt: Date.UTC(1969, 11, 28) + idx * hour }),
  tags: ["x"],
  text: idx % 8 === 0 ? "hello world" : "bye",
}));

const describeDriver = (kind: SqlDriverKind) => {
  describe(`sql grouped rows (${kind})`, () => {
    let driver: SqlDriver;
    let store: SqlDocumentStore;
    const org = idOf("b", 1);
    const live = (match: (row: Row) => boolean = () => true) =>
      rows.filter((row) => row.removedAt === null && match(row));
    const newestOf = (matching: Row[]) => {
      const newest = new Map<string, Row>();
      for (const row of matching) {
        const kept = row.room ? newest.get(row.room) : undefined;
        const isNewer =
          !kept || row.createdAt > kept.createdAt || (row.createdAt === kept.createdAt && row.id > kept.id);
        if (row.room && isNewer) newest.set(row.room, row);
      }
      return [...newest.values()]
        .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1))
        .map(({ id }) => id);
    };
    const idsOf = async (query: DocumentQuery, options: Parameters<SqlDocumentStore["latestPer"]>[1]) =>
      (await store.latestPer(query, options)).map((doc: { id: string }) => doc.id);

    beforeAll(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      const schema = new DocumentSchema()
        .index({ removedAt: 1, org: 1, room: 1, createdAt: -1 })
        .index({ removedAt: 1, org: 1, createdAt: -1 });
      store = new SqlDocumentStore(driver.database, constant, database, schema, driver.dialect);
      await store.ensure();
      const insert = `INSERT INTO "groupPost" ("id", "createdAt", "updatedAt", "removedAt", "_doc") VALUES (?, ?, ?, ?, ${driver.dialect.docValuePlaceholder()})`;
      for (const { id, createdAt, removedAt, ...doc } of rows)
        await driver.database
          .getConnection()
          .execute(insert, [id, createdAt, createdAt + hour, removedAt, JSON.stringify(doc)]);
    });
    afterAll(async () => {
      await driver?.close();
    });

    test("counts and adds up each group of the live rows a query matches, a missing key as null", async () => {
      const groups = await store.group(
        { org },
        { by: ["room", "pinned"], sum: ["stars", "price"], max: ["createdAt"] },
      );
      const expected = new Map<string, Row[]>();
      for (const row of live((row) => row.org === org)) {
        const key = JSON.stringify([row.room ?? null, row.pinned]);
        expected.set(key, [...(expected.get(key) ?? []), row]);
      }
      expect(groups).toHaveLength(expected.size);
      for (const { key, count, sum, min, max } of groups) {
        const held = expected.get(JSON.stringify([key.room, key.pinned])) ?? [];
        expect(count).toBe(held.length);
        expect(sum.stars).toBe(held.reduce((total, { stars }) => total + stars, 0));
        expect(sum.price).toBeCloseTo(held.reduce((total, { price }) => total + price, 0));
        expect(min).toEqual({});
        expect((max.createdAt as Dayjs).valueOf()).toBe(Math.max(...held.map(({ createdAt }) => createdAt)));
      }
      expect(groups[0]?.key).toEqual({ room: null, pinned: false });
    });

    test("orders the groups by key as bytes, on every engine", async () => {
      expect((await store.group({}, { by: ["status"] })).map(({ key }) => key.status)).toEqual([
        "Done",
        "open",
        "열림",
      ]);
      expect((await store.group({}, { by: ["stars"] })).map(({ key }) => key.stars)).toEqual([0, 1, 2, 3, 4, 5]);
      expect(await store.group({ org: "nobody" }, { by: ["status"] })).toEqual([]);
    });

    test("cuts days at the midnight of the offset asked for, before 1970 too", async () => {
      for (const utcOffset of [undefined, 540, -300]) {
        const dayOf = (at: number) => new Date(at + (utcOffset ?? 0) * 60_000).toISOString().slice(0, 10);
        const count = (of: "createdAt" | "sentAt") => {
          const days = new Map<string | null, number>();
          for (const row of live()) {
            const at = row[of];
            const day = at === undefined ? null : dayOf(at);
            days.set(day, (days.get(day) ?? 0) + 1);
          }
          return [...days].sort(([a], [b]) => ((a ?? "") < (b ?? "") ? -1 : 1));
        };
        for (const of of ["createdAt", "sentAt"] as const)
          expect(
            (await store.group({}, { day: { of, utcOffset } })).map(({ day, count: held }) => [day, held]),
          ).toEqual(count(of));
      }
    });

    test("answers the bounds of dates as dates and of numbers as numbers", async () => {
      const [group] = await store.group(
        { status: "open" },
        { by: ["status"], min: ["sentAt", "price"], max: ["stars"] },
      );
      const open = live(({ status }) => status === "open");
      expect(dayjs.isDayjs(group?.min.sentAt)).toBe(true);
      expect(group?.min.sentAt.valueOf()).toBe(Math.min(...open.flatMap(({ sentAt }) => sentAt ?? [])));
      expect(group?.min.price).toBe(Math.min(...open.map(({ price }) => price)));
      expect(group?.max.stars).toBe(Math.max(...open.map(({ stars }) => stars)));
    });

    test("groups the rows a text search finds", async () => {
      const groups = await store.group(q.all({ org }, q.search("hello")), { by: ["status"] });
      const found = live((row) => row.org === org && row.text.includes("hello"));
      expect(groups.reduce((total, { count }) => total + count, 0)).toBe(found.length);
    });

    test("reads the newest live row of each value, through an index and without one", async () => {
      const rooms = [...new Set(rows.flatMap(({ room }) => room ?? []))];
      expect(await idsOf({ org }, { by: "room" })).toEqual(newestOf(live((row) => row.org === org)));
      expect(await idsOf({}, { by: "room" })).toEqual(newestOf(live()));
      for (const asked of [rooms.slice(0, 4), [...rooms.slice(3), "nowhere"], []]) {
        const matching = live(({ room }) => asked.includes(room ?? ""));
        expect(await idsOf({ room: q.oneOf(asked) }, { by: "room" })).toEqual(newestOf(matching));
        expect(await idsOf(q.all({ org }, { room: q.oneOf(asked) }), { by: "room" })).toEqual(
          newestOf(matching.filter((row) => row.org === org)),
        );
      }
      expect(await idsOf({ org, status: "open" }, { by: "room" })).toEqual(
        newestOf(live((row) => row.org === org && row.status === "open")),
      );
      const twice = q.all({ org, room: q.oneOf(rooms.slice(0, 4)) }, { room: q.oneOf(rooms.slice(2)) });
      expect(await idsOf(twice, { by: "room" })).toEqual(
        newestOf(live((row) => row.org === org && rooms.slice(2, 4).includes(row.room ?? ""))),
      );
      expect(await idsOf({ room: { oneOf: rooms.slice(0, 3) } }, { by: "room" })).toEqual(
        newestOf(live(({ room }) => rooms.slice(0, 3).includes(room ?? ""))),
      );
      expect(await store.latestPer({ org, pinned: true }, { by: "pinned" })).toHaveLength(1);
      expect(await store.latestPer({}, { by: "stars", at: "updatedAt" })).toHaveLength(6);
    });

    test("answers the newest rows as the documents find reads", async () => {
      const [doc] = await store.latestPer({ org }, { by: "room" });
      const [found] = await store.find({ id: doc.id });
      expect(store.serialize(doc)).toBe(store.serialize(found));
      expect(dayjs.isDayjs(doc.createdAt)).toBe(true);
    });

    test("looks each value up in the index that holds its rows by date", async () => {
      const [sent] = await sentQueries(driver, () => store.latestPer({ org }, { by: "room" }));
      expect(sent?.sql).toContain(`"each"."value"`);
      const plan = await queryPlanOf(driver, sent ?? { sql: "", params: [] });
      expect(plan).toContain("groupPost_removedAt_org_room_createdAt");
      const listed = { org, room: q.oneOf([idOf("c", 10), idOf("c", 11)]) };
      const [each] = await sentQueries(driver, () => store.latestPer(listed, { by: "room" }));
      expect(await queryPlanOf(driver, each ?? { sql: "", params: [] })).toContain(
        "groupPost_removedAt_org_room_createdAt",
      );
      expect(each?.params).toHaveLength(2);
      const [ranked] = await sentQueries(driver, () => store.latestPer({ org }, { by: "status" }));
      expect(ranked?.sql).toContain("row_number()");
    });

    test("answers the model's own method, typed by what it is asked", async () => {
      const none = () => () => () => undefined;
      const answer = await typed(modelFacadeOf(store as never, "groupPost", none as never, none as never));
      const open = live(({ status }) => status === "open");
      expect(answer?.day).toBe(
        new Date(Math.min(...open.map(({ createdAt }) => createdAt))).toISOString().slice(0, 10),
      );
      expect(answer?.newest).toHaveLength(newestOf(live()).length);
      const bare = modelFacadeOf({} as never, "groupPost", none as never, none as never);
      expect(() => bare.latestPer({}, { by: "room" } as never)).toThrow("cannot group rows");
    });

    test("refuses what no group can be made of", async () => {
      const refused = [
        {},
        { by: ["tags"] },
        { by: ["sentAt"] },
        { by: ["nothing"] },
        { by: ["status"], sum: ["status"] },
        { by: ["status"], max: ["status"] },
        { day: { of: "status" } },
        { day: { of: "createdAt", utcOffset: 9.5 } },
        { day: { of: "createdAt", utcOffset: 1000 } },
      ];
      for (const options of refused)
        await expect(store.group({}, options as never)).rejects.toThrow(`(on "groupPost")`);
      await expect(store.group({ removedAt: 1 } as never, { by: ["status"] })).rejects.toThrow("can never match");
      await expect(store.latestPer({}, { by: "tags" })).rejects.toThrow(`(on "groupPost")`);
      await expect(store.latestPer({}, { by: "room", at: "status" as never })).rejects.toThrow("not a date");
      await expect(store.latestPer(q.search("hello"), { by: "room" })).rejects.toThrow("q.search()");
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("grouped rows")) describeDriver(kind);
