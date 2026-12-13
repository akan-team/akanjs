import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

const packageDir = path.join(import.meta.dir, "..");
const akanjsDir = path.join(packageDir, "../akanjs");

const fileOf = (base: string) =>
  [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find(
    (candidate) => existsSync(candidate) && statSync(candidate).isFile(),
  );

const closureOf = (entry: string) => {
  const files = new Set<string>();
  const packages = new Set<string>();
  const queue = [entry];
  for (let file = queue.pop(); file; file = queue.pop()) {
    if (files.has(file)) continue;
    files.add(file);
    for (const { fileName: spec } of ts.preProcessFile(readFileSync(file, "utf8"), true, true).importedFiles) {
      const facet = /^akanjs\/(\w+)$/.exec(spec)?.[1];
      const target = spec.startsWith(".")
        ? fileOf(path.resolve(path.dirname(file), spec))
        : facet
          ? fileOf(path.join(akanjsDir, facet))
          : undefined;
      if (target) queue.push(target);
      else packages.add(spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : (spec.split("/")[0] ?? spec));
    }
  }
  return { files: [...files].map((file) => path.relative(packageDir, file)), packages: [...packages] };
};

describe("use-agentic/wire", () => {
  test("imports nothing that renders anywhere in its closure, as the server loop loads it", () => {
    const { files, packages } = closureOf(path.join(import.meta.dir, "index.ts"));
    expect(files.filter((file) => file.endsWith(".tsx"))).toEqual([]);
    expect(packages.filter((name) => /^(react|react-dom|@happy-dom)$/.test(name) || name.startsWith("react-"))).toEqual(
      [],
    );
    expect(files.filter((file) => !file.startsWith("wire/") && !file.startsWith("../akanjs/"))).toEqual([]);
  });

  test("imports no framework, as the package ships embedded with its own declaration build", () => {
    const { files, packages } = closureOf(path.join(import.meta.dir, "index.ts"));
    expect(files.filter((file) => file.startsWith("../akanjs/"))).toEqual([]);
    expect(packages.filter((name) => name === "akanjs" || name.startsWith("akanjs/"))).toEqual([]);
  });
});
