import { describe, expect, test } from "bun:test";
import { SqliteDialect } from "akanjs/service";
import { FilterWalk } from "./filterWalk";

const adviceOf = (sql: string) => new FilterWalk(sql, () => true).advice()?.line ?? null;
const extract = (path: string) => `json_extract("_doc", '$.${path}')`;
const list = (filter: string, order = `"createdAt" DESC, "id" DESC`) =>
  `SELECT * FROM "memo" WHERE (("removedAt" IS NULL) AND (${filter})) ORDER BY ${order} LIMIT 20 OFFSET ?`;
const count = (filter: string) => `SELECT count(*) as count FROM "memo" WHERE (("removedAt" IS NULL) AND (${filter}))`;

describe("filter walk advice", () => {
  test("puts equality fields first, then the sort", () => {
    expect(adviceOf(list(`${extract("ownerId")} = ?`))).toBe(
      "schema.index({ removedAt: 1, ownerId: 1, createdAt: -1 });",
    );
    expect(adviceOf(count(`${extract("ownerId")} = ? AND ${extract("meta.kind")} IS NULL`))).toBe(
      `schema.index({ removedAt: 1, ownerId: 1, "meta.kind": 1 });`,
    );
  });

  test("keeps a range field where the index can still narrow by it", () => {
    expect(adviceOf(list(`${extract("score")} > ?`))).toBe("schema.index({ removedAt: 1, score: 1 });");
    expect(adviceOf(list(`${extract("score")} > ?`, `${extract("score")} ASC, "id" ASC`))).toBe(
      "schema.index({ removedAt: 1, score: 1 });",
    );
    expect(
      adviceOf(count(`${extract("ownerId")} = ? AND (${extract("score")} >= ? AND ${extract("score")} <= ?)`)),
    ).toBe("schema.index({ removedAt: 1, ownerId: 1, score: 1 });");
    expect(adviceOf(list(`${extract("ownerId")} = ? AND "updatedAt" > ?`))).toBe(
      "schema.index({ removedAt: 1, ownerId: 1, createdAt: -1 });",
    );
  });

  test("says nothing of a range an index already leads, but still names the equality beside it", () => {
    const indexed = (sql: string) =>
      new FilterWalk(
        sql,
        () => true,
        (path) => path === "score",
      ).advice()?.line ?? null;
    const range = `NULLIF(("_doc" #> '{score}'), 'null'::jsonb) >= ?::text::jsonb`;
    const order = `"removedAt" DESC NULLS FIRST, "createdAt" DESC NULLS LAST, "id" DESC NULLS LAST`;
    expect(indexed(list(range, order))).toBeNull();
    expect(indexed(list(`${extract("score")} > ?`))).toBeNull();
    expect(indexed(list(`${extract("score")} > ? AND ${extract("ownerId")} = ?`))).toBe(
      "schema.index({ removedAt: 1, ownerId: 1, createdAt: -1 });",
    );
  });

  test("reads the sort of a look ahead out of the walk inside it", () => {
    const walk = `SELECT * FROM "memo" WHERE "removedAt" IS NULL ORDER BY "createdAt" DESC, "id" DESC LIMIT 512`;
    const filter = `("removedAt" IS NULL) AND (+${extract("score")} >= ? AND ${extract("ownerId")} = ?)`;
    expect(adviceOf(`SELECT 1 FROM (${walk}) AS "walk" WHERE (${filter}) LIMIT 1 OFFSET ?`)).toBe(
      "schema.index({ removedAt: 1, ownerId: 1, createdAt: -1 });",
    );
  });

  test("reads the condition an update by id asks once more", () => {
    const again = `(("removedAt" IS NULL) AND (${extract("ownerId")} = ?))`;
    for (const hidden of [again, `+(${again})`])
      expect(
        adviceOf(`UPDATE "memo" SET "updatedAt" = ? WHERE "id" = (SELECT "id" FROM (…) AS "newest") AND ${hidden}`),
      ).toBe("schema.index({ removedAt: 1, ownerId: 1 });");
  });

  test("advises an IN list for a count only", () => {
    expect(adviceOf(count(`${extract("ownerId")} IN (?, ?)`))).toBe("schema.index({ removedAt: 1, ownerId: 1 });");
    expect(adviceOf(list(`${extract("ownerId")} IN (?, ?)`))).toBeNull();
  });

  test("says nothing without a term an index narrows by", () => {
    expect(adviceOf(list("1 = 1"))).toBeNull();
    expect(adviceOf(count("1 = 1"))).toBeNull();
    expect(adviceOf(count(`${extract("ownerId")} != ?`))).toBeNull();
    expect(adviceOf(count(`${extract("ownerId")} = ? OR ${extract("title")} = ?`))).toBeNull();
    expect(adviceOf(count(`NOT (${extract("ownerId")} = ?)`))).toBeNull();
    expect(adviceOf(count(`${extract("title")} LIKE ? ESCAPE '\\'`))).toBeNull();
    expect(adviceOf(count(`"id" = ? AND ${extract("ownerId")} = ?`))).toBeNull();
  });

  const sqlite = new SqliteDialect();
  const sqliteHas = (path: string) => sqlite.arrayHas(path, "a", { isList: true }).sql;
  const heldWhole = (path: string) => sqlite.arrayHas(path, "a", { isList: true, isIndexed: true }).sql;
  test.each([false, true])(
    "names it for one of several elements asked in one test (SQLite, held whole: %p)",
    (isIndexed) => {
      const oneOf = `(${sqlite.arrayHasAny("tags", ["a", "b", "c"], { isList: true, isIndexed })?.sql})`;
      expect(adviceOf(list(oneOf))).toBe("schema.index({ removedAt: 1, tags: 1, createdAt: -1 });");
      expect(adviceOf(list(`${oneOf} AND ${extract("ownerId")} = ?`))).toBe(
        "schema.index({ removedAt: 1, tags: 1, ownerId: 1, createdAt: -1 });",
      );
      expect(adviceOf(list(`NOT ${oneOf}`))).toBeNull();
    },
  );
  const postgresHas = (path: string) =>
    `(("_doc" #> '{${path}}') @> ?::text::jsonb AND ("_doc" #> '{${path}}') IS NOT NULL)`;
  for (const [dialect, has] of [
    ["SQLite", sqliteHas],
    ["SQLite, held whole", heldWhole],
    ["Postgres", postgresHas],
  ] as const)
    test(`names the index that reaches inside a list (${dialect})`, () => {
      const byTags = "schema.index({ removedAt: 1, tags: 1, createdAt: -1 });";
      expect(adviceOf(list(has("tags")))).toBe(byTags);
      expect(adviceOf(list(`(${has("tags")} OR ${has("tags")})`))).toBe(byTags);
      expect(adviceOf(count(has("tags")))).toBe("schema.index({ removedAt: 1, tags: 1 });");
      expect(adviceOf(list(`${extract("ownerId")} = ? AND ${has("tags")} AND ${has("users")}`))).toBe(
        "schema.index({ removedAt: 1, tags: 1, ownerId: 1, createdAt: -1 });",
      );
      expect(adviceOf(list(`(${has("tags")}) OR (${extract("ownerId")} = ?)`))).toBe(
        `${byTags} schema.index({ removedAt: 1, ownerId: 1, createdAt: -1 });`,
      );
      expect(adviceOf(list(`(${has("tags")}) OR (${extract("title")} LIKE ?)`))).toBeNull();
      expect(adviceOf(list(`NOT (${has("tags")})`))).toBeNull();
      const undeclared = (path: string) => path !== "tags";
      expect(new FilterWalk(list(has("tags")), undeclared).advice()).toBeNull();
    });

  test("says nothing of a list whose index was passed over, but still names the other field", () => {
    const indexed = (sql: string) =>
      new FilterWalk(
        sql,
        () => true,
        (path) => path === "tags",
      ).advice()?.line ?? null;
    expect(indexed(list(sqliteHas("tags")))).toBeNull();
    expect(indexed(list(`${sqliteHas("tags")} AND ${extract("ownerId")} = ?`))).toBe(
      "schema.index({ removedAt: 1, ownerId: 1, createdAt: -1 });",
    );
    expect(indexed(list(`(${sqliteHas("tags")}) OR (${extract("ownerId")} = ?)`))).toBe(
      "schema.index({ removedAt: 1, ownerId: 1, createdAt: -1 });",
    );
  });

  test("never names an undeclared path, which may hold a Map key", () => {
    const sql = count(`${extract("seen.someUserId")} = ?`);
    expect(new FilterWalk(sql, (path) => path === "seen").advice()).toBeNull();
  });

  test("reads the Postgres forms of a field", () => {
    const where = `NULLIF(("_doc" #> '{score}'), 'null'::jsonb) = ?::text::jsonb AND (("_doc" #>> '{meta,kind}') COLLATE "C") = ?`;
    expect(adviceOf(list(where, `"createdAt" DESC NULLS LAST, "id" DESC NULLS LAST`))).toBe(
      `schema.index({ removedAt: 1, score: 1, "meta.kind": 1, createdAt: -1 });`,
    );
  });

  test("finds the walk in SQLite plans", () => {
    expect(FilterWalk.walks(["SEARCH memo USING INDEX memo_removedAt_createdAt (removedAt=?)"], "memo")).toBe(true);
    expect(FilterWalk.walks(["SEARCH memo USING COVERING INDEX memo_a (removedAt=?)"], "memo")).toBe(true);
    expect(FilterWalk.walks(["SEARCH memo USING INDEX memo_a (removedAt=? AND <expr>=?)"], "memo")).toBe(false);
    expect(FilterWalk.walks(["SEARCH other USING INDEX other_a (removedAt=?)"], "memo")).toBe(false);
    const open = ["SEARCH memo USING INDEX memo_open (removedAt=?)"];
    expect([FilterWalk.walks(open, "memo", new Set(["memo_open"])), FilterWalk.walks(open, "memo")]).toEqual([
      false,
      true,
    ]);
  });

  test("finds the read of the rows that leave a field empty in a SQLite plan", () => {
    const leads = new Map([["memo_parent", extract("parentId")]]);
    const adviceBy = (index: string, filter: string, isIndexed = (path: string): boolean => path === "parentId") =>
      new FilterWalk(list(filter), () => true, isIndexed).emptyAdvice(
        [`SEARCH memo USING INDEX ${index} (removedAt=? AND <expr>=?)`],
        "memo",
        leads,
      );
    const top = `${extract("parentId")} IS NULL`;
    const owner = `${extract("ownerId")} = ?`;
    expect(adviceBy("memo_parent", `(${owner}) AND (${top})`)).toEqual({
      fields: ["ownerId"],
      isMost: true,
      line: "schema.index({ removedAt: 1, ownerId: 1, createdAt: -1 });",
    });
    expect(adviceBy("memo_parent", `(${owner}) AND (${extract("parentId")} = ?)`)).toBeNull();
    expect(adviceBy("memo_owner", `(${owner}) AND (${top})`)).toBeNull();
    expect(adviceBy("memo_parent", top)).toBeNull();
    expect(adviceBy("memo_parent", `(${top}) AND (${extract("goneAt")} IS NULL)`)).toBeNull();
    expect(adviceBy("memo_parent", `(${owner}) AND (${top})`, () => true)).toBeNull();
  });

  //? Plan text written after Postgres's EXPLAIN (COSTS OFF) output; no server produced it here.
  test("finds the walk in Postgres plans", () => {
    const walk = [
      "Limit",
      `  ->  Index Scan Backward using "memo_removedAt_createdAt" on memo`,
      `        Index Cond: ("removedAt" IS NULL)`,
      "        Filter: (NULLIF((_doc #> '{ownerId}'::text[]), 'null'::jsonb) = 'x'::jsonb)",
    ];
    expect(FilterWalk.walks(walk, "memo")).toBe(true);
    expect(
      FilterWalk.walks(
        [
          `Bitmap Heap Scan on "statMemo"`,
          `  Recheck Cond: ("removedAt" IS NULL)`,
          "  Filter: (x = 1)",
          `  ->  Bitmap Index Scan on "statMemo_removedAt_createdAt"`,
          `        Index Cond: ("removedAt" IS NULL)`,
        ],
        "statMemo",
      ),
    ).toBe(true);
    expect(FilterWalk.walks(walk.slice(0, 3), "memo")).toBe(false);
    expect(
      FilterWalk.walks(
        [`Index Scan using memo_a on memo`, `  Index Cond: (("removedAt" IS NULL) AND (x = 1))`, "  Filter: (y = 1)"],
        "memo",
      ),
    ).toBe(false);
  });
});
