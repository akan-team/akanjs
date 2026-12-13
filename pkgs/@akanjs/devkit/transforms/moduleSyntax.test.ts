import { describe, expect, test } from "bun:test";
import { directivesOf, hasMacroImport, isNodeModule, isUseClient } from "./moduleSyntax";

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
    const started = performance.now();
    expect(isUseClient(`${"/* a */\n".repeat(20000)}export const value = 1;`)).toBe(false);
    expect(isUseClient(`/* ${"* ".repeat(200000)}`)).toBe(false);
    expect(isUseClient(`/*${" /*".repeat(200000)}`)).toBe(false);
    expect(isUseClient(`${" ".repeat(200000)}/*`)).toBe(false);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe("hasMacroImport", () => {
  test("matches the import attribute in either keyword and quote", () => {
    expect(hasMacroImport('import { a } from "./a" with { type: "macro" };')).toBe(true);
    expect(hasMacroImport("import { a } from './a' with {type:'macro'};")).toBe(true);
    expect(hasMacroImport('import { a } from "./a" assert { type: "macro" };')).toBe(true);
    expect(hasMacroImport('import a from "./a.json" with { type: "json" };')).toBe(false);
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
