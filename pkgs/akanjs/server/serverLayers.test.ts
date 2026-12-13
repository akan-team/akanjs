import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

const packageRoot = path.resolve(import.meta.dir, "..");
const testFile = /\.(test|spec|fixture)\.tsx?$/;
const layers = ["browser", "shared", "worker", "web"] as const;
type Layer = (typeof layers)[number];

interface FileImport {
  spec: string;
  typeOnly: boolean;
}

const importsOf = (file: string): FileImport[] => {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const found: FileImport[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause;
      const bindings = clause?.namedBindings;
      const namedTypesOnly =
        !!bindings &&
        ts.isNamedImports(bindings) &&
        !clause.name &&
        bindings.elements.length > 0 &&
        bindings.elements.every((element) => element.isTypeOnly);
      found.push({ spec: node.moduleSpecifier.text, typeOnly: !!clause?.isTypeOnly || namedTypesOnly });
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      found.push({ spec: node.moduleSpecifier.text, typeOnly: node.isTypeOnly });
    } else if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === "require")) &&
      node.arguments[0] &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      found.push({ spec: node.arguments[0].text, typeOnly: false });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
};

const resolveRelative = (from: string, spec: string) => {
  const base = path.resolve(path.dirname(from), spec);
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`])
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  return base;
};

const relOf = (file: string) => path.relative(packageRoot, file).split(path.sep).join("/");
const layerOf = (rel: string): Layer | "server" | "other" => {
  const [facet, layer] = rel.split("/");
  if (facet !== "server") return "other";
  return (layers as readonly string[]).includes(layer ?? "") ? (layer as Layer) : "server";
};
const sourcesOf = (layer: Layer) =>
  [...new Bun.Glob(`server/${layer}/**/*.{ts,tsx}`).scanSync({ cwd: packageRoot })]
    .filter((rel) => !testFile.test(rel))
    .map((rel) => path.join(packageRoot, rel));

interface Edge {
  from: string;
  spec: string;
  target: string;
  typeOnly: boolean;
}

const edgesOf = (file: string): Edge[] =>
  importsOf(file).map(({ spec, typeOnly }) => ({
    from: relOf(file),
    spec,
    target: spec.startsWith(".") ? relOf(resolveRelative(file, spec)) : spec,
    typeOnly,
  }));

const show = ({ from, spec }: Edge) => `${from} imports ${spec}`;
const intoLayers = (edges: Edge[], forbidden: Layer[]) =>
  edges.filter(({ target }) => (forbidden as string[]).includes(layerOf(target))).map(show);

const browserUnsafeFacets = new Set(["server", "service", "document"]);
const browserUnsafe = ({ spec, target }: Edge) => {
  if (spec.startsWith("node:") || spec === "bun" || spec.startsWith("bun:")) return true;
  const facet = spec.startsWith(".") ? target.split("/")[0] : spec.startsWith("akanjs/") ? spec.split("/")[1] : null;
  if (facet === "server") return !["browser", "shared"].includes(layerOf(target));
  return facet !== null && facet !== undefined && browserUnsafeFacets.has(facet);
};

const browserBundleReach = () => {
  const seen = new Set<string>();
  const queue = sourcesOf("browser");
  const unsafe: string[] = [];
  while (queue.length) {
    const file = queue.pop() as string;
    if (seen.has(file)) continue;
    seen.add(file);
    for (const edge of edgesOf(file)) {
      if (edge.typeOnly) continue;
      if (browserUnsafe(edge)) unsafe.push(show(edge));
      else if (edge.spec.startsWith(".")) queue.push(path.join(packageRoot, edge.target));
    }
  }
  return unsafe;
};

describe("server layers", () => {
  test("each of server/browser, shared, worker and web holds source files", () => {
    for (const layer of layers) expect(sourcesOf(layer).length).toBeGreaterThan(0);
  });

  test("browser/ imports only itself, shared/ and the browser-safe facets", () => {
    expect(sourcesOf("browser").flatMap(edgesOf).filter(browserUnsafe).map(show)).toEqual([]);
  });

  test("what the browser bundle loads reaches no server-only code, through any facet", () => {
    expect(browserBundleReach()).toEqual([]);
  });

  test("shared/ imports none of browser/, worker/ and web/", () => {
    expect(intoLayers(sourcesOf("shared").flatMap(edgesOf), ["browser", "worker", "web"])).toEqual([]);
  });

  test("worker/ imports no web/, and browser/ only for the types of the client components it references", () => {
    const edges = sourcesOf("worker").flatMap(edgesOf);
    expect(intoLayers(edges, ["web"])).toEqual([]);
    expect(
      intoLayers(
        edges.filter(({ typeOnly }) => !typeOnly),
        ["browser"],
      ),
    ).toEqual([]);
  });

  test("web/ imports no browser/, and worker/ only for types", () => {
    const edges = sourcesOf("web").flatMap(edgesOf);
    expect(intoLayers(edges, ["browser"])).toEqual([]);
    expect(
      intoLayers(
        edges.filter(({ typeOnly }) => !typeOnly),
        ["worker"],
      ),
    ).toEqual([]);
  });
});
