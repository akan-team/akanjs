import { describe, expect, it } from "bun:test";
import ts from "typescript";
import { createAst } from "./ast";
import { createFactReader } from "./moduleFacts";

const factsOf = (text: string, role = "constant") =>
  createFactReader(ts, createAst(ts)).read(
    ts.createSourceFile(`apps/demo/lib/memo/memo.${role}.ts`, text, ts.ScriptTarget.Latest, true),
    "apps/demo",
  );
const constantsOf = (text: string) => factsOf(text).constants;

describe("the facts of a module's classes", () => {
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

  it("tells a class that takes the libraries' of its name, and one that spreads what this cannot read", () => {
    const classes = constantsOf(`
import { memo } from "../__lib/lib.constant";
export class MemoInput extends via((field) => ({ body: field(String) }), ...memo.inputs) {}
export class MemoObject extends via(MemoInput, (field) => ({}), ...memo.objects) {}
export class LightMemo extends via(MemoObject, ["body"] as const, (resolve) => ({}), ...memo.lights) {}
export class Memo extends via(MemoObject, LightMemo, (resolve) => ({}), ...memo.models) {}
export class MemoInsight extends via(Memo, (field) => ({}), ...memo.insights) {}
export class NoteInput extends via((field) => ({}), shared.NoteInput) {}
export class NoteObject extends via(NoteInput, (field) => ({}), ...mixins) {}
`);
    expect(classes.map(({ name, extendsLibs, partial }) => [name, extendsLibs, partial])).toEqual([
      ["MemoInput", true, false],
      ["MemoObject", true, false],
      ["LightMemo", true, false],
      ["Memo", true, false],
      ["MemoInsight", true, false],
      ["NoteInput", false, false],
      ["NoteObject", false, true],
    ]);
  });

  it("tells a slice and an endpoint class that take over what a library's module declares", () => {
    const { slices, endpoints } = factsOf(
      `
export class MemoSlice extends slice(srv.memo, { guards: {} }, (init) => ({}), ...memo.slices) {}
export class MemoEndpoint extends endpoint(srv.memo, ({ query }) => ({ ...rest })) {}
`,
      "signal",
    );
    expect([...slices, ...endpoints].map(({ name, extendsLibs, partial }) => [name, extendsLibs, partial])).toEqual([
      ["MemoSlice", true, false],
      ["MemoEndpoint", false, true],
    ]);
  });
});
