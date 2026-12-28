import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { readdirSync, readlinkSync } from "node:fs";
import path from "node:path";
import { Logger, type LogRecord } from "akanjs/common";
import { createDocumentQueryHelper, DocumentSchema } from "akanjs/document";
import { StatementFingerprint, StatementProbe } from "akanjs/service";
import { searchConfConstant, searchConfDatabase } from "../../service/predefinedAdaptor/search.conformance.fixture";
import type { SqlDocumentStore } from "../../service/predefinedAdaptor/sql/SqlDocumentStore";
import type { SqliteDatabase } from "../../service/predefinedAdaptor/sql/SqliteDatabase";
import { SqlitePlans } from "../../service/predefinedAdaptor/sql/statementPlans";
import { runTraced, SignalTrace } from "../../signal/trace";
import { ConformanceEnv } from "../../test/conformance";
import { statementMetrics, StatementStat } from "./statementMetrics";
import { openStatementModel, type StatementModel } from "./statementModel.fixture";
import { StatementPlanCheck } from "./statementPlanCheck";

const q = createDocumentQueryHelper();

const linkOf = (fd: string) => {
  try {
    return readlinkSync(`/proc/self/fd/${fd}`);
  } catch {
    return "";
  }
};
const openFilesIn = (folder: string) => {
  const files =
    process.platform === "linux"
      ? readdirSync("/proc/self/fd").map(linkOf)
      : Bun.spawnSync(["lsof", "-Fn", "-p", `${process.pid}`])
          .stdout.toString()
          .split("\n");
  return files.filter((file) => file.includes(folder)).toSorted();
};

