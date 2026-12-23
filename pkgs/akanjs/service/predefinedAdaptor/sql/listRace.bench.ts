import { ID, Int } from "akanjs/base";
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
} from "akanjs/document";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../../test/conformance";
import { QueryScope } from "./QueryScope";
import { SqlDocumentStore } from "./SqlDocumentStore";
import type { FindManyOptions } from "./types";

class BenchTaskInput extends via((f) => ({
  owner: f(ID),
  status: f(String),
  phase: f(String),
  startAt: f(Int),
  nextAt: f(Int),
  untilAt: f(Int),
  expireAt: f(Int),
  dueAt: f(Int),
  text: f(String),
})) {}
class BenchTaskObject extends via(BenchTaskInput, () => ({})) {}
class BenchTaskLight extends via(BenchTaskObject, ["owner"] as const, () => ({})) {}
class BenchTaskFull extends via(BenchTaskObject, BenchTaskLight, () => ({})) {}
class BenchTaskInsight extends via(BenchTaskFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const constant = ConstantRegistry.buildModel(
  "benchTask",
  BenchTaskInput,
  BenchTaskObject,
  BenchTaskFull,
  BenchTaskLight,
  BenchTaskInsight,
  { BenchTaskInput, BenchTaskObject, BenchTaskFull, BenchTaskLight, BenchTaskInsight },
);
class BenchTaskFilter extends from(BenchTaskFull, () => ({ query: {}, sort: {} })) {}
class BenchTaskDoc extends by(BenchTaskFull) {}
class BenchTaskModel extends into(BenchTaskDoc, BenchTaskFilter, constant, () => ({})) {}
const database = DatabaseRegistry.buildModel(
  "benchTask",
  BenchTaskInput as unknown as DatabaseCls<InstanceType<typeof BenchTaskInput>>,
  BenchTaskDoc,
  BenchTaskModel,
  BenchTaskObject,
  BenchTaskInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  BenchTaskFilter,
);
const schema = new DocumentSchema()
  .index({ removedAt: 1, createdAt: -1 })
  .index({ removedAt: 1, startAt: -1, id: -1 })
  .index({ removedAt: 1, nextAt: 1 })
  .index({ removedAt: 1, untilAt: 1 })
  .index({ removedAt: 1, expireAt: 1 })
  .index({ removedAt: 1, phase: 1 })
  .index({ removedAt: 1, owner: 1, createdAt: -1 })
  .index({ removedAt: 1, dueAt: 1 }, { where: { status: "active" } });

const text = "x".repeat(300);
const shuffled = (idx: number, rows: number, by: bigint) => Number((BigInt(idx) * by) % BigInt(rows));
const phaseOf = (at: number, rows: number) =>
  at < 20 ? "rare" : at < 1020 ? "some" : at < rows / 2 ? "most" : `other${at % 50}`;

const fill = async (driver: SqlDriver, rows: number) => {
  const row = `(?, ?, ?, ?, ?)`;
  for (let at = 0; at < rows; at += 1000)
    await driver.database.transaction(async () => {
      const values = Array.from({ length: Math.min(1000, rows - at) }, (_, offset) => {
        const idx = at + offset;
        const doc = {
          owner: `u${idx % 1000}`,
          status: idx % 2 ? "active" : "idle",
          phase: phaseOf(shuffled(idx, rows, 7919n), rows),
          startAt: idx,
          nextAt: shuffled(idx, rows, 7919n),
          untilAt: shuffled(idx, rows, 104729n),
          expireAt: idx,
          dueAt: shuffled(idx, rows, 7919n),
          text,
        };
        return [idx.toString(16).padStart(24, "0"), idx, idx, idx % 10 ? null : idx, JSON.stringify(doc)];
      });
      await driver.database
        .getConnection()
        .prepare(
          `INSERT INTO "benchTask" ("id", "createdAt", "updatedAt", "removedAt", "_doc") VALUES ${values.map(() => row).join(", ")}`,
        )
        .run(...values.flat());
    });
};

const median = async (run: () => Promise<unknown>) => {
  const times: number[] = [];
  const until = performance.now() + 1500;
  while (times.length < 3 || (times.length < 41 && performance.now() < until)) {
    const from = performance.now();
    await run();
    times.push(performance.now() - from);
    if (times[0] > 3000) break;
  }
  return times.sort((a, b) => a - b)[times.length >> 1];
};
const shown = (ms: number) => ms.toFixed(ms < 10 ? 3 : 0).padStart(8);

const kind = (process.argv[2] ?? "sqlite") as SqlDriverKind;
const sizes = (process.argv[3] ?? "10000,200000").split(",").map(Number);
const only = process.argv[4];
const raceOf = QueryScope.prototype.raceOf;
for (const rows of sizes) {
  const driver = await ConformanceEnv.openSqlDriver(kind);
  const store = new SqlDocumentStore(driver.database, constant, database, schema, driver.dialect);
  await store.ensure();
  await fill(driver, rows);
  if ("analyze" in driver.database) await driver.database.analyze();
  else await driver.database.getConnection().execute(`VACUUM ANALYZE "benchTask"`);
  const page: FindManyOptions = { sort: { startAt: -1 }, limit: 20 };
  const matches = [0, 20, 1000, rows / 2, rows];
  const upTo = (path: string) => (found: number) => ({ [path]: q.lte(found - 1) }) as DocumentQuery;
  const phases = [["none"], ["rare"], ["rare", "some"], ["rare", "some", "most"]].map((some) => [...some, "nothing"]);
  const phasesOf = (found: number) =>
    phases[matches.indexOf(found)] ?? [...phases[3], ...Array.from({ length: 50 }, (_, idx) => `other${idx}`)];
  const cases: Record<string, (found: number) => Promise<unknown>> = {
    "range, first 20": (found) => store.find(q.all(upTo("nextAt")(found), { status: q.ne("held") }), page),
    "range, findOne": (found) => store.findOne(upTo("nextAt")(found)),
    "range, exists": (found) => store.exists(upTo("nextAt")(found)),
    "range, 20 from 5,000th": (found) => store.find(upTo("nextAt")(found), { ...page, skip: 5000 }),
    "range, first 500": (found) => store.find(upTo("nextAt")(found), { ...page, limit: 500 }),
    "range, every id": (found) => store.findIds(upTo("nextAt")(found), { sort: page.sort }),
    // A fraction of its own each time, or the count is answered from the one before it.
    "range, count": (found) => store.count({ nextAt: q.lte(found - 1 + Math.random() / 2), status: q.ne("held") }),
    "count, table read": (found) =>
      store.count(
        q.all(
          q.raw(`COALESCE(${store.compiler.fieldExpr("nextAt")}) <= ?${kind === "postgres" ? "::text::jsonb" : ""}`, [
            found - 1 + Math.random() / 2,
          ]),
          { status: q.ne("held") },
        ),
      ),
    "oldest expired": (found) => store.find(upTo("expireAt")(found), page),
    "oldest, between": (found) => store.find({ expireAt: q.between(0, found - 1) }, page),
    "two ranges": (found) => store.find({ nextAt: q.lte(found - 1), untilAt: q.lte(rows / 2) }, page),
    "list of values": (found) => store.find({ phase: q.oneOf(phasesOf(found)) }, page),
    "200 values": (found) =>
      store.find({ phase: q.oneOf([...phasesOf(found), ...Array.from({ length: 150 }, (_, idx) => `z${idx}`)]) }, page),
    "partial index": (found) => store.find({ status: "active", dueAt: q.lte(found - 1) }, page),
    "one owner's range": (found) => store.find({ owner: "u7", nextAt: q.lte(found - 1) }, page),
    "one owner alone": () => store.find({ owner: "u7" }, page),
    updateOne: (found) => store.updateOneByQuery(upTo("nextAt")(found), { text }, { touch: false }),
  };
  console.info(`${rows} rows (${kind})`.padEnd(26), "", ...matches.map((found) => String(found).padStart(8)));
  for (const [name, run] of Object.entries(cases)) {
    if (only && !name.includes(only)) continue;
    for (const side of ["before", "after"]) {
      QueryScope.prototype.raceOf = side === "before" ? () => null : raceOf;
      const line: string[] = [];
      for (const found of matches) line.push(shown(await median(() => run(found))));
      console.info(name.padEnd(26), side.padEnd(6), ...line);
    }
  }
  await driver.close();
}
process.exit(0);
