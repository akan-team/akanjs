import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

const root = import.meta.dir;
const testFile = /\.(test|spec)\.tsx?$|\.fixture\.tsx?$|\/__fixtures__\//;
const buildFolders = new Set([
  "akanApp",
  "app",
  "executors",
  "frontendBuild",
  "incrementalBuilder",
  "routeAnalysis",
  "transforms",
]);

interface FolderImport {
  from: string;
  to: string;
  file: string;
  typeOnly: boolean;
}

const isTypeOnly = (node: ts.ImportDeclaration | ts.ExportDeclaration) => {
  if (ts.isExportDeclaration(node)) return node.isTypeOnly;
  const clause = node.importClause;
  if (!clause) return false;
  if (clause.isTypeOnly) return true;
  const bindings = clause.namedBindings;
  return !clause.name && !!bindings && ts.isNamedImports(bindings) && bindings.elements.every((el) => el.isTypeOnly);
};

const folderOf = (file: string, spec: string) => {
  const target = path.relative(root, path.resolve(root, path.dirname(file), spec));
  const [folder = ".."] = target.split(path.sep);
  return folder !== ".." && existsSync(path.join(root, folder, path.sep)) ? folder : null;
};

const folderImports = (): FolderImport[] => {
  const found: FolderImport[] = [];
  for (const file of new Bun.Glob("*/**/*.{ts,tsx}").scanSync({ cwd: root })) {
    //? `local/` holds the temp workspaces other test files create and delete while this one reads.
    if (/^(node_modules|local)[\\/]/.test(file) || testFile.test(file)) continue;
    const from = file.split("/")[0] ?? "";
    const source = ts.createSourceFile(file, readFileSync(path.join(root, file), "utf8"), ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node) => {
      const declaration = ts.isImportDeclaration(node) || ts.isExportDeclaration(node) ? node : null;
      const spec = declaration?.moduleSpecifier;
      if (declaration && spec && ts.isStringLiteral(spec) && spec.text.startsWith(".")) {
        const to = folderOf(file, spec.text);
        if (to && to !== from) found.push({ from, to, file, typeOnly: isTypeOnly(declaration) });
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return found;
};

const cyclesOf = (edges: FolderImport[]) => {
  const next = new Map<string, Set<string>>();
  for (const { from, to } of edges) next.set(from, (next.get(from) ?? new Set()).add(to));
  const reaches = (start: string, goal: string) => {
    const seen = new Set<string>();
    const queue = [...(next.get(start) ?? [])];
    while (queue.length) {
      const folder = queue.shift() ?? "";
      if (folder === goal) return true;
      if (seen.has(folder)) continue;
      seen.add(folder);
      queue.push(...(next.get(folder) ?? []));
    }
    return false;
  };
  return edges
    .filter(({ from, to }) => reaches(to, from))
    .map(({ from, to, file }) => `${from} -> ${to} (${file})`)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
};

describe("devkit folders", () => {
  const imports = folderImports();

  //? Type-only imports are left out: they are erased, so they never decide which module finishes loading first.
  test("have no import cycle among them", () => {
    expect(imports.length).toBeGreaterThan(100);
    expect(cyclesOf(imports.filter(({ typeOnly }) => !typeOnly))).toEqual([]);
  });

  test("keep the build off quality/, which holds lint-style rules only", () => {
    expect(
      imports.filter(({ from, to }) => to === "quality" && buildFolders.has(from)).map(({ file }) => file),
    ).toEqual([]);
  });
});
