import { describe, expect, test } from "bun:test";
import { Any, type Cls, type Dayjs, dayjs, enumOf, Float, ID, Int } from "akanjs/base";

import { ConstantRegistry, InputParser, InvalidInputError, RequestValue, via } from ".";

class InputParserTestStatus extends enumOf("inputParserTestStatus", ["draft", "active"] as const) {}

const InputParserTestPoint = via((f) => ({
  x: f(Int),
  z: f(Int, { default: 5 }),
  label: f(String).optional(),
}));
ConstantRegistry.buildScalar("inputParserTestPoint", InputParserTestPoint, { InputParserTestPoint });

const InputParserTestTargetInput = via((f) => ({ title: f(String) }));
const InputParserTestTargetObject = via(InputParserTestTargetInput, () => ({}));
const InputParserTestTargetLight = via(InputParserTestTargetObject, ["title"] as const, () => ({}));
const InputParserTestTargetFull = via(InputParserTestTargetObject, InputParserTestTargetLight, () => ({}));
const InputParserTestTargetInsight = via(InputParserTestTargetFull, (f) => ({
  total: f(Int, { default: 0, accumulate: {} }),
}));
ConstantRegistry.buildModel(
  "inputParserTestTarget",
  InputParserTestTargetInput,
  InputParserTestTargetObject,
  InputParserTestTargetFull,
  InputParserTestTargetLight,
  InputParserTestTargetInsight,
  {
    InputParserTestTargetInput,
    InputParserTestTargetObject,
    InputParserTestTargetFull,
    InputParserTestTargetLight,
    InputParserTestTargetInsight,
  },
);

const InputParserTestInput = via((f) => ({
  name: f(String),
  count: f(Int, { default: 0, max: 3 }),
  status: f(InputParserTestStatus),
  at: f(Date),
  target: f(InputParserTestTargetFull),
  tags: f([String]),
  prices: f(Map, { of: Int }),
  point: f(InputParserTestPoint),
  memo: f(String, { maxlength: 8 }).optional(),
  extra: f(Any).optional(),
}));
const InputParserTestObject = via(InputParserTestInput, () => ({}));
const InputParserTestLight = via(InputParserTestObject, ["name"] as const, () => ({}));
const InputParserTestFull = via(InputParserTestObject, InputParserTestLight, () => ({}));
const InputParserTestInsight = via(InputParserTestFull, (f) => ({ total: f(Int, { default: 0, accumulate: {} }) }));
ConstantRegistry.buildModel(
  "inputParserTestItem",
  InputParserTestInput,
  InputParserTestObject,
  InputParserTestFull,
  InputParserTestLight,
  InputParserTestInsight,
  { InputParserTestInput, InputParserTestObject, InputParserTestFull, InputParserTestLight, InputParserTestInsight },
);

const InputParserTestLimited = via((f) => ({
  rating: f(Int, { min: 1, max: 5 }),
  ratio: f(Float, { max: 1 }).optional(),
  nickname: f(String, { minlength: 2, maxlength: 4 }).optional(),
  email: f(String, { type: "email" }).optional(),
  site: f(String, { type: "url" }).optional(),
  tags: f([String], { minlength: 1, maxlength: 2 }).optional(),
  scores: f([Int], { max: 10 }).optional(),
}));
ConstantRegistry.buildScalar("inputParserTestLimited", InputParserTestLimited, { InputParserTestLimited });

const targetId = "65f0a1b2c3d4e5f6a7b8c9d0";
const body = (patch: Record<string, unknown> = {}) => ({
  name: "kit",
  status: "draft",
  at: "2026-10-16T00:00:00.000Z",
  target: targetId,
  tags: ["a"],
  prices: { KRW: 1000 },
  point: { x: 1 },
  ...patch,
});
const parse = (value: unknown) => InputParser.parse(InputParserTestInput, 0, value, { key: "data" });
const refusal = (value: unknown, run: (value: unknown) => unknown = parse) => {
  try {
    run(value);
  } catch (error) {
    if (error instanceof InvalidInputError) return { path: error.path, expected: error.expected };
    throw error;
  }
  throw new Error("parsed");
};

