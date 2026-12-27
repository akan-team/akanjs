import { afterEach, describe, expect, test } from "bun:test";
import { FIELD_META, ID, Int } from "akanjs/base";
import { Logger } from "akanjs/common";
import { ConstantRegistry, via } from "akanjs/constant";
import {
  by,
  createDocumentQueryHelper,
  type DatabaseCls,
  DatabaseRegistry,
  type DocumentQuery,
  DocumentSchema,
  from,
  into,
} from "akanjs/document";
import { type PostgresDatabase, SqlDocumentStore } from "akanjs/service";
import { DeclaredIndexes } from "../../service/predefinedAdaptor/sql/DeclaredIndexes";
import { PostgresDialect } from "../../service/predefinedAdaptor/sql/dialect/postgres";
import { SqliteDialect } from "../../service/predefinedAdaptor/sql/dialect/sqlite";
import { QueryCompiler } from "../../service/predefinedAdaptor/sql/QueryCompiler";
import { queryPlanOf, sentQueries } from "../../service/predefinedAdaptor/sql/sentStatements.fixture";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../test/conformance";
import { sqliteSince } from "../../test/sqliteSince";
import { modelSchemaOf } from "./modelSchema";

const q = createDocumentQueryHelper();
type Sort = Record<string, 1 | -1>;

