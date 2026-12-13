import { describe, expect, test } from "bun:test";
import { tmpdir } from "node:os";
import path from "node:path";
import { hasBiome } from "../test/testHelpers";
import { type BiomeReport, Linter, parseBiomeReport } from "./linter";

const reportOf = (diagnostics: BiomeReport["diagnostics"]): string =>
  JSON.stringify({ summary: { errors: diagnostics?.length ?? 0, warnings: 0 }, diagnostics });

const oneDiagnostic: BiomeReport["diagnostics"] = [
  {
    severity: "error",
    message: "Unexpected any",
    category: "lint/suspicious/noExplicitAny",
    location: { path: "apps/demo/ui/Card.tsx", start: { line: 3, column: 10 } },
  },
];

describe("parseBiomeReport", () => {
  test("reads a report that is the whole output", () => {
    const report = parseBiomeReport(reportOf(oneDiagnostic));
    expect(report.diagnostics).toHaveLength(1);
    expect(report.diagnostics?.[0]?.category).toBe("lint/suspicious/noExplicitAny");
    expect(report.summary?.errors).toBe(1);
  });

  test("reads a report behind leading text", () => {
    const output = `Skipped 3 files.\n${reportOf(oneDiagnostic)}`;
    expect(parseBiomeReport(output).diagnostics).toHaveLength(1);
  });

  test("reads a report behind leading text that carries a brace", () => {
    // Biome prints configuration and IO diagnostics onto the report's stream, and they quote source and config.
    const output = [
      "configuration/deserialize: unknown key `overrides[0].includes { }`",
      "  the file `biome.jsonc` cannot be read",
      reportOf(oneDiagnostic),
    ].join("\n");
    expect(parseBiomeReport(output).diagnostics).toHaveLength(1);
  });

  test("skips a complete JSON object in leading text that is not a report", () => {
    const output = `hint: try {"linter":{"enabled":true}} in your config\n${reportOf(oneDiagnostic)}`;
    const report = parseBiomeReport(output);
    expect(report.diagnostics).toHaveLength(1);
    expect(report.summary?.errors).toBe(1);
  });

  test("reads a report followed by trailing text", () => {
    const output = `${reportOf(oneDiagnostic)}\nChecked 12 files in 40ms. Found 1 error.`;
    expect(parseBiomeReport(output).diagnostics).toHaveLength(1);
  });

  test("keeps a diagnostic whose message contains braces and quotes", () => {
    const message = 'Replace {" a "} with { " a " } — the `{}` object syntax is not allowed';
    const report = parseBiomeReport(reportOf([{ severity: "error", message }]));
    expect(report.diagnostics?.[0]?.message).toBe(message);
  });

  test("keeps a diagnostic whose message ends in an escaped backslash before the closing quote", () => {
    const message = "path separator is \\\\";
    const report = parseBiomeReport(reportOf([{ severity: "warning", message }]));
    expect(report.diagnostics?.[0]?.message).toBe(message);
    expect(report.diagnostics).toHaveLength(1);
  });

  test("accepts a report carrying only a summary", () => {
    expect(parseBiomeReport('{"summary":{"errors":0,"warnings":0}}').summary?.errors).toBe(0);
  });

  test("throws the output when it holds no JSON at all", () => {
    expect(() => parseBiomeReport("biome: command not found\n")).toThrow("biome: command not found");
  });

  test("throws the output when the only brace never closes", () => {
    expect(() => parseBiomeReport('internal error: {"diagnostics":[')).toThrow("internal error");
  });

  test("throws a named error for empty output", () => {
    expect(() => parseBiomeReport("   \n")).toThrow("No Biome JSON output");
  });
});

describe("Linter", () => {
  //? Biome 2.5.15 scans the whole repository before it lints the file: about 6 s on a 4-core Linux runner.
  test.skipIf(!hasBiome || process.platform === "win32")(
    "runs Biome where no node is on PATH",
    async () => {
      const pathBefore = process.env.PATH;
      process.env.PATH = path.join(tmpdir(), "akan-path-without-node");
      try {
        const { lintRoot, configPath } = new Linter(import.meta.dir);
        const { stdout, exitCode } = await Linter.check({
          root: lintRoot,
          targets: [path.relative(lintRoot, path.join(import.meta.dir, "linter.ts"))],
          configPath,
          write: false,
        });
        expect(exitCode).toBe(0);
        expect(parseBiomeReport(stdout).diagnostics?.filter(({ severity }) => severity === "error")).toEqual([]);
      } finally {
        process.env.PATH = pathBefore;
      }
    },
    30_000,
  );

  test("splits path arguments into batches that stay under the command-line budget", () => {
    const args = Array.from({ length: 10 }, (_, idx) => `apps/demo/lib/file${idx}.ts`);
    const batches = Linter.batchArgs(args, 100);
    expect(batches.flat()).toEqual(args);
    expect(batches.length).toBeGreaterThan(1);
    for (const batch of batches) expect(batch.reduce((sum, arg) => sum + arg.length + 3, 0)).toBeLessThanOrEqual(100);
  });

  test("keeps an argument longer than the budget in a batch of its own", () => {
    expect(Linter.batchArgs(["a".repeat(50), "b", "c"], 10)).toEqual([["a".repeat(50)], ["b", "c"]]);
  });
});
