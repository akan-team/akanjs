import { Database } from "bun:sqlite";
import { ConformanceEnv } from "../../../test/conformance";

/**
 * `bun service/predefinedAdaptor/sql/arrayFilter.bench.ts [rows]`: `{ users: id }` on SQLite as it is compiled today,
 * and through a table of the values kept by triggers, as `docs/design/sqlite-array-index.md` proposes.
 */
const rows = Number(process.argv[2] ?? 1_000_000);
const { dir, remove } = await ConformanceEnv.tempDir("akan-array");
const db = new Database(`${dir}/array.db`, { create: true });
for (const pragma of ["journal_mode = WAL", "synchronous = NORMAL"]) db.run(`PRAGMA ${pragma}`);
db.run(
  `CREATE TABLE "t" ("id" TEXT PRIMARY KEY NOT NULL, "createdAt" INTEGER NOT NULL, "removedAt" INTEGER, "_doc" TEXT NOT NULL)`,
);
db.run(`CREATE INDEX "t_removed" ON "t" ("removedAt", "createdAt", "id")`);

let seed = 7;
const random = (below: number) => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return Math.floor((seed / 0x7fffffff) * below);
};
const idOf = (row: number) => row.toString(16).padStart(24, "0");
const docOf = (row: number) =>
  JSON.stringify({
    title: `row ${row}`,
    text: "x".repeat(300),
    users: Array.from({ length: 4 }, () => `u${random(100_000)}`),
    tags: [`t${random(1000)}`, "all"],
  });
const insert = db.query(`INSERT INTO "t" VALUES (?, ?, NULL, ?)`);
const update = db.query(`UPDATE "t" SET "_doc" = json_set("_doc", '$.title', ?) WHERE "id" = ?`);
const fill = db.transaction((from: number, count: number) => {
  for (let row = from; row < from + count; row++) insert.run(idOf(row), row, docOf(row));
});
const timed = (work: () => unknown, times = 5) => {
  const taken = Array.from({ length: times }, () => {
    const from = performance.now();
    work();
    return performance.now() - from;
  }).sort((a, b) => a - b);
  return `${taken[times >> 1]?.toFixed(2)} ms`;
};
const size = () => `${Math.round((db.query("PRAGMA page_count").get() as { page_count: number }).page_count / 244)} MB`;

const measure = (how: string, holds: (field: string) => string, next: number) => {
  console.info(`${how}, ${size()}`);
  for (const [name, field, value] of [
    ["a user of about 40 rows", "users", "u77"],
    ["a user of none", "users", "nobody"],
    ["a tag of one row in 1000", "tags", "t77"],
    ["a tag of every row", "tags", "all"],
  ] as const) {
    const where = `"removedAt" IS NULL AND ${holds(field)}`;
    const page = db.query(`SELECT * FROM "t" WHERE ${where} ORDER BY "createdAt" DESC, "id" DESC LIMIT 20`);
    const count = db.query(`SELECT count(*) FROM "t" WHERE ${where}`);
    console.info(`  ${name}: page ${timed(() => page.all(value))}, count ${timed(() => count.get(value), 3)}`);
  }
  let row = next;
  const inserts = timed(() => {
    for (let i = 0; i < 1000; i++) insert.run(idOf(row), row, docOf(row++));
  });
  const updates = timed(() => {
    for (let i = 0; i < 1000; i++) update.run(`new ${i}`, idOf(random(rows)));
  });
  console.info(`  1000 inserts ${inserts}, 1000 updates of another field ${updates}`);
};

fill(0, rows);
measure(
  "json_each",
  (field) => `EXISTS (SELECT 1 FROM json_each(json_extract("_doc", '$.${field}')) WHERE json_each.value = ?)`,
  rows,
);
for (const field of ["users", "tags"]) {
  const side = `"t__${field}"`;
  const put = (from: string) =>
    `INSERT OR IGNORE INTO ${side} SELECT e.value, ${from}."id" FROM json_each(${from}."_doc", '$.${field}') e WHERE e.value IS NOT NULL;`;
  const cut = `DELETE FROM ${side} WHERE "id" = old."id" AND "value" IN (SELECT value FROM json_each(old."_doc", '$.${field}'));`;
  const from = performance.now();
  db.run(`CREATE TABLE ${side} ("value", "id" TEXT NOT NULL, PRIMARY KEY ("value", "id")) WITHOUT ROWID`);
  db.run(
    `INSERT OR IGNORE INTO ${side} SELECT e.value, t."id" FROM "t" t, json_each(t."_doc", '$.${field}') e WHERE e.value IS NOT NULL ORDER BY 1, 2`,
  );
  db.run(`CREATE TRIGGER "t__${field}_i" AFTER INSERT ON "t" BEGIN ${put("new")} END`);
  db.run(`CREATE TRIGGER "t__${field}_d" AFTER DELETE ON "t" BEGIN ${cut} END`);
  db.run(
    `CREATE TRIGGER "t__${field}_u" AFTER UPDATE OF "_doc" ON "t" WHEN old."_doc" -> '$.${field}' IS NOT new."_doc" -> '$.${field}' BEGIN ${cut} ${put("new")} END`,
  );
  console.info(`table of ${field} filled in ${Math.round(performance.now() - from)} ms`);
}
const throughTable = (field: string) => `"id" IN (SELECT "id" FROM "t__${field}" WHERE "value" = ?)`;
measure("table of values, no statistics", throughTable, rows + 5000);
db.run("ANALYZE");
measure("table of values, with statistics", throughTable, rows + 10_000);
db.close();
await remove();
