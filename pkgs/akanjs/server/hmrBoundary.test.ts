import { describe, expect, test } from "bun:test";
import path from "node:path";

const packageDir = path.resolve(import.meta.dir, "..");
const hmrDir = path.join(import.meta.dir, "hmr");
const transpilers = { ts: new Bun.Transpiler({ loader: "ts" }), tsx: new Bun.Transpiler({ loader: "tsx" }) };
const isTestOnly = (file: string) => /\.(test|fixture|e2e)\.tsx?$/.test(file);

const sourceFiles = async () => {
  const files: string[] = [];
  for await (const file of new Bun.Glob("**/*.{ts,tsx}").scan({ cwd: packageDir, absolute: true }))
    if (!file.includes(`${path.sep}node_modules${path.sep}`) && !isTestOnly(file)) files.push(file);
  return files;
};

describe("server/hmr is dev-only", () => {
  test("no production file imports server/hmr statically", async () => {
    const offenders: string[] = [];
    for (const file of await sourceFiles()) {
      if (file.startsWith(`${hmrDir}${path.sep}`)) continue;
      const imports = transpilers[file.endsWith(".tsx") ? "tsx" : "ts"].scanImports(await Bun.file(file).text());
      for (const { kind, path: specifier } of imports) {
        if (kind !== "import-statement" || !specifier.startsWith(".")) continue;
        const target = path.resolve(path.dirname(file), specifier);
        if (target === hmrDir || target.startsWith(`${hmrDir}${path.sep}`))
          offenders.push(`${path.relative(packageDir, file)} -> ${specifier}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
