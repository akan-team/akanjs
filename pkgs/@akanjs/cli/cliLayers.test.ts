import { describe, expect, test } from "bun:test";
import path from "node:path";

const cliDir = import.meta.dir;

const knownDebt = {
  "runner imports a script": ["subspace/subspace.runner.ts", "workflow/workflow.runner.ts"],
  "runner prompts": [
    "application/application.runner.ts",
    "cloud/cloud.runner.ts",
    "maintainer/akanRelease.runner.ts",
    "subspace/subspace.runner.ts",
  ],
  "command imports a runner": ["workspace/workspace.command.ts"],
};

const specifiersOf = (source: string) =>
  [...source.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*)["']([^"']+)["']/g)].map(([, specifier]) => specifier ?? "");

const violationsOf = async () => {
  const found: Record<keyof typeof knownDebt, string[]> = {
    "runner imports a script": [],
    "runner prompts": [],
    "command imports a runner": [],
  };
  for await (const scanned of new Bun.Glob("**/*.{command,runner}.ts").scan({ cwd: cliDir })) {
    const file = scanned.split(path.sep).join("/");
    if (/(^|\/)(node_modules|local)\//.test(file)) continue;
    const specifiers = specifiersOf(await Bun.file(path.join(cliDir, file)).text());
    if (file.endsWith(".runner.ts")) {
      if (specifiers.some((specifier) => /\.script$/.test(specifier))) found["runner imports a script"].push(file);
      if (specifiers.includes("@inquirer/prompts")) found["runner prompts"].push(file);
    } else if (specifiers.some((specifier) => /\.runner$/.test(specifier)))
      found["command imports a runner"].push(file);
  }
  for (const files of Object.values(found)) files.sort();
  return found;
};

describe("command, script and runner layers", () => {
  test("only the recorded files cross a layer, and a fixed one leaves the list", async () => {
    expect(await violationsOf()).toEqual(knownDebt);
  });

  test("reads static and lazy imports alike", () => {
    expect(
      specifiersOf(
        'import { A } from "./a.script";\nconst { B } = await import("../b/b.runner");\nimport type { C } from "c";',
      ),
    ).toEqual(["./a.script", "../b/b.runner", "c"]);
  });
});
