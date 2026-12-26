import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

const root = import.meta.dir;
const facets = [...new Bun.Glob("*/index.{ts,tsx}").scanSync({ cwd: root })].map((barrel) => path.dirname(barrel));
const testFile = /\.(test|spec)\.tsx?$|\.fixture\.tsx?$|\/__fixtures__\//;
const transpilers = { ts: new Bun.Transpiler({ loader: "ts" }), tsx: new Bun.Transpiler({ loader: "tsx" }) };
const barrelOf = (target: string) => target.replace(/\.tsx?$/, "").replace(/\/index$/, "");

const ownBarrelImports = (facet: string) => {
  const barrel = path.join(root, facet);
  const found: string[] = [];
  for (const rel of new Bun.Glob(`${facet}/**/*.{ts,tsx}`).scanSync({ cwd: root })) {
    if (/^[^/]+\/index\.tsx?$/.test(rel) || testFile.test(rel)) continue;
    const file = path.join(root, rel);
    for (const { fileName: spec } of ts.preProcessFile(readFileSync(file, "utf8"), true, true).importedFiles) {
      const target = spec.startsWith(".") ? barrelOf(path.resolve(path.dirname(file), spec)) : barrelOf(spec);
      if (target === barrel || target === `akanjs/${facet}`) found.push(`${rel} imports ${spec}`);
    }
  }
  return found;
};

const facetImportsOf = (facet: string, other: string) => {
  const found: string[] = [];
  for (const rel of new Bun.Glob(`${facet}/**/*.{ts,tsx}`).scanSync({ cwd: root })) {
    if (testFile.test(rel)) continue;
    const file = path.join(root, rel);
    for (const { fileName: spec } of ts.preProcessFile(readFileSync(file, "utf8"), true, true).importedFiles) {
      const target = spec.startsWith(".") ? path.relative(root, path.resolve(path.dirname(file), spec)) : spec;
      if (target.split("/")[0] === other || target === `akanjs/${other}` || target.startsWith(`akanjs/${other}/`))
        found.push(`${rel} imports ${spec}`);
    }
  }
  return found;
};

const facetOf = (rel: string, spec: string) => {
  const target = spec.startsWith(".") ? path.join(path.dirname(rel), spec) : spec.replace(/^akanjs\//, "");
  const [facet = ""] = target === spec ? [] : target.split(/[\\/]/);
  return facet;
};

//? A type import is erased and an `import()` runs later, so neither decides which facet finishes loading first.
const loadedByFacet = (facet: string) =>
  [...new Bun.Glob(`${facet}/**/*.{ts,tsx}`).scanSync({ cwd: root })]
    .filter((rel) => !testFile.test(rel) && !rel.endsWith(".bench.ts"))
    .flatMap((rel) =>
      transpilers[rel.endsWith(".tsx") ? "tsx" : "ts"]
        .scanImports(readFileSync(path.join(root, rel), "utf8"))
        .filter(({ kind }) => kind === "import-statement")
        .map(({ path: spec }) => ({ other: facetOf(rel, spec), line: `${rel} imports ${spec}` })),
    )
    .filter(({ other }) => other !== facet && facets.includes(other));

const renderingFacets = new Set(["store", "ui", "webkit"]);

const agenticImports = (facet: string) => {
  const found: string[] = [];
  for (const rel of new Bun.Glob(`${facet}/**/*.{ts,tsx}`).scanSync({ cwd: root })) {
    if (testFile.test(rel)) continue;
    for (const { fileName: spec } of ts.preProcessFile(readFileSync(path.join(root, rel), "utf8"), true, true)
      .importedFiles)
      if (/^use-agentic(\/|$)/.test(spec) && spec !== "use-agentic/wire") found.push(`${rel} imports ${spec}`);
  }
  return found;
};

describe("akanjs facets", () => {
  test("outside store, ui and webkit, import use-agentic only through use-agentic/wire", () => {
    expect(facets.filter((facet) => !renderingFacets.has(facet)).flatMap(agenticImports)).toEqual([]);
  });

  test("webkit hooks reach no ui component: ui builds on webkit, not the other way", () => {
    expect(facetImportsOf("webkit", "ui")).toEqual([]);
  });

  //? #350: a value import through a file's own barrel is a load-order cycle, and a type import hides its source.
  test("import their siblings by path, never through their own barrel", () => {
    expect(facets.length).toBeGreaterThan(5);
    expect(facets.flatMap(ownBarrelImports)).toEqual([]);
  });

  test("load one after another: none imports a facet that leads back to it", () => {
    const loaded = new Map(facets.map((facet) => [facet, Map.groupBy(loadedByFacet(facet), ({ other }) => other)]));
    const leadsTo = (from: string, goal: string) => {
      const seen = new Set([from]);
      for (const facet of seen) for (const other of loaded.get(facet)?.keys() ?? []) seen.add(other);
      return seen.has(goal);
    };
    const leadingBack = [...loaded].flatMap(([facet, others]) =>
      [...others]
        .filter(([other]) => leadsTo(other, facet))
        .map(([other, imports]) => `${facet} loads ${other} (${imports.length}): ${imports[0]?.line}`),
    );
    expect(loaded.get("ui")?.size).toBeGreaterThan(3);
    expect(leadingBack).toEqual([]);
  });
});
