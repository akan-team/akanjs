import { afterAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SuiteFiles } from "./SuiteFiles";

const cwd = await mkdtemp(path.join(os.tmpdir(), "akan-suite-files-"));
afterAll(async () => await rm(cwd, { recursive: true, force: true }));
for (const file of [
  "sql/lists.conformance.test.ts",
  "sql/lists.test.ts",
  "sql/lists.conformance.bench.ts",
  "document/insightQuery.test.tsx",
  "node_modules/other/any.conformance.test.ts",
])
  await Bun.write(path.join(cwd, file), "");

describe("SuiteFiles", () => {
  test("takes the test files that have a suite's name in their path, and no dependency's", () => {
    expect(SuiteFiles.in(cwd, ["conformance", "insightQuery"])).toEqual([
      "document/insightQuery.test.tsx",
      "sql/lists.conformance.test.ts",
    ]);
  });

  test("refuses a run that would leave a suite out or have no file at all", () => {
    expect(() => SuiteFiles.in(cwd, ["conformance", "renamed"])).toThrow("has renamed in its path");
    expect(() => SuiteFiles.in(cwd, [])).toThrow("No test file");
  });

  test("finds every suite of the framework", () => {
    expect(SuiteFiles.in(path.resolve(import.meta.dir, "../../../pkgs/akanjs")).length).toBeGreaterThan(30);
  });
});
