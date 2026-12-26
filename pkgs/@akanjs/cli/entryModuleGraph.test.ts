import { beforeAll, describe, expect, test } from "bun:test";
import { isBuiltin } from "node:module";
import path from "node:path";
import { type CommandModuleId, commandModuleIds } from "./commandModules";
import { EntryModuleGraph } from "./entryModuleGraph";

// These processes live for the whole dev session or spawn per build, so one stray barrel import costs 15-236 MB.
// Exact lists, not "nothing heavy": some entries legitimately need a heavy dependency. Shrinking a list is a win.
describe("dev entry module graphs", () => {
  let graph: EntryModuleGraph;
  beforeAll(async () => {
    graph = await EntryModuleGraph.create(import.meta.dir);
  });

  test("the cli entry asks which CLI runs before it loads a package", () => {
    // A global CLI that hands over is a start paid on top of the workspace's own.
    expect(graph.eagerExternals("index.js").filter((name) => !isBuiltin(name))).toEqual([]);
  });

  test("the commands' runner pulls nothing heavy at all", () => {
    // `akan start` never prompts and holds this process for the whole session; prompts are `import()`ed on first use.
    expect(graph.eagerHeavyDependencies(graph.chunkOf(path.join(import.meta.dir, "runCli.ts")))).toEqual([]);
  });

  test("the builder watcher pulls typescript and nothing else", () => {
    // `typescript` is expected: `getPageKeys` validates route exports in the watcher.
    expect(graph.eagerHeavyDependencies("incrementalBuilder.proc.js")).toEqual(["typescript"]);
  });

  test("the batch worker pulls the build stack but not the font subsetters", () => {
    // The worker exits per generation; what matters is that font subsetting stays lazy for a cache hit.
    expect(graph.eagerHeavyDependencies("buildBatch.proc.js")).toEqual([
      "@tailwindcss/node",
      "tailwindcss",
      "typescript",
    ]);
  });

  test("the typecheck worker pulls typescript alone", () => {
    expect(graph.eagerHeavyDependencies("typecheck.proc.js")).toEqual(["typescript"]);
  });

  test("no entry reaches the mobile or cloud stacks", () => {
    const neverEager = ["ink", "ssh2", "fonteditor-core", "subset-font", "fontaine"];
    for (const entry of ["index.js", "incrementalBuilder.proc.js", "buildBatch.proc.js", "typecheck.proc.js"]) {
      const eager = graph.eagerHeavyDependencies(entry).filter((dep) => neverEager.includes(dep));
      expect([entry, eager]).toEqual([entry, []]);
    }
  });

  // `akan <command>` evaluates only its module's chunk closure, so every command in it pays these, `--help` too.
  test("each command module pulls only the heavy stack listed for it", () => {
    const expected: Record<CommandModuleId, string[]> = {
      workspace: ["@inquirer/prompts", "typescript"],
      agent: ["@inquirer/prompts", "typescript"],
      code: [],
      // Eager on purpose: `start` and `sync` compile anyway, and loading typescript mid-sync left the host ~20 MB larger.
      application: ["@inquirer/prompts", "typescript"],
      native: ["@inquirer/prompts", "typescript"],
      update: [],
      db: ["@inquirer/prompts"],
      env: ["typescript"],
      locale: [],
      library: [],
      localRegistry: ["@inquirer/prompts", "typescript"],
      package: [],
      module: ["typescript"],
      page: [],
      context: ["@inquirer/prompts", "typescript"],
      cloud: ["@inquirer/prompts", "typescript"],
      maintainer: ["@inquirer/prompts", "typescript"],
      subspace: [],
      guideline: ["@inquirer/prompts"],
      scalar: ["typescript"],
      primitive: ["typescript"],
      quality: ["typescript"],
      verify: ["typescript"],
      repair: ["typescript"],
      workflow: ["typescript"],
      pipeline: [],
      tunnel: ["@inquirer/prompts"],
    };
    const root = path.resolve(import.meta.dir, "..");
    const actual = Object.fromEntries(
      commandModuleIds.map((id) => {
        const source = path.join(import.meta.dir, id, `${id}.command.ts`);
        const heavy = graph.eagerHeavyDependencies(graph.chunkOf(source)).map((dep) => {
          if (expected[id].includes(dep)) return dep;
          const chain = graph
            .importChain(source, dep)
            .map((step) => (path.isAbsolute(step) ? path.relative(root, step) : step));
          return `${dep} via ${chain.join(" > ")}`;
        });
        return [id, heavy];
      }),
    );
    expect(actual).toEqual(expected);
  });
});

describe("the closure an entry's chunks make", () => {
  test("goes through a chunk imported for its effects alone, not through `import()` or a text", () => {
    const outputs = {
      "index.js": '#!/usr/bin/env bun\nimport"./setup.js";import{a}from"./a.js";const late=()=>import("./late.js");\n',
      "setup.js": 'import "typescript";\n',
      "a.js": 'export const a = `import { x } from "ink";`;\n',
      "late.js": 'import "ssh2";\n',
    };
    expect(new EntryModuleGraph(new Map(Object.entries(outputs))).eagerExternals("index.js")).toEqual(["typescript"]);
  });
});
