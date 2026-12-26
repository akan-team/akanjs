import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { CoverageReport } from "./CoverageReport";
import { CoverageSummary } from "./CoverageSummary";

const lcov = (file: string, hits: { [line: number]: number }) =>
  [`TN:`, `SF:${file}`, ...Object.entries(hits).map(([line, hit]) => `DA:${line},${hit}`), "end_of_record", ""].join(
    "\n",
  );

const reportOf = async (files: { [file: string]: string }) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "akan-coverage-"));
  try {
    for (const [file, text] of Object.entries(files)) await Bun.write(path.join(root, file), text);
    const report = await CoverageReport.read(root, path.join(root, "reports"));
    const runsOf = async (file: string) => Object.fromEntries(await report.linesOf(file));
    return {
      report,
      core: await runsOf("pkgs/core/index.ts"),
      other: files["pkgs/core/other.ts"] ? await runsOf("pkgs/core/other.ts") : {},
    };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
};

describe("CoverageReport", () => {
  test("counts a line as run when any suite ran it, from whichever folder the suite names the file", async () => {
    const { core } = await reportOf({
      "reports/coverage-core/pkgs/core/lcov.info": lcov("index.ts", { 1: 3, 2: 0, 4: 0 }),
      "reports/coverage-tool/pkgs/@scope/tool/lcov.info": lcov("../../core/index.ts", { 1: 0, 2: 1, 4: 0 }),
      "reports/coverage-conformance/pkgs/core/lists/lcov.info": lcov("index.ts", { 1: 1, 2: 0, 4: 0 }),
    });
    expect(core).toEqual({ 1: true, 2: true, 4: false });
  });

  test("adds what the processes a suite started ran, also of a file no suite loads itself", async () => {
    const { core, other } = await reportOf({
      "pkgs/core/other.ts":
        'export interface Shape {\n  side: number;\n}\nexport const area = (shape: Shape) => {\n  if (shape.side < 0) throw new Error("side");\n  return shape.side ** 2;\n};\nexport const never = () => {\n  return 1;\n};\n',
      "reports/coverage-core/pkgs/core/lcov.info": lcov("index.ts", { 1: 1, 2: 0, 3: 0, 4: 0 }),
      "reports/coverage-core/children/a.json": JSON.stringify({
        "pkgs/core/index.ts": "2,4",
        "pkgs/core/other.ts": "5-6,9",
      }),
      "reports/coverage-core/children/b.json": JSON.stringify({
        "pkgs/core/index.ts": "2-3",
        "pkgs/core/other.ts": "9",
      }),
    });
    expect(core).toEqual({ 1: true, 2: false, 3: true, 4: true });
    expect(other).toMatchObject({ 4: true, 5: true, 6: true, 9: false });
    expect(Object.keys(other)).not.toContain("2");
  });

  test("reads the code lines of a file no report has from its source, and none from one of types alone", async () => {
    const { report, core } = await reportOf({
      "pkgs/core/index.ts": "// a word\nexport const one = () => {\n  return 1;\n};\n",
      "pkgs/core/other.ts": "export interface Shape {\n  side: number;\n}\n",
      "reports/coverage-core/pkgs/core/lcov.info": lcov("math.ts", { 1: 1 }),
    });
    expect(report.isReported("pkgs/core/index.ts")).toBe(false);
    expect(Object.values(core).some(Boolean)).toBe(false);
    expect(Object.keys(core)).toEqual(expect.arrayContaining(["2", "3"]));
    expect(core).not.toHaveProperty("1");
  });

  test("measures the source of the packages, and no test, fixture or template", () => {
    const files = [
      "pkgs/akanjs/base/index.ts",
      "pkgs/@akanjs/devkit/templates/app/main.ts",
      "pkgs/akanjs/base/index.test.ts",
      "pkgs/akanjs/base/types.d.ts",
      "apps/akan/page/_index.tsx",
    ];
    expect(files.filter(CoverageReport.isSource)).toEqual(["pkgs/akanjs/base/index.ts"]);
  });
});

test("the summary sums each package, and names the new lines no test runs", () => {
  const markdown = CoverageSummary.markdown(
    [
      { file: "pkgs/core/index.ts", lines: 1200, run: 1199, isReported: true },
      { file: "pkgs/core/lost.ts", lines: 40, run: 0, isReported: false },
      { file: "pkgs/@scope/tool/index.ts", lines: 10, run: 10, isReported: true },
    ],
    [{ file: "pkgs/core/index.ts", added: 30, run: 10, missed: [3, 4, 5, 9], isUnder: true }],
  );
  expect(markdown).toContain(
    "| @scope/tool | 10 | 100.0% | 0 |\n| core | 1,240 | 96.6% | 1 (40 lines) |\n| **All** | 1,250",
  );
  expect(markdown).toContain("adds 30 lines of code to the packages, and tests run 33.3% of them.");
  expect(markdown).toContain("- **under the floor** `pkgs/core/index.ts`: 4 of 30, at 3-5, 9");
  expect(markdown).toContain("- `pkgs/core/lost.ts`: 40 of 40");
});
