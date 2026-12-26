import { describe, expect, test } from "bun:test";
import { Any, enumOf, FIELD_META, Float, Int, type PrimitiveScalar } from "akanjs/base";
import {
  type ConstantCls,
  type ConstantFieldTypeInput,
  ConstantRegistry,
  type FieldBuilder,
  via,
} from "akanjs/constant";
import { AnswerShape } from "./answerShape";
import { EndpointInfo } from "./endpointInfo";

class Level extends enumOf("shapeLevel", ["low", "high"] as const) {}
class LevelMore extends enumOf("shapeLevelMore", ["low", "mid", "high"] as const) {}

let made = 0;
const scalarOf = (fields: (field: FieldBuilder) => Record<string, unknown>): ConstantCls => {
  const Cls = via(fields as never) as unknown as ConstantCls;
  made += 1;
  ConstantRegistry.buildScalar(`shape${made}`, Cls as never, { [`Shape${made}`]: Cls } as never);
  return Cls;
};
const asItem = (cls: unknown) => cls as typeof PrimitiveScalar;
const returnsOf = (ref: unknown, nullable = false) =>
  EndpointInfo.getReturnInfo(ref as ConstantFieldTypeInput, { nullable } as never);
const isRead = (kept: ReturnType<typeof returnsOf>, now: ReturnType<typeof returnsOf>) =>
  AnswerShape.open(AnswerShape.seal("{}", kept), now) === "{}";

const Part = scalarOf((f) => ({ size: f(Int) }));
const PartWider = scalarOf((f) => ({ size: f(Int), depth: f(Int) }));
const base = (f: FieldBuilder) => ({
  name: f(String),
  level: f(Level),
  sizes: f([Int]),
  part: f(Part as never),
  byKey: f(Map, { of: asItem(Part) }),
});

describe("the shape a cached answer is kept for", () => {
  test("is the same for a class of another name with the same fields in another order", () => {
    const Same = scalarOf((f) => Object.fromEntries(Object.entries(base(f)).reverse()));
    expect(isRead(returnsOf(scalarOf(base)), returnsOf(Same))).toBe(true);
    expect(isRead(returnsOf([scalarOf(base)]), returnsOf([Same]))).toBe(true);
  });

  test.each<[string, (f: FieldBuilder) => Record<string, unknown>]>([
    ["a field more", (f) => ({ ...base(f), more: f(String, { default: "x" }) })],
    ["a field less", (f) => ({ ...base(f), name: undefined })],
    ["an optional field", (f) => ({ ...base(f), name: f(String).optional() })],
    ["a hidden field", (f) => ({ ...base(f), name: f.hidden(String) })],
    ["another type", (f) => ({ ...base(f), sizes: f([Float]) })],
    ["another depth", (f) => ({ ...base(f), sizes: f([[Int]]) })],
    ["another enum value", (f) => ({ ...base(f), level: f(LevelMore) })],
    ["a change inside a scalar", (f) => ({ ...base(f), part: f(PartWider as never) })],
    ["a change inside a Map's values", (f) => ({ ...base(f), byKey: f(Map, { of: asItem(PartWider) }) })],
    ["a list in a Map", (f) => ({ ...base(f), byKey: f(Map, { of: [asItem(Part)] as never }) })],
  ])("differs with %s", (_what, fields) => {
    const Changed = scalarOf((f) =>
      Object.fromEntries(Object.entries(fields(f)).filter(([, field]) => field !== undefined)),
    );
    expect(isRead(returnsOf(scalarOf(base)), returnsOf(Changed))).toBe(false);
    expect(isRead(returnsOf(Changed), returnsOf(scalarOf(base)))).toBe(false);
  });

  test("tells the answer's own type, depth and absence apart", () => {
    const shapes = [String, Int, [Int], [[Int]], Any, Level, LevelMore, Part, [Part]].map((ref) => returnsOf(ref));
    const all = [...shapes, returnsOf(String, true)];
    for (const [at, kept] of all.entries())
      expect(all.map((now) => isRead(kept, now))).toEqual(all.map((_, idx) => idx === at));
  });

  test("ends for a scalar that reaches itself", () => {
    const Tree = scalarOf((f) => ({ size: f(Int), leaves: f([Part as never]) }));
    Object.assign(Tree[FIELD_META].leaves as object, { modelRef: Tree });
    expect(isRead(returnsOf(Tree), returnsOf(Tree))).toBe(true);
    expect(isRead(returnsOf(Tree), returnsOf(Part))).toBe(false);
  });
});