class BoardInput extends via((f) => ({
  org: f(ID),
  room: f(ID),
  kind: f(String),
  pinned: f(Boolean).optional(),
  order: f(Int).optional(),
  tags: f([String]),
})) {}
class BoardObject extends via(BoardInput, () => ({})) {}
class BoardLight extends via(BoardObject, ["kind"] as const, () => ({})) {}
class BoardFull extends via(BoardObject, BoardLight, () => ({})) {}
class BoardInsight extends via(BoardFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const boardConstant = ConstantRegistry.buildModel(
  "boardConf",
  BoardInput,
  BoardObject,
  BoardFull,
  BoardLight,
  BoardInsight,
  { BoardInput, BoardObject, BoardFull, BoardLight, BoardInsight },
);
class BoardFilter extends from(BoardFull, () => ({
  query: {},
  sort: {
    board: { pinned: -1, order: 1 },
    boardReversed: { pinned: 1, order: -1 },
    roomLatest: { room: 1, createdAt: -1 },
  },
})) {}
class BoardDoc extends by(BoardFull) {}
class BoardModel extends into(BoardDoc, BoardFilter, boardConstant, () => ({})) {}
const boardDatabase = DatabaseRegistry.buildModel(
  "boardConf",
  BoardInput as unknown as DatabaseCls<InstanceType<typeof BoardInput>>,
  BoardDoc,
  BoardModel,
  BoardObject,
  BoardInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  BoardFilter,
);
const compilers = [new SqliteDialect(), new PostgresDialect()].map((dialect) => ({
  dialect,
  compiler: new QueryCompiler(BoardDoc[FIELD_META], dialect, "boardConf", () => null),
}));

const schemaOf = (sort: Record<string, Sort>, declare: (schema: DocumentSchema) => void = () => undefined) => {
  class SortFilter extends from(BoardFull, () => ({ query: {}, sort })) {}
  const model = { _onSchema: declare, _libsOnSchema: () => undefined };
  return modelSchemaOf(boardConstant, { model, filter: SortFilter } as unknown as Parameters<typeof modelSchemaOf>[1]);
};
const writtenOf = (sort: Record<string, Sort>, declare?: (schema: DocumentSchema) => void) =>
  schemaOf(sort, declare).indexes.map(
    ({ fields, directed }) =>
      Object.entries(fields)
        .map(([path, order]) => (directed && order === -1 ? `${path} down` : path))
        .join(", ") + (directed ? " as written" : ""),
  );

describe("the index of a sort that mixes directions", () => {
  test("is written in them from its first key on, once for a sort and its mirror", () => {
    const mirrored = writtenOf({ board: { pinned: -1, order: 1 }, reversed: { pinned: 1, order: -1 } });
    expect(mirrored.filter((written) => written.includes("order"))).toEqual([
      "removedAt, pinned, order down, id down as written",
    ]);
    const each = writtenOf({ mixed: { pinned: -1, order: 1 }, alike: { pinned: -1, order: -1 } });
    expect(each.filter((written) => written.includes("order"))).toEqual([
      "removedAt, pinned, order down, id down as written",
      "removedAt, pinned, order, id",
    ]);
    expect(writtenOf({ byRoom: { room: 1, createdAt: -1 } })).toContain("removedAt, room, createdAt down as written");
  });

  test("is one declared by hand too, where that is written for the sort", () => {
    const byHand = (fields: Sort, sort: Record<string, Sort>, options: { unique?: boolean } = {}) =>
      writtenOf(sort, (schema) => schema.index(fields, options))[0];
    const board = { board: { pinned: -1, order: 1 } } as const;
    const directed = "removedAt, org, pinned, order down, id down as written";
    expect(byHand({ removedAt: 1, org: 1, pinned: -1, order: 1 }, board)).toBe(directed);
    expect(byHand({ removedAt: 1, org: 1, pinned: 1, order: -1, id: -1 }, board)).toBe(directed);
    expect(byHand({ org: -1, pinned: -1, order: 1, kind: -1 }, board)).toBe("org, pinned, order down, kind as written");
    expect(byHand({ org: 1, room: 1, createdAt: -1, id: -1 }, { byRoom: { room: 1, createdAt: -1 } })).toBe(
      "org, room, createdAt down, id down as written",
    );

    expect(byHand({ removedAt: 1, org: 1, pinned: 1, order: 1 }, board)).toBe("removedAt, org, pinned, order");
    expect(byHand({ removedAt: 1, org: 1, pinned: -1, kind: 1, order: 1 }, board)).toBe(
      "removedAt, org, pinned, kind, order",
    );
    expect(byHand({ org: 1, pinned: -1, order: 1 }, board, { unique: true })).toBe("org, pinned, order");
    expect(byHand({ removedAt: 1, tags: 1, pinned: -1, order: 1 }, board)).toBe("removedAt, tags, pinned, order");
    const longer = { ...board, longer: { pinned: -1, order: 1, kind: 1 } } as const;
    expect(byHand({ removedAt: 1, org: 1, pinned: -1, order: 1, kind: 1 }, longer)).toBe(
      "removedAt, org, pinned, order down, kind down, id down as written",
    );
    const alike = { ...board, alike: { pinned: 1, order: 1 } } as const;
    expect(byHand({ removedAt: 1, org: 1, pinned: -1, order: 1 }, alike)).toBe("removedAt, org, pinned, order, id");
  });

  test("leaves the name, the text and the hash of the one beside it that runs one way", async () => {
    for (const { dialect, compiler } of compilers) {
      const read = async (schema: DocumentSchema) =>
        await new DeclaredIndexes({ table: "boardConf", schema, dialect, compiler }).read();
      const alike = { pinned: -1, order: -1 } as const;
      const [before] = await read(new DocumentSchema().index({ removedAt: 1, ...alike, id: -1 }));
      const byFirst = await read(new DocumentSchema().index({ removedAt: 1, pinned: -1, order: 1, id: 1 }));
      for (const sort of [
        { mixed: { pinned: -1, order: 1 }, alike },
        { alike, mixed: { pinned: -1, order: 1 } },
      ] as Record<string, Sort>[]) {
        const indexes = (await read(schemaOf(sort))).filter(({ name }) => name.includes("order"));
        expect(indexes).toHaveLength(2);
        const kept = indexes.find(({ name }) => name === before?.name);
        expect(kept?.create("x", false)).toBe(before?.create("x", false) ?? "");
        expect(kept?.hash).toBe(before?.hash ?? "");
        //? What 4.0.0 recorded where the mixed sort came first: the same ascending index, by the other sort's name.
        expect(kept?.hashes.has(byFirst[0]?.hash ?? "")).toBe(true);
        const directed = indexes.find(({ name }) => name !== before?.name);
        expect(directed?.name).toMatch(/^boardConf_removedAt_pinned_order_id_[0-9a-f]{8}$/);
        expect(directed?.hashes.has(byFirst[0]?.hash ?? "")).toBe(false);
      }
      const [alone] = (await read(schemaOf({ mixed: { pinned: -1, order: 1 } }))).filter(({ name }) =>
        name.includes("order"),
      );
      expect(alone?.name).toBe(before?.name ?? "");
      expect(alone?.hashes.has(byFirst[0]?.hash ?? "")).toBe(false);
    }
  });
});

const rowCount = 3000;
const rows = Array.from({ length: rowCount }, (_, idx) => ({
  org: idx % 20 ? "o0" : "o1",
  room: `r${idx % 60}`,
  kind: idx % 7 ? "chat" : "note",
  tags: [],
  ...(idx % 5 && { pinned: idx % 10 === 1 }),
  ...(idx % 4 && { order: (idx * 7) % 50 }),
}));
//? Before 3.46 SQLite calls the last term alone the right part, as it does several of them.
const isSorted = sqliteSince("3.46.0")
  ? /(?<!Incremental )Sort {2}\(|TEMP B-TREE FOR (?:ORDER BY|RIGHT PART|LAST \d)/
  : /(?<!Incremental )Sort {2}\(|TEMP B-TREE FOR ORDER BY/;

const describeDriver = (kind: SqlDriverKind) => {
  describe(`a list sorted in mixed directions (${kind})`, () => {
    let driver: SqlDriver;
    afterEach(async () => {
      await driver?.close();
    });
    const bootOn = async (at: SqlDriver, schema: DocumentSchema) => {
      const store = new SqlDocumentStore(at.database, boardConstant, boardDatabase, schema, at.dialect);
      await store.ensure();
      return store;
    };
    const open = async (schema = modelSchemaOf(boardConstant, boardDatabase)) => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      const store = await bootOn(driver, schema);
      const ids = (await store.createMany(rows)).map(({ id }) => String(id));
      await driver.database
        .getConnection()
        .execute(
          `UPDATE "boardConf" SET "createdAt" = "made"."at" FROM (SELECT "id" AS "of", 1700000000000 + 60000 * ROW_NUMBER() OVER (ORDER BY "id") AS "at" FROM "boardConf") AS "made" WHERE "id" = "made"."of"`,
        );
      await driver.database.getConnection().execute(kind === "postgres" ? `ANALYZE "boardConf"` : "ANALYZE");
      return { store, ids };
    };
    const inOrder = (ids: string[], sort: Sort, isIn: (row: (typeof rows)[number]) => boolean = () => true) => {
      const valueOf = (idx: number, path: string) => {
        const value = path === "id" ? ids[idx] : (rows[idx] as Record<string, unknown>)[path];
        return typeof value === "boolean" ? Number(value) : (value as string | number | undefined);
      };
      const [last = 1] = Object.values(sort).slice(-1);
      return ids
        .map((_, idx) => idx)
        .filter((idx) => isIn(rows[idx] as (typeof rows)[number]))
        .sort((a, b) => {
          for (const [path, direction] of [...Object.entries(sort), ["id", last] as const]) {
            const [one, other] = [valueOf(a, path), valueOf(b, path)];
            if (one === other) continue;
            if (one === undefined) return -direction;
            if (other === undefined) return direction;
            return one < other ? -direction : direction;
          }
          return 0;
        })
        .map((idx) => String(ids[idx]));
    };
    const planOf = async (run: () => Promise<unknown>) => {
      const sent = await sentQueries(driver, run);
      const read = sent.at(-1);
      if (!read) throw new Error("nothing was sent");
      return await queryPlanOf(driver, read);
    };
    const board = { pinned: -1, order: 1 } as const;
    const reversed = { pinned: 1, order: -1 } as const;

    test("comes off the index forward and backward, rows without a value in their place", async () => {
      const { store, ids } = await open();
      for (const sort of [board, reversed]) {
        const expected = inOrder(ids, sort);
        const page = { sort, limit: 20 };
        expect(await store.findIds({}, page)).toEqual(expected.slice(0, 20));
        expect(await store.findIds({}, { sort, limit: 20, skip: rowCount - 700 })).toEqual(
          expected.slice(rowCount - 700, rowCount - 680),
        );
        const plan = await planOf(() => store.find({}, page));
        expect(plan).toContain("boardConf_removedAt_pinned_order_id");
        expect(plan).not.toMatch(/Sort Key|TEMP B-TREE/);
      }
      await driver.database.getConnection().execute(`DROP INDEX "boardConf_removedAt_pinned_order_id"`);
      for (const sort of [board, reversed])
        expect(await store.findIds({}, { sort, limit: null, skip: null })).toEqual(inOrder(ids, sort));
    });

    test("gives every row once, page after page", async () => {
      const { store, ids } = await open();
      const seen: string[] = [];
      for (let skip = 0; skip < rowCount; skip += 250)
        seen.push(...(await store.findIds({}, { sort: board, limit: 250, skip })).map(String));
      expect(seen).toEqual(inOrder(ids, board));
    });

    test("is read along an index declared for it below a field, beside a list of values that leaves some rows", async () => {
      const schema = schemaOf({ board, reversed }, (declared) =>
        declared.index({ removedAt: 1, org: 1, pinned: -1, order: 1 }).index({ removedAt: 1, kind: 1 }),
      );
      const { store, ids } = await open(schema);
      const query: DocumentQuery = { org: "o0", kind: q.oneOf(["chat", "note"]) };
      for (const sort of [board, reversed]) {
        const page = { sort, limit: 20 };
        expect(await store.findIds(query, page)).toEqual(inOrder(ids, sort, ({ org }) => org === "o0").slice(0, 20));
        const plan = await planOf(() => store.find(query, page));
        expect(plan).toContain("boardConf_removedAt_org_pinned_order_id");
        expect(plan).not.toMatch(isSorted);
      }
      const rare: DocumentQuery = { org: "o1", kind: q.oneOf(["note", "none"]) };
      expect(await store.findIds(rare, { sort: board, limit: 20 })).toEqual(
        inOrder(ids, board, (row) => row.org === "o1" && row.kind === "note").slice(0, 20),
      );
    });

    test("leaves the index of a room's rows by date to the lists and the latest rows that read it", async () => {
      const { store, ids } = await open();
      for (const direction of [1, -1] as const) {
        const page = { sort: { createdAt: direction }, limit: 5 } as const;
        const plan = await planOf(() => store.find({ room: "r7" }, page));
        expect(plan).toContain("boardConf_removedAt_room_createdAt");
        expect(plan).not.toMatch(isSorted);
        expect(await store.findIds({ room: "r7" }, page)).toHaveLength(5);
      }
      const latest = await store.latestPer({}, { by: "room" });
      expect(latest).toHaveLength(60);
      expect(ids).toContain(String(latest[0]?.id));
      const plan = await planOf(() => store.latestPer({}, { by: "room" }));
      expect(plan).toContain("boardConf_removedAt_room_createdAt");
    });

    const earlierSchema = () => {
      const earlier = new DocumentSchema();
      for (const index of modelSchemaOf(boardConstant, boardDatabase).indexes)
        if (!index.directed) earlier.index(index.fields);
        else if ("order" in index.fields) earlier.index({ removedAt: 1, ...board, id: 1 });
        else earlier.index({ removedAt: 1, room: 1, createdAt: -1 });
      return earlier;
    };

    test("has its index replaced by the first start on an earlier release's database, and by no later one", async () => {
      const { ids } = await open(earlierSchema());
      const definitionsNow = async () => {
        const { sql, params } = driver.dialect.indexesOf("boardConf");
        const found = await driver.database
          .getConnection()
          .prepare(sql)
          .all<{ name: string; definition: string }>(...params);
        return new Map(found.map(({ name, definition }) => [name, definition]));
      };
      const before = await definitionsNow();
      const warnings: string[] = [];
      const removeSink = Logger.addSink((entry) => void warnings.push(entry.plainMessage), { minLevel: "warn" });
      const boot = async () => {
        const next = await driver.sibling();
        await bootOn(next, modelSchemaOf(boardConstant, boardDatabase)).finally(() => next.close());
        return warnings.splice(0).sort();
      };
      try {
        expect(await boot()).toEqual([
          expect.stringContaining("Index boardConf_removedAt_pinned_order_id on boardConf changed its descriptor"),
          expect.stringContaining("Index boardConf_removedAt_room_createdAt on boardConf changed its descriptor"),
        ]);
        const after = await definitionsNow();
        expect([...after.keys()].sort()).toEqual([...before.keys()].sort());
        expect(
          [...after]
            .filter(([name, definition]) => before.get(name) !== definition)
            .map(([name]) => name)
            .sort(),
        ).toEqual(["boardConf_removedAt_pinned_order_id", "boardConf_removedAt_room_createdAt"]);
        expect(await boot()).toEqual([]);
        expect(await definitionsNow()).toEqual(after);
      } finally {
        removeSink();
      }
      const store = await bootOn(driver, modelSchemaOf(boardConstant, boardDatabase));
      expect(await store.findIds({}, { sort: board, limit: 20 })).toEqual(inOrder(ids, board).slice(0, 20));
    });

    const room = "boardConf_removedAt_room_createdAt";
    const bootWith = async (schema: DocumentSchema) => {
      const next = await driver.sibling();
      await bootOn(next, schema).finally(() => next.close());
    };
    //? Postgres keeps an option for each column: 2 for one that ascends, 1 for one that descends.
    const isDown = kind === "postgres" ? /"2 2 1"/ : /"createdAt" DESC/;
    const roomIndexes = async () => {
      const { sql, params } = driver.dialect.indexesOf("boardConf");
      const found = await driver.database
        .getConnection()
        .prepare(sql)
        .all<{ name: string; definition: string }>(...params);
      return found
        .filter(({ name }) => name.startsWith(room))
        .map(({ name, definition }) => `${name}${isDown.test(definition) ? " down" : ""}`)
        .sort();
    };

    test("takes the place of the one an earlier release built and was stopped before it recorded", async () => {
      await open(earlierSchema());
      await driver.database.deleteMeta(`index:boardConf:${room}`);
      expect(await roomIndexes()).toEqual([room]);
      await bootWith(modelSchemaOf(boardConstant, boardDatabase));
      expect(await roomIndexes()).toEqual([`${room} down`]);
    });

    test("ends the start as the only one, whichever of two releases built its own beside the other's", async () => {
      await open();
      await driver.database.deleteMeta(`index:boardConf:${room}`);
      await bootWith(earlierSchema());
      expect(await roomIndexes()).toEqual([`${room} down`, expect.stringMatching(/_createdAt_[0-9a-f]{8}$/)]);
      await bootWith(modelSchemaOf(boardConstant, boardDatabase));
      expect(await roomIndexes()).toEqual([`${room} down`]);

      const { compiler } = await bootOn(driver, modelSchemaOf(boardConstant, boardDatabase));
      const declared = await new DeclaredIndexes({
        table: "boardConf",
        schema: modelSchemaOf(boardConstant, boardDatabase),
        dialect: driver.dialect,
        compiler,
      }).read();
      const index = declared.find(({ name }) => name === room);
      const aside = index?.aside ?? "";
      await bootWith(earlierSchema());
      await driver.database.getConnection().execute(index?.create(aside, false) ?? "");
      await driver.database.setMeta(`index:boardConf:${aside}`, index?.hash ?? "");
      expect(await roomIndexes()).toEqual([room, `${aside} down`]);
      await bootWith(modelSchemaOf(boardConstant, boardDatabase));
      expect(await roomIndexes()).toEqual([`${room} down`]);
    });

    test.if(kind === "postgres")(
      "is not taken for the one that an earlier release built while this start waited for it",
      async () => {
        await open();
        await driver.database.getConnection().execute(`DROP INDEX "${room}"`);
        await driver.database.deleteMeta(`index:boardConf:${room}`);
        const { compiler } = await bootOn(await driver.sibling(), new DocumentSchema());
        const schema = earlierSchema();
        const earlier = await new DeclaredIndexes({
          table: "boardConf",
          schema,
          dialect: driver.dialect,
          compiler,
        }).read();
        const create = earlier.find(({ name }) => name === room)?.create(room, false) ?? "";
        let started: Promise<void> | undefined;
        await driver.database.transaction(async () => {
          const holder = driver.database.getConnection();
          await holder.execute(`SELECT pg_advisory_xact_lock(hashtext(current_schema() || 'akan:index:${room}'))`);
          started = bootWith(modelSchemaOf(boardConstant, boardDatabase));
          await Bun.sleep(700);
          await holder.execute(create);
        });
        await started;
        expect(await roomIndexes()).toEqual([`${room} down`]);
      },
      20_000,
    );

    test.if(kind === "postgres")(
      "has each index replaced once by servers that start together",
      async () => {
        await open(earlierSchema());
        const servers = await Promise.all([driver.sibling(), driver.sibling(), driver.sibling()]);
        const built: string[] = [];
        for (const { database } of servers as { database: PostgresDatabase }[]) {
          const build = database.buildIndexConcurrently.bind(database);
          database.buildIndexConcurrently = async ({ create, ...index }) =>
            await build({
              ...index,
              create: (at) => {
                built.push(index.name);
                return create(at);
              },
            });
        }
        let isStarting = true;
        //? A build waits for the writes begun before each of its steps, so these make a small table as slow as a large one.
        const writers = [0, 100].map(async (ms) => {
          await Bun.sleep(ms);
          while (isStarting)
            await driver.database.transaction(async () => {
              await driver.database
                .getConnection()
                .execute(`UPDATE "boardConf" SET "updatedAt" = "updatedAt" WHERE false`);
              await Bun.sleep(200);
            });
        });
        const started = await Promise.allSettled(
          servers.map(async (server) => await bootOn(server, modelSchemaOf(boardConstant, boardDatabase))),
        );
        isStarting = false;
        await Promise.all(writers);
        for (const { close } of servers) await close();
        expect(started.filter(({ status }) => status === "rejected")).toEqual([]);
        expect(built.sort()).toEqual(["boardConf_removedAt_pinned_order_id", "boardConf_removedAt_room_createdAt"]);
      },
      30_000,
    );
  });
};

for (const kind of ConformanceEnv.sqlDrivers("mixed sorts")) describeDriver(kind);
