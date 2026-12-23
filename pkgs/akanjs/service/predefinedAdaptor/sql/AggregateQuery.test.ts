import { describe, expect, test } from "bun:test";
import { FIELD_META, Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import { by, createDocumentQueryHelper, type DocumentQuery } from "akanjs/document";
import { AggregateQuery } from "./AggregateQuery";
import { SqliteDialect } from "./dialect/sqlite";
import { QueryCompiler } from "./QueryCompiler";
import { QueryScope } from "./QueryScope";

const q = createDocumentQueryHelper();

class TallyInput extends via((f) => ({ status: f(String), score: f(Int, { default: 0 }) })) {}
class TallyObject extends via(TallyInput, () => ({})) {}
class TallyLight extends via(TallyObject, ["status"] as const, () => ({})) {}
class TallyFull extends via(TallyObject, TallyLight, () => ({})) {}
class TallyInsight extends via(TallyFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
ConstantRegistry.buildModel("tally", TallyInput, TallyObject, TallyFull, TallyLight, TallyInsight, {
  TallyInput,
  TallyObject,
  TallyFull,
  TallyLight,
  TallyInsight,
});
class TallyDoc extends by(TallyFull) {}

describe("AggregateQuery", () => {
  const dialect = new SqliteDialect();
  const compiler = new QueryCompiler(TallyDoc[FIELD_META], dialect, "tally", () => null);
  const aggregates = new AggregateQuery(
    "tally",
    dialect,
    compiler,
    new QueryScope({ table: "tally", compiler, dialect }),
  );
  const recent = q.raw(`"createdAt" > (unixepoch() - 60) * 1000`);
  const asked = (query?: DocumentQuery) => [
    aggregates.count(query, {}).isSteady,
    aggregates.sum("score", query).isSteady,
    aggregates.insight([{}, { sum: "score" }], query).isSteady,
  ];

  test("an answer holds until something is written", () => {
    for (const query of [undefined, { status: "open" }, { id: q.oneOf(["a", "b"]) }, q.any({ score: 1 }, { score: 2 })])
      expect(asked(query)).toEqual([true, true, true]);
  });

  test("an answer over raw SQL, which may read the clock, does not", () => {
    for (const query of [recent, q.all({ status: "open" }, recent), q.any({ status: "open" }, q.not(recent))])
      expect(asked(query)).toEqual([false, false, false]);
    expect(aggregates.insight([{}, { condition: recent }], {}).isSteady).toBe(false);
    expect(aggregates.insight([{ sum: "score" }, { condition: recent }], {}).isSteady).toBe(false);
  });
});