describe("InputParser", () => {
  test("parses a model input to its declared types, drops unknown keys and leaves defaulted fields absent", () => {
    const parsed = parse(body({ role: "admin", removedAt: null })) as Record<string, unknown>;

    expect(Object.keys(parsed).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))).toEqual([
      "at",
      "name",
      "point",
      "prices",
      "status",
      "tags",
      "target",
    ]);
    expect(dayjs.isDayjs(parsed.at)).toBe(true);
    expect(parsed.target).toBe(targetId);
    expect(parsed.point).toEqual({ x: 1, z: 5, label: null });
  });

  test("refuses a value of the wrong JSON type, naming its path and what it takes", () => {
    expect(refusal("kit")).toEqual({ path: "data", expected: "object" });
    expect(refusal([body()])).toEqual({ path: "data", expected: "object" });
    expect(refusal(body({ count: "3" }))).toEqual({ path: "data.count", expected: "Int" });
    expect(refusal(body({ count: 1.5 }))).toEqual({ path: "data.count", expected: "Int" });
    expect(refusal(body({ name: 3 }))).toEqual({ path: "data.name", expected: "String" });
    expect(refusal(body({ status: "gone" }))).toEqual({ path: "data.status", expected: "one of draft, active" });
    expect(refusal(body({ at: "soon" }))).toEqual({ path: "data.at", expected: "Date" });
    expect(refusal(body({ target: "abc" }))).toEqual({ path: "data.target", expected: "ID" });
    expect(refusal(body({ target: { id: targetId } }))).toEqual({ path: "data.target", expected: "ID" });
    expect(refusal(body({ tags: "a" }))).toEqual({ path: "data.tags", expected: "array" });
    expect(refusal(body({ tags: ["a", 2] }))).toEqual({ path: "data.tags.1", expected: "String" });
    expect(refusal(body({ prices: { KRW: "1000" } }))).toEqual({ path: "data.prices.KRW", expected: "Int" });
    expect(refusal(body({ point: { x: "1" } }))).toEqual({ path: "data.point.x", expected: "Int" });
  });

  test("refuses a required field that is absent or null, and takes null where the field is nullable", () => {
    const { name: _name, ...nameless } = body();

    expect(refusal(nameless)).toEqual({ path: "data.name", expected: null });
    expect(refusal(body({ name: null }))).toEqual({ path: "data.name", expected: null });
    expect(refusal(body({ point: {} }))).toEqual({ path: "data.point.x", expected: null });
    expect(refusal(body({ tags: [null] }))).toEqual({ path: "data.tags.0", expected: null });
    expect((parse(body({ memo: null })) as { memo: unknown }).memo).toBeNull();
    expect(InputParser.parse(InputParserTestInput, 0, null, { key: "data", nullable: true })).toBeNull();
  });

  test("parses an embedded scalar argument whole, and keeps the text coercion of a primitive argument", () => {
    expect(InputParser.parse(InputParserTestPoint, 1, [{ x: 2, label: "p" }], { key: "points" })).toEqual([
      { x: 2, z: 5, label: "p" },
    ]);
    expect(InputParser.parse(Int, 0, "3", { key: "limit" })).toBe(3);
  });

  //? An agent wraps a text in an object, and a form sends an empty box: neither may be stored as a text or as 0.
  test.each([
    [Int, ["", " ", [], ["5"], true, { a: 1 }]],
    [Float, ["", "\n", [5], false]],
    [String, [{ text: "Acme" }, ["Acme"], []]],
    [ID, [[], [targetId]]],
    [Boolean, [[], ["true"], {}]],
    [Date, [["2027-01-01"], true]],
  ] as [Cls, unknown[]][])("refuses a primitive argument that is none of its type", (ref, values) => {
    for (const value of values)
      for (const nullable of [false, true])
        expect(refusal(value, (given) => InputParser.parse(ref, 0, given, { key: "amount", nullable }))).toMatchObject({
          path: "amount",
        });
  });

  test("names the item of a list that is none of its type", () => {
    const parseAmounts = (value: unknown) => InputParser.parse(Int, 1, value, { key: "amounts" });

    expect(parseAmounts(["1", 2])).toEqual([1, 2]);
    expect(refusal([1, ""], parseAmounts)).toEqual({ path: "amounts.1", expected: "Int" });
  });

  test("refuses an empty place in a list, which would be stored as 0 or as the text null", () => {
    for (const ref of [Int, Float, String, ID, Boolean, Date] as Cls[])
      expect(refusal([[null]], (value) => InputParser.parse(ref, 2, value, { key: "rows", nullable: true }))).toEqual({
        path: "rows.0.0",
        expected: null,
      });
  });

  test("still reads a primitive argument from the text of a path, a query or a form", () => {
    const read = (ref: Cls, value: unknown) => InputParser.parse(ref, 0, value, { key: "amount" });

    expect([read(Int, "-3"), read(Float, "2.5"), read(Boolean, "true"), read(Boolean, 0)]).toEqual([
      -3,
      2.5,
      true,
      false,
    ]);
    expect([read(String, 5), read(String, true), read(String, ""), read(ID, "")]).toEqual(["5", "true", "", ""]);
    expect((read(Date, 5) as Dayjs).valueOf()).toBe(5);
    expect((read(Date, new Date(5)) as Dayjs).valueOf()).toBe(5);
  });

  test("refuses an absent primitive argument as missing, and takes null where it is nullable", () => {
    const parseOrderId = (value: unknown) => InputParser.parse(String, 0, value, { key: "orderId" });

    expect(refusal(undefined, parseOrderId)).toEqual({ path: "orderId", expected: null });
    expect(refusal(null, parseOrderId)).toEqual({ path: "orderId", expected: null });
    expect(refusal(null, (value) => InputParser.parse(Int, 1, value, { key: "ids" }))).toEqual({
      path: "ids",
      expected: null,
    });
    expect(refusal(undefined, (value) => InputParser.parse(Any, 0, value, { key: "args" }))).toEqual({
      path: "args",
      expected: null,
    });
    expect(InputParser.parse(String, 0, undefined, { key: "orderId", nullable: true })).toBeNull();
  });

  test("refuses a value outside the field's min, max, minlength, maxlength or email preset", () => {
    const limited = (value: unknown) => InputParser.parse(InputParserTestLimited, 0, value, { key: "data" });
    const refused = (patch: Record<string, unknown>) => refusal({ rating: 3, ...patch }, limited);

    expect(refused({ rating: 0 })).toEqual({ path: "data.rating", expected: "at least 1" });
    expect(refused({ rating: 6 })).toEqual({ path: "data.rating", expected: "at most 5" });
    expect(refused({ ratio: 1.5 })).toEqual({ path: "data.ratio", expected: "at most 1" });
    expect(refused({ nickname: "a" })).toEqual({ path: "data.nickname", expected: "at least 2 characters" });
    expect(refused({ nickname: "abcde" })).toEqual({ path: "data.nickname", expected: "at most 4 characters" });
    expect(refused({ email: "kit" })).toEqual({ path: "data.email", expected: "an email address" });
    expect(refused({ tags: [] })).toEqual({ path: "data.tags", expected: "at least 1 items" });
    expect(refused({ tags: ["a", "b", "c"] })).toEqual({ path: "data.tags", expected: "at most 2 items" });
    expect(refused({ scores: [1, 11] })).toEqual({ path: "data.scores.1", expected: "at most 10" });
  });

  test("takes a value on the bound, a long item of a counted list, an unchecked preset and a null on a nullable field", () => {
    const limited = (value: unknown) => InputParser.parse(InputParserTestLimited, 0, value, { key: "data" });

    expect(
      limited({ rating: 1, ratio: 1, nickname: "ab", email: "kit@akanjs.com", tags: ["a far longer tag"] }),
    ).toEqual({
      rating: 1,
      ratio: 1,
      nickname: "ab",
      email: "kit@akanjs.com",
      site: null,
      tags: ["a far longer tag"],
      scores: [],
    });
    expect(limited({ rating: 5, nickname: null, email: null, tags: null, site: "not a url" })).toMatchObject({
      rating: 5,
      nickname: null,
      email: null,
      tags: null,
      site: "not a url",
    });
  });

  test("checks only the limited fields a stored model's input carries", () => {
    expect(Object.keys(parse(body()) as object)).not.toContain("count");
    expect(refusal(body({ count: 4 }))).toEqual({ path: "data.count", expected: "at most 3" });
    expect(refusal(body({ memo: "far too long" }))).toEqual({ path: "data.memo", expected: "at most 8 characters" });
  });

  test("remembers every object an open value carries in, and refuses one spelled as a SQL condition", () => {
    const parseArgs = (value: unknown) => InputParser.parse(Any, 0, value, { key: "args" });
    const args = parseArgs([{ kind: "search", text: "kit" }, { ne: "x" }]) as object[];
    const { extra } = parse(body({ extra: { nested: { gte: 1 } } })) as { extra: { nested: object } };

    expect(args).toEqual([{ kind: "search", text: "kit" }, { ne: "x" }]);
    expect(args.every((arg) => RequestValue.isFrom(arg))).toBe(true);
    expect(RequestValue.isFrom(extra) && RequestValue.isFrom(extra.nested)).toBe(true);
    expect(RequestValue.isFrom({ ne: "x" })).toBe(false);
    expect(refusal([{ kind: "raw", sql: "1 = 1", params: [] }], parseArgs)).toEqual({
      path: "args.0",
      expected: "a value, not a SQL condition",
    });
    expect(refusal(body({ extra: { at: { kind: "raw", sql: "1 = 1", params: [] } } }))).toEqual({
      path: "data.extra.at",
      expected: "a value, not a SQL condition",
    });
  });
});
