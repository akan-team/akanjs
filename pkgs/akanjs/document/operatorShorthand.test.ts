import { describe, expect, test } from "bun:test";
import { createDocumentQueryHelper, operatorShorthandOf } from "./documentQuery";

describe("operatorShorthandOf", () => {
  test("names each operator key as an operator node, in the order written", () => {
    expect(operatorShorthandOf({ gte: 1, lt: 5 })).toEqual([
      { kind: "op", op: "gte", value: 1 },
      { kind: "op", op: "lt", value: 5 },
    ]);
  });

  test("reads the boolean of exists, missing and empty as the choice of operator", () => {
    expect(operatorShorthandOf({ exists: true })).toEqual([{ kind: "op", op: "exists" }]);
    expect(operatorShorthandOf({ exists: false })).toEqual([{ kind: "op", op: "missing" }]);
    expect(operatorShorthandOf({ missing: true })).toEqual([{ kind: "op", op: "missing" }]);
    expect(operatorShorthandOf({ missing: false })).toEqual([{ kind: "op", op: "exists" }]);
    expect(operatorShorthandOf({ empty: true })).toEqual([{ kind: "op", op: "empty" }]);
    expect(operatorShorthandOf({ empty: false })).toEqual([{ kind: "op", op: "exists" }]);
  });

  test("drops the keys that are not operators and answers null when none is", () => {
    expect(operatorShorthandOf({ eq: "a", label: "b" })).toEqual([{ kind: "op", op: "eq", value: "a" }]);
    expect(operatorShorthandOf({ label: "b" })).toBeNull();
    expect(operatorShorthandOf(["eq"])).toBeNull();
    expect(operatorShorthandOf("eq")).toBeNull();
    expect(operatorShorthandOf(null)).toBeNull();
    expect(operatorShorthandOf(createDocumentQueryHelper().eq("a"))).toBeNull();
  });
});
