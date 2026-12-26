import { describe, expect, test } from "bun:test";
import ts from "typescript";
import { cpuMsOf } from "../test/testHelpers";
import { directivesOf, hasMacroImport, importsHead, isNodeModule, isUseClient } from "./moduleSyntax";

describe("isUseClient", () => {
  test("reads the directive prologue: either quote, an optional semicolon, comments before and between", () => {
    expect(isUseClient('"use client";\nexport const a = 1;')).toBe(true);
    expect(isUseClient("'use client'\nexport const a = 1;")).toBe(true);
    expect(isUseClient('\uFEFF/* a */\n// b /* c\n/** d **/\n"use client";')).toBe(true);
    expect(isUseClient('"use client"; export const a = 1;')).toBe(true);
    expect(isUseClient('"use client" // why\nexport const a = 1;')).toBe(true);
    expect(isUseClient('"use strict";\n// then\n"use client";')).toBe(true);
    expect(directivesOf('"use strict";\n\'use client\'\nconst a = "use server";')).toEqual([
      "use strict",
      "use client",
    ]);
  });

  test("a string that is not a statement of the prologue is no directive", () => {
    expect(isUseClient('import "./a";\n"use client";')).toBe(false);
    expect(isUseClient('/* a */ x /* b */ "use client";')).toBe(false);
    expect(isUseClient('"use client".length;')).toBe(false);
    expect(isUseClient("\"use client';")).toBe(false);
    expect(isUseClient('// "use client";\nexport const a = 1;')).toBe(false);
    expect(isUseClient('/* "use client"; */')).toBe(false);
    expect(isUseClient("")).toBe(false);
  });

  test("stays linear over long comment runs and an unterminated comment", () => {
    const read = () => {
      expect(isUseClient(`${"/* a */\n".repeat(20000)}export const value = 1;`)).toBe(false);
      expect(isUseClient(`/* ${"* ".repeat(200000)}`)).toBe(false);
      expect(isUseClient(`/*${" /*".repeat(200000)}`)).toBe(false);
      expect(isUseClient(`${" ".repeat(200000)}/*`)).toBe(false);
    };
    expect(cpuMsOf(read)).toBeLessThan(1000);
  });
});

describe("importsHead", () => {
  const specifiersOf = (source: string) =>
    ts
      .createSourceFile("a.tsx", source, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX)
      .statements.flatMap((statement) =>
        (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) &&
        statement.moduleSpecifier &&
        ts.isStringLiteral(statement.moduleSpecifier)
          ? [{ at: statement.end, names: statement.moduleSpecifier.text }]
          : [],
      );
  const body = `\nexport const Card = () => <p>it's here</p>;\n${"const a = 1;\n".repeat(50)}`;

  test.each([
    ["a semicolon", 'import { a } from "./a";'],
    ["no semicolon", "import { a } from './a'"],
    ["a bare import", 'import "./a";'],
    ["a list over lines", 'import {\n  a,\n  // from "./not"\n  b,\n} from "./a";'],
    ["a comment before the name", 'import { a } from /* "./not" */ "./a" /* then */ ;'],
    ["a comment line before the name", 'export * from // why\n  "./a";'],
    ["import attributes", 'import a from "./a.json" with { type: "json" };'],
    ["a re-export", 'import { a } from "./a";\nexport { b } from "./b";'],
  ])("holds every statement naming a module, as the whole text has it: %s", (_, imports) => {
    const source = `${imports}${body}`;
    expect(specifiersOf(source).length).toBeGreaterThan(0);
    expect(specifiersOf(importsHead(source))).toEqual(specifiersOf(source));
  });

  test("reaches an import written below other code, and leaves out the code after the last one", () => {
    const source = `const a = 1;\nimport "./late";${body}`;
    expect(importsHead(source)).toBe('const a = 1;\nimport "./late";');
    expect(importsHead(`import "./first";${body}import "./last";${body}`)).toEndWith('import "./last";');
  });

  test("takes a long run of comments after the word without trying every way to split it", () => {
    const comments = "/**/".repeat(20_000);
    expect(importsHead(`import a from ${comments} "./a";${body}`)).toEndWith(' "./a";');
    const startedAt = performance.now();
    expect(importsHead(`const from${comments} = 1;${body}`)).toBe("");
    expect(performance.now() - startedAt).toBeLessThan(1_000);
  });

  test("is empty for a text that names no module", () => {
    expect(importsHead(body)).toBe("");
    expect(importsHead(`import { a } from "./a";${body}`, ["@demo/ui"])).toBe("");
  });

  test("asked for specifiers, ends at the last statement naming one", () => {
    const source = `import { Card } from "@demo/ui";\nimport { b } from "./b";${body}`;
    expect(importsHead(source, ["@demo/ui", "@demo/other"])).toBe('import { Card } from "@demo/ui";');
  });
});

describe("hasMacroImport", () => {
  test("matches the import attribute in either keyword and quote", () => {
    expect(hasMacroImport('import { a } from "./a" with { type: "macro" };')).toBe(true);
    expect(hasMacroImport("import { a } from './a' with {type:'macro'};")).toBe(true);
    expect(hasMacroImport('import { a } from "./a" assert { type: "macro" };')).toBe(true);
    expect(hasMacroImport('import a from "./a.json" with { type: "json" };')).toBe(false);
    expect(hasMacroImport("const text = 'your own `with { type: \"macro\" }` imports cannot load';")).toBe(false);
  });
});

describe("isNodeModule", () => {
  test("is true for an installed package and false for workspace source and an installed akanjs", () => {
    expect(isNodeModule("/repo/node_modules/react/index.js")).toBe(true);
    expect(isNodeModule("C:\\repo\\node_modules\\react\\index.js")).toBe(true);
    expect(isNodeModule("/repo/node_modules/akanjs/ui/Button.tsx")).toBe(false);
    expect(isNodeModule("/repo/node_modules/akanjs-extra/index.js")).toBe(true);
    expect(isNodeModule("/repo/apps/demo/lib/node_modules.ts")).toBe(false);
  });
});
