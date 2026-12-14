import { describe, expect, test } from "bun:test";
import path from "node:path";

//? A pipeline runner bundles `@akanjs/devkit/pipeline/plan` into its server, which the compiler and executors cannot enter.
const transpiler = new Bun.Transpiler({ loader: "ts" });

describe("the pipeline plan entry", () => {
  test("loads the plan contract alone and no package at run time", async () => {
    const files = new Set<string>();
    const packages = new Set<string>();
    const queue = [path.join(import.meta.dir, "plan.ts")];
    for (let file = queue.pop(); file; file = queue.pop()) {
      if (files.has(file)) continue;
      files.add(file);
      for (const { path: specifier } of transpiler.scanImports(await Bun.file(file).text())) {
        if (specifier.startsWith(".")) queue.push(`${path.resolve(path.dirname(file), specifier)}.ts`);
        else packages.add(specifier);
      }
    }
    expect(new Set([...files].map((file) => path.basename(file)))).toEqual(
      new Set([
        "PipelineNames.ts",
        "PipelinePattern.ts",
        "PipelinePlanSchema.ts",
        "PipelineValueReader.ts",
        "pipelinePlan.ts",
        "plan.ts",
      ]),
    );
    expect([...packages]).toEqual([]);
  });
});
