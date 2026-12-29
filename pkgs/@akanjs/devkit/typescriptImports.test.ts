import { describe, expect, test } from "bun:test";
import path from "node:path";

const repoRoot = path.resolve(import.meta.dir, "../../..");
const testFile = /\.(test|spec)\.tsx?$|\.fixture\.tsx?$|\/__fixtures__\//;
const skippedFolder = /(^|\/)(node_modules|dist|\.akan|local)\//;

//? devkit depends on the language core, so the core has its own; the extension bundles the compiler it hands to the core.
const doors = [
  "pkgs/@akanjs/devkit/util/typescript.ts",
  "pkgs/@akanjs/language/typescript.ts",
  "pkgs/@akanjs/vscode/workspaceIndex.ts",
];

const packageImport = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|^import\s*)["']typescript(?:\/[^"']*)?["']/m;

//? What TypeScript 7 leaves out of its exports or does through its API object (#1198).
const movedOperations = [
  "EmitHint",
  "NewLineKind",
  "createCompilerHost",
  "createIncrementalCompilerHost",
  "createIncrementalProgram",
  "createLanguageService",
  "createPrinter",
  "createProgram",
  "createScanner",
  "createSourceFile",
  "displayPartsToString",
  "flattenDiagnosticMessageText",
  "forEachChild",
  "getDecorators",
  "getModifiers",
  "getPreEmitDiagnostics",
  "parseJsonConfigFileContent",
  "preProcessFile",
  "readConfigFile",
  "resolveModuleName",
  "sys",
  "transform",
  "transpileModule",
  "visitEachChild",
  "visitNode",
];
const movedOperation = new RegExp(`\\bts\\s*\\.\\s*(${movedOperations.join("|")})\\b`, "g");

const importsPackage = (source: string) => packageImport.test(source);
const importsDoor = (source: string) => /["'](?:[^"']*\/util|\.)\/typescript["']/.test(source);
const operationsIn = (source: string) => [...source.matchAll(movedOperation)].map(([use]) => use);

const sources = async () => {
  const found: { file: string; source: string }[] = [];
  for await (const scanned of new Bun.Glob("{pkgs,apps,libs,infra}/**/*.{ts,tsx,mts,js,mjs}").scan({ cwd: repoRoot })) {
    const file = scanned.replaceAll("\\", "/");
    if (skippedFolder.test(file) || testFile.test(file)) continue;
    found.push({ file, source: await Bun.file(path.join(repoRoot, file)).text() });
  }
  return found;
};

describe("the typescript package", () => {
  test("is imported, as a value or as a type, by one module of each package that needs it", async () => {
    const importers = (await sources()).filter(({ source }) => importsPackage(source)).map(({ file }) => file);
    expect(importers.sort()).toEqual(doors);
  }, 60_000);

  test("is asked to parse, walk, print or build a program through that module's functions alone", async () => {
    const found = (await sources())
      .filter(({ file, source }) => !doors.includes(file) && importsDoor(source))
      .flatMap(({ file, source }) => operationsIn(source).map((use) => `${file}: ${use}`));
    expect(found).toEqual([]);
  }, 60_000);

  test("the checks catch every way of importing it, and an operation taken from `ts`", () => {
    expect(importsPackage('import ts from "typescript";')).toBe(true);
    expect(importsPackage('import type * as TS from "typescript";')).toBe(true);
    expect(importsPackage('const ts = await import("typescript");')).toBe(true);
    expect(importsPackage('import { SyntaxKind } from "typescript/ast";')).toBe(true);
    expect(importsPackage('import { ts } from "../util/typescript";')).toBe(false);
    expect(importsDoor('import { ts } from "@akanjs/devkit/util/typescript";')).toBe(true);
    expect(importsDoor('import { forEachChild, type TS } from "./typescript";')).toBe(true);
    expect(operationsIn("ts.forEachChild(node, visit); ts.isIdentifier(node); ts.transformer")).toEqual([
      "ts.forEachChild",
    ]);
  });
});
