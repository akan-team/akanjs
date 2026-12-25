import { describe, expect, it } from "bun:test";
import ts from "typescript";
import { createAst } from "./ast";
import { createFactReader } from "./moduleFacts";

const constantsOf = (text: string) =>
  createFactReader(ts, createAst(ts)).read(
    ts.createSourceFile("apps/demo/lib/memo/memo.constant.ts", text, ts.ScriptTarget.Latest, true),
    "apps/demo",
  ).constants;

describe("the facts of a constant class", () => {
  it.each([
    ["field(String)", true],
    ["field([String])", true],
    ["field(Int, { min: 1 })", true],
    ["field(LightUser, { default: null })", true],
    ["field(String).optional()", false],
    ['field(String, { default: "" })', false],
    ["field(Date, { default: () => dayjs() })", false],
    ["field(Date, { default() { return dayjs(); } })", false],
    ["field.hidden(String)", false],
    ["field.secret(String)", false],
    ["field(String, options)", false],
    ["field(String, { ...options })", false],
  ])("reads whether %s leaves a row without the field with no value", (declared, required) => {
    const [memo] = constantsOf(`export class MemoInput extends via((field) => ({ body: ${declared} })) {}`);
    expect(memo?.fields).toMatchObject([{ name: "body", required }]);
  });

  it("tells the fields a light or full model resolves from the stored ones, and a class it reads only in part", () => {
    const classes = constantsOf(`
export class MemoInput extends via((field) => ({ body: field(String), ...common })) {}
export class MemoObject extends via(MemoInput, (field) => ({ at: field(Date) }), shared.MemoObject) {}
export class LightMemo extends via(MemoObject, ["body"] as const, (resolve) => ({ size: resolve(Int) })) {}
export class Memo extends via(MemoObject, LightMemo, (resolve) => ({ rank: resolve(Int) })) {}
export class MemoInsight extends via(Memo, fieldsOfInsight) {}
`);
    expect(classes.map(({ name, derived, partial }) => [name, derived, partial])).toEqual([
      ["MemoInput", false, true],
      ["MemoObject", false, false],
      ["LightMemo", true, false],
      ["Memo", true, false],
      ["MemoInsight", false, true],
    ]);
  });
});
