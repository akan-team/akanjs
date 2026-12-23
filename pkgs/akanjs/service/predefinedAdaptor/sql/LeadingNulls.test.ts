import { describe, expect, test } from "bun:test";
import { FIELD_META, ID, Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import { by, createDocumentQueryHelper, type DocumentQuery, DocumentSchema } from "akanjs/document";
import { PostgresDialect } from "./dialect/postgres";
import { LeadingNulls } from "./LeadingNulls";
import { QueryCompiler } from "./QueryCompiler";

const q = createDocumentQueryHelper();

class LeadInput extends via((f) => ({
  status: f(String),
  ownerId: f(ID).optional(),
  score: f(Int, { default: 0 }),
  tags: f([String]),
})) {}
class LeadObject extends via(LeadInput, () => ({})) {}
class LeadLight extends via(LeadObject, ["status"] as const, () => ({})) {}
class LeadFull extends via(LeadObject, LeadLight, () => ({})) {}
class LeadInsight extends via(LeadFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
ConstantRegistry.buildModel("lead", LeadInput, LeadObject, LeadFull, LeadLight, LeadInsight, {
  LeadInput,
  LeadObject,
  LeadFull,
  LeadLight,
  LeadInsight,
});
class LeadDoc extends by(LeadFull) {}

const compiler = new QueryCompiler(LeadDoc[FIELD_META], new PostgresDialect(), "lead", () => null);
const latest = { createdAt: -1 } as const;

describe("LeadingNulls", () => {
  const schema = new DocumentSchema()
    .index({ createdAt: -1 })
    .index({ removedAt: 1, createdAt: -1 })
    .index({ removedAt: 1, status: 1, createdAt: -1 })
    .index({ removedAt: 1, ownerId: 1, score: 1, createdAt: -1 })
    .index({ removedAt: 1, updatedAt: -1 }, { where: { status: "open" } });
  const leadingNulls = new LeadingNulls(schema, compiler);
  const served: [name: string, query: DocumentQuery | undefined, sort: Record<string, 1 | -1>, lead: string[]][] = [
    ["live rows, latest first", undefined, latest, ["removedAt"]],
    ["live rows, oldest first", {}, { createdAt: 1 }, ["removedAt"]],
    ["a sort that settles its own ties", {}, { createdAt: -1, id: -1 }, ["removedAt"]],
    ["a time range on the sorted column", { createdAt: { gte: 5, lt: 9 } }, latest, ["removedAt"]],
    ["a field held at one value", { status: "open" }, latest, ["removedAt"]],
    ["a list of one value", { status: q.oneOf(["open"]) }, latest, ["removedAt"]],
    ["the same, combined", q.all({ status: "open" }, { createdAt: q.gte(5) }), latest, ["removedAt"]],
    ["two sort keys in one direction", { ownerId: "u1" }, { score: -1, createdAt: -1 }, ["removedAt"]],
    ["a field held at null", { ownerId: null, score: 3 }, latest, ["removedAt", "ownerId"]],
    ["an empty field", q.all(q.empty("ownerId"), { score: 3 }), latest, ["removedAt", "ownerId"]],
  ];
  const unserved: [name: string, query: DocumentQuery, sort: Record<string, 1 | -1>][] = [
    ["a condition no index holds", { status: "open", score: 3 }, latest],
    ["a list of values ahead of the sort", { status: q.oneOf(["open", "done"]) }, latest],
    ["a list of null alone", { ownerId: "u1", score: q.oneOf([null]) }, latest],
    ["a range ahead of the sort", { ownerId: "u1", score: { gt: 3 } }, latest],
    ["a sort no index holds", {}, { score: -1 }],
    ["two directions", { ownerId: "u1" }, { score: 1, createdAt: -1 }],
    ["an index over some rows alone", {}, { updatedAt: -1 }],
    ["the primary key", {}, { id: -1 }],
    ["either of two", q.any({ status: "open" }, { status: "done" }), latest],
    ["not one", q.not({ status: "open" }), latest],
    ["raw SQL", q.raw(`"createdAt" > 5`), latest],
    ["a value it excludes", { status: q.ne("open") }, latest],
    ["a key that is absent", q.all(q.missing("ownerId"), { score: 3 }), latest],
    ["an array's member", { tags: "news" }, latest],
    ["a declared string against a number", { status: 5 }, latest],
  ];
  for (const [name, query, sort, lead] of served)
    test(`leads with the null columns for ${name}`, () => {
      expect(leadingNulls.of(query, sort)).toEqual(lead);
    });
  test("splits a list of values into one query for each, the other conditions kept", () => {
    const scored = { score: q.oneOf([3, 4, 3]) };
    expect(leadingNulls.eachValueOf(q.all({ ownerId: null }, scored), latest)).toEqual({
      lead: ["removedAt", "ownerId"],
      queries: [q.all({ ownerId: null }, { score: q.eq(3) }), q.all({ ownerId: null }, { score: q.eq(4) })],
    });
  });
  const whole: [name: string, query: DocumentQuery | undefined, sort: Record<string, 1 | -1>][] = [
    ["a page in order as it is", { status: "open" }, latest],
    ["no condition", undefined, latest],
    ["a list of one value", { status: q.oneOf(["open"]) }, latest],
    ["a list with a null in it", { status: q.oneOf(["open", null]) }, latest],
    ["two lists", { ownerId: q.oneOf(["u1", "u2"]), score: q.oneOf([1, 2]) }, latest],
    ["a list beside a condition no index holds", { status: q.oneOf(["open", "done"]), score: 3 }, latest],
    ["a list under either", q.any({ status: q.oneOf(["open", "done"]) }, { status: "new" }), latest],
    ["a list on a field no index holds before the sort", { score: q.oneOf([1, 2]) }, latest],
    ["an array's members", { tags: q.oneOf(["a", "b"]) }, latest],
  ];
  for (const [name, query, sort] of whole)
    test(`leaves in one query ${name}`, () => {
      expect(leadingNulls.eachValueOf(query, sort)).toBeNull();
    });
  for (const [name, query, sort] of unserved)
    test(`leaves the sort as it is for ${name}`, () => {
      expect(leadingNulls.of(query, sort)).toEqual([]);
    });
});