describe("dev query-plan check", () => {
  let large: StatementModel;
  const records: LogRecord[] = [];
  let removeSink: () => void;

  const settle = async () => {
    for (let idx = 0; idx < 20; idx++) await Bun.sleep(5);
  };
  const traced = async (endpoint: string, fn: () => Promise<unknown>) => {
    await runTraced(new SignalTrace(endpoint, "query", { mode: "context" }), fn);
    await settle();
  };

  beforeAll(async () => {
    statementMetrics.slowLog.thresholdMs = Number.POSITIVE_INFINITY;
    large = await openStatementModel("sqlite", StatementPlanCheck.minRows + 200);
    removeSink = Logger.addSink(
      (entry) => {
        if (entry.record.name === "QueryPlan") records.push(entry.record);
      },
      { minLevel: "warn" },
    );
  });
  afterEach(() => {
    records.length = 0;
    statementMetrics.reset();
  });
  afterAll(async () => {
    removeSink();
    await large.driver.close();
  });

  test("warns once for a filter no index serves, naming the model call, the endpoint and the plan", async () => {
    statementMetrics.planCheck = new StatementPlanCheck();
    await traced("memoByOwner", async () => {
      for (let idx = 0; idx < 3; idx++) await large.Memo.count({ ownerId: `u${idx}` } as never);
    });
    await traced("memoByOwner", async () => await large.Memo.count({ ownerId: "u9" } as never));

    expect(records).toHaveLength(1);
    const [record] = records;
    expect(record.message).toContain("statMemo.count statement");
    expect(record.message).toContain("sent by query:memoByOwner");
    expect(record.message).toContain(`reads every row of "statMemo"`);
    expect(record.message).toContain("[plan: SCAN statMemo]");
    expect(record.message).toContain("AKAN_QUERY_PLAN_IGNORE");
    expect(record.message).not.toContain("u9");
  });

  test("stays quiet for an indexed filter, an unfiltered count, a migration and an ignored statement", async () => {
    statementMetrics.planCheck = new StatementPlanCheck();
    await traced("memoByTitle", async () => {
      await large.Memo.count({ title: "memo 4" } as never);
      await large.Memo.count({} as never);
    });
    await StatementProbe.unplanned(async () => await large.Memo.count({ ownerId: "u1" } as never));
    await settle();
    expect(records).toEqual([]);

    const ignoredScan = await (async () => {
      statementMetrics.planCheck = null;
      statementMetrics.reset();
      await large.Memo.count({ score: q.gte(5) } as never);
      return statementMetrics.top(50).find((stat) => stat.text.includes("json_extract"))?.fingerprint ?? "";
    })();
    statementMetrics.reset();
    statementMetrics.planCheck = new StatementPlanCheck([ignoredScan]);
    await traced("memoByScore", async () => await large.Memo.count({ score: q.gte(6) } as never));
    expect(records).toEqual([]);
  });

  test("asks for no plan while a search index is filled, which changes the schema once per model at boot", async () => {
    statementMetrics.planCheck = new StatementPlanCheck();
    const explain = spyOn(SqlitePlans.prototype, "explain");
    const driver = await ConformanceEnv.openSqlDriver("sqlite");
    try {
      const database = driver.database as unknown as { getStore: (...args: unknown[]) => SqlDocumentStore };
      await database.getStore(searchConfConstant, searchConfDatabase, new DocumentSchema()).ensure();
      await settle();
      expect(explain).not.toHaveBeenCalled();
    } finally {
      explain.mockRestore();
      await driver.close();
    }
  });

  test("checks each filter of a shared fingerprint, so an unindexed field is found after an indexed one", async () => {
    statementMetrics.planCheck = new StatementPlanCheck();
    await traced("memoByTitle", async () => await large.Memo.count({ title: "memo 5" } as never));
    expect(records).toEqual([]);
    await traced("memoByOwner", async () => await large.Memo.count({ ownerId: "u7" } as never));

    expect(records).toHaveLength(1);
    expect(records[0].message).toContain("sent by query:memoByOwner");
  });

  test("leaves a table under the row threshold alone", async () => {
    const small = await openStatementModel("sqlite", 30);
    try {
      statementMetrics.planCheck = new StatementPlanCheck();
      await traced("smallByOwner", async () => await small.Memo.count({ ownerId: "u1" } as never));
      expect(records).toEqual([]);
    } finally {
      await small.driver.close();
    }
  });

  const sorted = () => new DocumentSchema().index({ removedAt: 1, createdAt: -1 });

  test("reports a walk past removedAt on a small table, and the printed index ends it", async () => {
    const small = await openStatementModel("sqlite", 30, sorted());
    try {
      statementMetrics.planCheck = new StatementPlanCheck();
      await traced("memoByOwner", async () => {
        await small.Memo.find({ ownerId: "secretOwner" } as never)
          .sort({ createdAt: -1 })
          .limit(20);
        await small.Memo.find({} as never)
          .sort({ createdAt: -1 })
          .limit(20);
        await small.Memo.count({} as never);
      });
      expect(records).toHaveLength(1);
      expect(records[0].message).toContain("filter on ownerId");
      expect(records[0].message).toContain("schema.index({ removedAt: 1, ownerId: 1, createdAt: -1 });");
      expect(records[0].message).not.toContain("secretOwner");
    } finally {
      await small.driver.close();
    }

    records.length = 0;
    const indexed = await openStatementModel("sqlite", 30, sorted().index({ removedAt: 1, ownerId: 1, createdAt: -1 }));
    try {
      statementMetrics.reset();
      statementMetrics.planCheck = new StatementPlanCheck();
      await traced("memoByOwner", async () => {
        await indexed.Memo.find({ ownerId: "u1" } as never)
          .sort({ createdAt: -1 })
          .limit(20);
        await indexed.Memo.count({ ownerId: "u1" } as never);
      });
      expect(records).toEqual([]);
    } finally {
      await indexed.driver.close();
    }
  });

  for (const kind of ConformanceEnv.has("list index advice", "postgres")
    ? (["sqlite", "postgres"] as const)
    : (["sqlite"] as const))
    test(`the printed index of a list ends the walk over it, and is not asked for again (${kind})`, async () => {
      const either = q.any({ tags: "t7" } as never, { ownerId: "u7" } as never);
      const filters = [{ tags: "t7" }, { tags: "t7", ownerId: "u7" }, { tags: "all" }, either] as never[];
      const readBy = async (schema: DocumentSchema) => {
        const { driver, Memo } = await openStatementModel(kind, StatementPlanCheck.minRows + 200, schema);
        try {
          records.length = 0;
          statementMetrics.reset();
          statementMetrics.planCheck = new StatementPlanCheck();
          await traced("memoByTag", async () => {
            for (const filter of filters) {
              await Memo.find(filter).sort({ createdAt: -1 }).limit(20);
              await Memo.count(filter);
            }
          });
          return records.map(({ message }) => message);
        } finally {
          await driver.close();
        }
      };
      const found = await readBy(sorted());
      const byTag = "schema.index({ removedAt: 1, tags: 1, createdAt: -1 });";
      const byOwner = "schema.index({ removedAt: 1, ownerId: 1, createdAt: -1 });";
      expect(found.some((message) => / filter on tags(?::| and )/.test(message) && message.includes(byTag))).toBe(true);
      expect(found.some((message) => message.includes(`${byTag} ${byOwner}`))).toBe(true);
      const indexed = sorted()
        .index({ removedAt: 1, tags: 1, createdAt: -1 })
        .index({ removedAt: 1, ownerId: 1, createdAt: -1 });
      expect(await readBy(indexed)).toEqual([]);
    });

  test("says nothing of a range whose index was tried, and names the field no index serves beside it", async () => {
    const ranged = sorted().index({ removedAt: 1, score: 1 });
    const { driver, Memo } = await openStatementModel("sqlite", StatementPlanCheck.minRows + 200, ranged);
    const listed = async (query: object) =>
      await Memo.find(query as never)
        .sort({ createdAt: -1 })
        .limit(20);
    try {
      statementMetrics.reset();
      statementMetrics.planCheck = new StatementPlanCheck();
      await traced("memoScored", async () => {
        await listed({ score: q.lte(-1) });
        await listed({ score: q.lte(30) });
        await listed({ score: q.gte(0) });
        await Memo.find({ score: q.gte(0) } as never).sort({ createdAt: -1 });
      });
      expect(records).toEqual([]);
      await traced("memoScoredByOwner", async () => await listed({ score: q.gte(0), ownerId: "nobody" }));
      expect(records.map(({ message }) => /schema\.index\([^;]+;/.exec(message)?.[0])).toEqual([
        "schema.index({ removedAt: 1, ownerId: 1, createdAt: -1 });",
      ]);
      expect(records[0].message).toContain("filter on ownerId");
    } finally {
      await driver.close();
    }
  });

  describe("a field that most rows leave empty", () => {
    const toldOf = async (
      declare: (schema: DocumentSchema) => DocumentSchema,
      read: (model: StatementModel) => Promise<unknown>,
      { memory = false, fill }: { memory?: boolean; fill?: (store: SqlDocumentStore) => Promise<unknown> } = {},
    ) => {
      const model = await openStatementModel("sqlite", 4_000, declare(sorted()), { memory });
      try {
        statementMetrics.planCheck = null;
        await model.store.updateManyByQuery({ score: q.gte(2_000) }, { ownerId: "busy" });
        await fill?.(model.store);
        await (model.driver.database as SqliteDatabase).analyze();
        statementMetrics.reset();
        statementMetrics.planCheck = new StatementPlanCheck();
        await traced("memoTop", async () => await read(model));
        return records.splice(0).map(({ message }) => message);
      } finally {
        await model.driver.close();
      }
    };
    const told = async (
      declare: (schema: DocumentSchema) => DocumentSchema,
      query: object,
      page?: { createdAt: 1 | -1 },
    ) =>
      await toldOf(declare, async ({ Memo }) =>
        page
          ? await Memo.find(query as never)
              .limit(20)
              .sort(page)
          : await Memo.count(query as never),
      );
    const owner = { removedAt: 1, ownerId: 1, createdAt: 1 } as const;
    const parent = { removedAt: 1, parentId: 1, createdAt: 1 } as const;
    const whole = (schema: DocumentSchema) => schema.index(parent).index(owner);
    const topOf = (ownerId: string) => q.all({ ownerId }, q.empty("parentId"));

    test("is read for a value with its own index: the check names the condition that leaves the empty rows out", async () => {
      for (const page of [undefined, { createdAt: -1 } as const]) {
        const [message, ...others] = await told(whole, topOf("u7"), page);
        expect(others).toEqual([]);
        expect(message).not.toContain("u7");
        expect(message).toContain(
          `passes the rows of "statMemo" that leave parentId empty to filter on ownerId, which has an index of its own`,
        );
        expect(message).toContain(
          `If no read looks for those rows, declare the index on parentId in the _onSchema of "statMemo" with { where: { parentId: q.ne(null) } }`,
        );
        const advised = (schema: DocumentSchema) =>
          schema.index(parent, { where: { parentId: q.ne(null) } }).index(owner);
        expect(await told(advised, topOf("u7"), page)).toEqual([]);
      }
    });

    test("goes unmentioned where the read is a short one, or as long through the other index", async () => {
      expect(await told(whole, topOf("busy"), { createdAt: -1 })).toEqual([]);
      expect(await told(whole, topOf("u7"), { createdAt: 1 })).toEqual([]);
      expect(await told(whole, topOf("busy"))).toEqual([]);
      expect(await told(whole, q.empty("parentId"))).toEqual([]);
      expect(await told(whole, { ownerId: "u7", parentId: "p100" })).toEqual([]);
      const filled = q.all({ ownerId: "u7" }, q.empty("title"));
      expect(await told((schema) => schema.index({ removedAt: 1, title: 1 }).index(owner), filled)).toEqual([]);
    });

    const unled = (schema: DocumentSchema) =>
      schema.index({ parentId: 1, createdAt: 1 }).index({ ownerId: 1, createdAt: 1 });

    test("goes unmentioned where the first rows in no order are enough", async () => {
      const purge = async (limit: number) =>
        await toldOf(unled, async ({ store }) => await store.purgeManyByQuery(topOf("u7"), { limit }));
      expect(await purge(1)).toEqual([]);
      expect(await purge(100)).toHaveLength(1);
    });

    test("goes unmentioned where the index of the value leads to as many removed rows", async () => {
      const countOf = async (fill?: (store: SqlDocumentStore) => Promise<unknown>) =>
        await toldOf(unled, async ({ Memo }) => await Memo.count(topOf("u7") as never), { fill });
      expect(await countOf()).toHaveLength(1);
      const removed = q.all({ ownerId: "busy" }, { score: q.lt(3_900) });
      expect(
        await countOf(async (store) => {
          await store.updateManyByQuery(removed, { ownerId: "u7" });
          await store.removeManyByQuery({ ownerId: "u7", score: q.gte(2_000) });
        }),
      ).toEqual([]);
    });

    test("goes unmentioned where a named sort or a cascade keeps its index whole", async () => {
      const byField: Record<string, string[]> = {};
      for (const field of ["pinId", "threadId"])
        byField[field] = await told(
          (schema) => schema.index({ removedAt: 1, [field]: 1 }).index(owner),
          q.all({ ownerId: "u7" }, q.empty(field)),
        );
      expect(byField).toEqual({ pinId: [], threadId: [] });
    });

    test("is looked at along the two indexes alone, where a LIMIT bounds what is read", async () => {
      const rowsOf = spyOn(SqlitePlans.prototype, "rowsOf");
      const steps: string[] = [];
      try {
        await toldOf(whole, async ({ Memo }) => {
          await Memo.find(topOf("u7") as never)
            .sort({ createdAt: -1 })
            .limit(20);
          await settle();
          const planner = rowsOf.mock.contexts[0] as SqlitePlans;
          for (const [sql] of rowsOf.mock.calls) steps.push(...(await planner.explain(sql)));
        });
        expect(rowsOf).toHaveBeenCalledTimes(3);
      } finally {
        rowsOf.mockRestore();
      }
      const led =
        /^SEARCH statMemo USING (?:COVERING )?INDEX statMemo_removedAt_(\w+)_createdAt \(removedAt=\? AND <expr>=\?\)$/;
      expect(steps.map((step) => led.exec(step)?.[1] ?? step)).toEqual([
        "ownerId",
        "parentId",
        "CO-ROUTINE statMemo",
        "parentId",
        "SCAN statMemo",
      ]);
    });

    test("goes unmentioned in a database held in memory, whose plan is asked of an empty copy", async () => {
      const messages = await toldOf(
        (schema) => schema.index(owner).index(parent),
        async ({ Memo }) =>
          await Memo.find(topOf("u7") as never)
            .sort({ score: 1 })
            .limit(20),
        { memory: true },
      );
      expect(messages.filter((message) => message.includes("leave parentId empty"))).toEqual([]);
    });

    test("costs no other finding where the look fails", async () => {
      const rowsOf = spyOn(SqlitePlans.prototype, "rowsOf").mockRejectedValue(new Error("database is locked"));
      try {
        const [message] = await toldOf(
          whole,
          async ({ Memo }) =>
            await Memo.find(topOf("u7") as never)
              .sort({ score: 1 })
              .limit(20),
        );
        expect(rowsOf).toHaveBeenCalled();
        expect(message).toContain("sorts its result in a temporary table");
      } finally {
        rowsOf.mockRestore();
      }
    });
  });

  for (const kind of ConformanceEnv.sqlDrivers("other values plans"))
    test(`says nothing of values left out whose index was tried (${kind})`, async () => {
      const owned = sorted().index({ removedAt: 1, ownerId: 1 });
      const { driver, store, Memo } = await openStatementModel(kind, StatementPlanCheck.minRows + 200, owned);
      try {
        await store.updateManyByQuery({ ownerId: q.ne("u1") }, { ownerId: "u0" });
        if (kind === "postgres") await driver.database.getConnection().execute(`ANALYZE "statMemo"`);
        statementMetrics.reset();
        statementMetrics.planCheck = new StatementPlanCheck();
        await traced("memoOfOthers", async () => {
          //? With most rows left, Postgres takes no index at all on a table this small.
          for (const value of kind === "postgres" ? ["u0"] : ["u0", "u1", "nobody"]) {
            await Memo.find({ ownerId: q.ne(value) } as never)
              .sort({ createdAt: -1 })
              .limit(20);
            await Memo.findOne({ ownerId: q.notOneOf([value, "none"]) } as never);
          }
        });
        expect(records.map(({ message }) => message)).toEqual([]);
      } finally {
        await driver.close();
      }
    });

  test("names the index that would hold a slow sum, until it is declared", async () => {
    const line = "schema.index({ removedAt: 1, ownerId: 1, title: 1, score: 1 });";
    const heldBy = async (schema: DocumentSchema, thresholdMs: number) => {
      const { driver, store } = await openStatementModel("sqlite", StatementPlanCheck.minRows + 200, schema);
      try {
        records.length = 0;
        statementMetrics.reset();
        statementMetrics.slowLog.thresholdMs = thresholdMs;
        statementMetrics.planCheck = new StatementPlanCheck();
        await traced("memoScores", async () => {
          for (let idx = 0; idx < 2; idx++)
            await store.sum("score", { title: q.ne("memo 3"), ownerId: `u${idx}`, createdAt: q.gte(0) });
          await store.sum("score", { title: q.ne("memo 3"), ownerId: "u1" });
          await store.sum("score", { tags: "t1", ownerId: "u1" });
        });
        return records.map(({ message }) => message);
      } finally {
        statementMetrics.slowLog.thresholdMs = Number.POSITIVE_INFINITY;
        await driver.close();
      }
    };
    const byOwner = () => sorted().index({ removedAt: 1, ownerId: 1 });
    const slow = await heldBy(byOwner(), 0);
    expect(slow.map((message) => /schema\.index\([^;]+;/.exec(message)?.[0])).toEqual([
      "schema.index({ removedAt: 1, ownerId: 1, title: 1, createdAt: 1, score: 1 });",
      line,
    ]);
    expect(slow[1]).toContain('opens the documents of "statMemo" to add up score:');
    expect(await heldBy(byOwner(), Number.POSITIVE_INFINITY)).toEqual([]);
    const held = byOwner().index({ removedAt: 1, ownerId: 1, title: 1, createdAt: 1, score: 1 });
    expect(await heldBy(held, 0)).toEqual([]);
  });

  for (const kind of ConformanceEnv.sqlDrivers("partial index plans"))
    test(`names the ${kind} indexes that hold only some rows`, async () => {
      const unowned = q.empty("ownerId");
      const open = new DocumentSchema().index({ removedAt: 1, createdAt: -1 }, { name: "memo_open", where: unowned });
      const { driver, Memo } = await openStatementModel(kind, 30, open);
      const consider = spyOn(StatementPlanCheck.prototype, "consider");
      try {
        statementMetrics.planCheck = new StatementPlanCheck();
        await traced("memoOpen", async () => {
          await Memo.find(unowned as never).sort({ createdAt: -1 });
        });
        const planner = consider.mock.calls[0]?.[1].planner;
        expect([...((await planner?.partialIndexes?.("statMemo")) ?? [])]).toEqual(["memo_open"]);
        expect(records).toEqual([]);
      } finally {
        consider.mockRestore();
        await driver.close();
      }
    });

  test.skipIf(process.platform === "win32")("a check that outlasts its database leaves the file closed", async () => {
    const { driver, Memo } = await openStatementModel("sqlite", 30);
    const consider = spyOn(StatementPlanCheck.prototype, "consider").mockImplementation(() => undefined);
    statementMetrics.planCheck = new StatementPlanCheck();
    await Memo.count({ ownerId: "u1" } as never);
    const statement = consider.mock.calls[0]?.[1];
    consider.mockRestore();
    const main = await driver.database
      .getConnection()
      .prepare(`SELECT "file" FROM pragma_database_list WHERE "name" = 'main'`)
      .get<{ file: string }>();
    const reopened = await driver.restart();
    try {
      const folder = path.basename(path.dirname(main?.file ?? ""));
      const open = openFilesIn(folder);
      expect(open.length).toBeGreaterThan(0);
      const asked = await Promise.allSettled([
        statement?.planner?.explain(statement.sql, []),
        statement?.planner?.rowsUpTo("statMemo", 1),
        statement?.planner?.partialIndexes?.("statMemo"),
        statement?.planner?.indexLeads?.("statMemo"),
        statement?.planner?.rowsOf?.(`SELECT 1 FROM "statMemo" LIMIT 1`, []),
      ]);
      expect(openFilesIn(folder)).toEqual(open);
      expect(asked.map(({ status }) => status)).toEqual(new Array(5).fill("rejected"));
    } finally {
      await reopened.close();
    }
  });

  test("holds a test run's findings until flush, once per statement", async () => {
    const small = await openStatementModel("sqlite", 30, sorted());
    try {
      const check = new StatementPlanCheck([], { summarizes: true });
      statementMetrics.planCheck = check;
      await traced("memoByOwner", async () => {
        for (let idx = 0; idx < 3; idx++) await small.Memo.count({ ownerId: `u${idx}` } as never);
        await small.Memo.count({ score: q.gte(5) } as never);
      });
      expect(records).toEqual([]);
      await check.flush();
      await check.flush();
      expect(records).toHaveLength(1);
      expect(records[0].message).toContain("2 query plan finding(s)");
      expect(records[0].message).toContain("schema.index({ removedAt: 1, ownerId: 1 });");
      expect(records[0].message).toContain("schema.index({ removedAt: 1, score: 1 });");
    } finally {
      await small.driver.close();
    }
  });

  test("reads a scan and a sort out of SQLite and Postgres plans", () => {
    expect(StatementPlanCheck.findingOf(["SCAN memo", "USE TEMP B-TREE FOR ORDER BY"], "memo")).toEqual({
      scans: "memo",
      sorts: true,
    });
    expect(StatementPlanCheck.findingOf(["SEARCH memo USING INDEX memo_title (<expr>=?)"], "memo")).toEqual({
      scans: null,
      sorts: false,
    });
    expect(
      StatementPlanCheck.findingOf(
        ["Limit", "  ->  Sort", '        ->  Seq Scan on "memo"', "  Filter: (x = 1)"],
        "memo",
      ),
    ).toEqual({ scans: "memo", sorts: true });
    expect(StatementPlanCheck.findingOf(["Index Scan using memo_title on memo"], "memo")).toEqual({
      scans: null,
      sorts: false,
    });
  });

  test("shows a plan line with every quoted value replaced, array literals and paths included", () => {
    const lines = [
      "Index Cond: (id = ANY ('{secretA,secretB}'::text[]))",
      "Filter: (tags && '{secretT}'::text[])",
      "Filter: ((name)::text = 'bob'::text)",
      "Filter: ((_doc #>> '{secretKey}'::text[]) = 'x'::text)",
      "Filter: (json_extract(_doc, '$.secret.path') = 1)",
    ];
    const shown = lines.map((line) => StatementFingerprint.scrub(line));
    expect(shown).toEqual([
      "Index Cond: (id = ANY (?::text[]))",
      "Filter: (tags && ?::text[])",
      "Filter: ((name)::text = ?::text)",
      "Filter: ((_doc #>> ?::text[]) = ?::text)",
      "Filter: (json_extract(_doc, ?) = ?)",
    ]);
    for (const text of shown) expect(text).not.toMatch(/secret|bob/);
  });

  test("logs a Postgres plan with its array and text values replaced", async () => {
    const plan = [
      "Seq Scan on memo",
      "  Filter: (id = ANY ('{secretA,secretB}'::text[]))",
      "  Filter: (tags && '{secretT}'::text[])",
    ];
    const planner = {
      explain: async () => plan,
      rowsUpTo: async () => StatementPlanCheck.minRows,
      isModelTable: () => true,
    };
    const statement = { ...StatementProbe.fixed(`SELECT "id" FROM "memo" WHERE "id" = ANY(?)`), planner };
    const stat = new StatementStat(statement.shape);
    const series = stat.siteOf(StatementProbe.siteOf("memo", "list"));
    new StatementPlanCheck().consider(stat, statement, [["secretA", "secretB"]], undefined, series, undefined);
    await settle();

    expect(records).toHaveLength(1);
    expect(records[0].message).toContain("ANY (?::text[])");
    expect(records[0].message).not.toContain("secret");
  });

  test("runs in local dev and in signal tests, and AKAN_QUERY_PLAN_IGNORE=all turns it off", () => {
    const saved = { env: process.env.AKAN_PUBLIC_ENV, ignore: process.env.AKAN_QUERY_PLAN_IGNORE };
    try {
      process.env.AKAN_PUBLIC_ENV = "local";
      expect(StatementPlanCheck.fromEnv()).toBeInstanceOf(StatementPlanCheck);
      process.env.AKAN_QUERY_PLAN_IGNORE = "all";
      expect(StatementPlanCheck.fromEnv()).toBeNull();
      process.env.AKAN_PUBLIC_ENV = "main";
      delete process.env.AKAN_QUERY_PLAN_IGNORE;
      expect(StatementPlanCheck.fromEnv()).toBeNull();
      process.env.AKAN_TEST_SIGNAL = "1";
      expect(StatementPlanCheck.fromEnv()).toBeInstanceOf(StatementPlanCheck);
    } finally {
      delete process.env.AKAN_TEST_SIGNAL;
      for (const [key, value] of [
        ["AKAN_PUBLIC_ENV", saved.env],
        ["AKAN_QUERY_PLAN_IGNORE", saved.ignore],
      ] as const)
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    }
  });
});
