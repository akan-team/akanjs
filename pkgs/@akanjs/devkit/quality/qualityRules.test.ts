import { describe, expect, test } from "bun:test";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { moduleRoles } from "akanjs/common";
import { rootAllowedDirs } from "../workspace/workspaceLayout";
import { QualityRules } from "./qualityRules";
import { RuntimeMarkerReach } from "./runtimeMarkerReach";
import { RuntimeScopeReport } from "./runtimeScopeReport";

const repoRoot = path.resolve(import.meta.dir, "../../../..");
const docsPage = path.join(repoRoot, "apps/akan/page/(docs)/references/cli/quality.tsx");
const scanScopes = "agent|comment|convention|file|global|layout|save|ssr";
const ruleIds = QualityRules.table.map(({ rule }) => rule);
const runtimeNotes = [RuntimeScopeReport.rule, RuntimeScopeReport.constantsRule, RuntimeMarkerReach.rule];

describe("QualityRules", () => {
  test("names each rule once, under the scope its id carries", () => {
    expect(new Set(ruleIds).size).toBe(ruleIds.length);
    for (const { rule, scope } of QualityRules.table)
      if (rule !== "akan.baseline.exceptions") expect(rule.split(".")[1]).toBe(scope);
    expect(ruleIds.filter((rule) => rule.startsWith("akan.convention."))).toEqual(
      moduleRoles.map((role) => `akan.convention.${role}`),
    );
  });

  test("holds every rule id a scanner writes down", async () => {
    const dirs = [import.meta.dir, path.resolve(import.meta.dir, "../workspace")];
    const literal = new RegExp(`"(akan\\.(?:${scanScopes})\\.[a-z-]+)"`, "g");
    const written = new Set<string>();
    for (const dir of dirs)
      for (const file of await readdir(dir)) {
        if (!file.endsWith(".ts") || /\.(test|fixture)\.ts$/.test(file) || file === "qualityRules.ts") continue;
        for (const [, rule] of (await Bun.file(path.join(dir, file)).text()).matchAll(literal)) written.add(rule ?? "");
      }
    expect(written.size).toBeGreaterThan(20);
    expect([...written].filter((rule) => !ruleIds.includes(rule))).toEqual([]);
  });

  test("builds the root layout fixes from the folders the layout allows", () => {
    for (const type of ["app", "lib"] as const) {
      const fix = QualityRules.fixOf(`akan.layout.${type}-root-folder`) ?? "";
      for (const dir of rootAllowedDirs[type]) if (!dir.startsWith(".")) expect(fix).toContain(dir);
    }
    expect(QualityRules.fixOf("akan.layout.app-root-file")).toContain("native, page, plugin");
    expect(QualityRules.fixOf("akan.layout.lib-root-file")).toContain("script");
    expect(QualityRules.fixOf("akan.layout.lib-facet-file")).toContain("option.ts");
    expect(QualityRules.fixOf("akan.convention.service")).toContain("allowed declarations");
  });

  test("the docs page names every rule of the table, and no scan rule the table does not hold", async () => {
    const page = await Bun.file(docsPage).text();
    const named = new Set([...page.matchAll(/akan\.[a-z]+\.[a-z-]+/g)].map(([rule]) => rule));
    const pageNames = (rule: string) =>
      named.has(rule) ||
      (rule.startsWith("akan.convention.") && page.includes("akan.convention.<role>")) ||
      (rule.startsWith("akan.ssr.") && page.includes("akan.ssr.*"));
    expect(ruleIds.filter((rule) => !pageNames(rule))).toEqual([]);

    const scanRule = new RegExp(`^akan\\.(?:${scanScopes})\\.`);
    const unknown = [...named].filter(
      (rule) => scanRule.test(rule) && !ruleIds.includes(rule) && !runtimeNotes.includes(rule),
    );
    expect(unknown).toEqual([]);
    for (const rule of runtimeNotes) expect(named.has(rule)).toBe(true);
  });

  test("the docs page gives the file length the scan warns at", async () => {
    const page = await Bun.file(docsPage).text();
    expect(page).toContain(`over ${QualityRules.maxFileLines.toLocaleString("en-US")} lines`);
    expect(page).toContain(`Keep single files under ${QualityRules.maxFileLines} lines.`);
  });
});
