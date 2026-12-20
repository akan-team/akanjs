import { describe, expect, test } from "bun:test";
import ts from "typescript";
import { loadTypescript } from "../util/loadTypescript";
import { SourceComments } from "./sourceComments";

const sourceOf = (content: string) =>
  ts.createSourceFile("demo.tsx", content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

const commentsOf = (content: string) =>
  SourceComments.of(ts, sourceOf(content)).map(({ line, body, isJsDoc }) => ({ line, body, isJsDoc }));

describe("SourceComments", () => {
  test("finds leading, trailing, empty-block and end-of-file comments", () => {
    expect(
      commentsOf(
        ["// leading", "const a = 1; // trailing", "const f = () => {", "  /* inside */", "};", "// last", ""].join(
          "\n",
        ),
      ),
    ).toEqual([
      { line: 1, body: ["leading"], isJsDoc: false },
      { line: 2, body: ["trailing"], isJsDoc: false },
      { line: 4, body: ["inside"], isJsDoc: false },
      { line: 6, body: ["last"], isJsDoc: false },
    ]);
  });

  test("ignores comment syntax inside strings, templates, regexes and JSX text", () => {
    expect(
      commentsOf(
        [
          'const url = "https://host//path";',
          `const tpl = \`a // b \${url} // c\`;`,
          "const re = /\\/\\/x/;",
          'export const C = () => <div title="//x">// text {/* real */}</div>;',
          "",
        ].join("\n"),
      ),
    ).toEqual([{ line: 4, body: ["real"], isJsDoc: false }]);
  });

  test("strips block delimiters and marks a JSDoc", () => {
    expect(
      commentsOf(["/**", " * Summary", " * @deprecated use b", " */", "export const a = 1;", ""].join("\n")),
    ).toEqual([{ line: 1, body: ["", "Summary", "@deprecated use b", ""], isJsDoc: true }]);
  });

  test("reports each comment's raw text, start column and last line", async () => {
    const source = [
      "// line",
      'const url = "https://example.com"; // trailing',
      "/**",
      " * doc",
      " */",
      "export const View = () => (",
      "  <div>",
      "    // jsx text",
      "    {/* jsx comment */}",
      "  </div>",
      ");",
    ].join("\n");
    const typescript = await loadTypescript();
    expect(
      SourceComments.of(typescript, sourceOf(source)).map(({ raw, line, col, lastLine }) => [raw, line, col, lastLine]),
    ).toEqual([
      ["// line", 1, 1, 1],
      ["// trailing", 2, 36, 2],
      ["/**\n * doc\n */", 3, 1, 5],
      ["/* jsx comment */", 9, 6, 9],
    ]);
  });

  test("treats tool directives and bundler annotations as directives, prose as not", () => {
    const directives = [
      "// eslint-disable-next-line akan/no-web-storage -- reason",
      "// biome-ignore format: reason",
      "// @ts-expect-error",
      "/* eslint-disable */",
      "// prettier-ignore",
      "// #region setup",
      "/// <reference types='bun' />",
      "const a = /*#__PURE__*/ f();",
      "const b = /* @__PURE__ */ f();",
      "/* @__NO_SIDE_EFFECTS__ */ function g() {}",
      "/*\n * eslint-disable-next-line\n */",
    ];
    for (const text of directives)
      expect([text, SourceComments.of(ts, sourceOf(text)).map(SourceComments.isDirective)]).toEqual([text, [true]]);
    expect(SourceComments.of(ts, sourceOf("// keep the port at 8080")).map(SourceComments.isDirective)).toEqual([
      false,
    ]);
  });
});
