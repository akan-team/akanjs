import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { type LintFinding, LintReport } from "./lintReport";

const lintConfig = 'export default { rules: { "no-debugger": "error", "no-unused-vars": "warn" } };\n';
const bun = process.execPath;
const roots: string[] = [];
const workspaceOf = async (files: Record<string, string>) => {
  const root = await mkdtemp(path.join(tmpdir(), "akan-vscode-lint-"));
  roots.push(root);
  for (const [relative, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, relative)), { recursive: true });
    await writeFile(path.join(root, relative), text);
  }
  return root;
};
const textAt = (text: string, { start, end }: LintFinding) => {
  const lines = text.replace(/^\uFEFF/, "").split(/\r\n|\n/);
  return start.line === end.line ? lines[start.line]?.slice(start.character, end.character) : undefined;
};

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("LintReport", () => {
  test("names a rule the way a suppression comment does", () => {
    expect(LintReport.ruleIdOf("akan(no-web-storage)")).toBe("akan/no-web-storage");
    expect(LintReport.ruleIdOf("eslint(no-unused-vars)")).toBe("eslint/no-unused-vars");
    expect(LintReport.ruleIdOf("typescript-eslint(no-explicit-any)")).toBe("typescript-eslint/no-explicit-any");
    expect(LintReport.ruleIdOf("no-code")).toBe("no-code");
  });

  test("finds the report after other output, and none in output without one", () => {
    expect(
      LintReport.parse('$ bun lint\n{ "diagnostics": [{"message": "m"}, 3],\n  "number_of_files": 1\n}\n'),
    ).toEqual([{ message: "m" }]);
    expect(LintReport.parse('{ "number_of_files": 1 }')).toBeNull();
    expect(LintReport.parse("error: Cannot load the configuration file\n")).toBeNull();
  });

  test("turns a UTF-8 byte span into the editor's UTF-16 range on a line holding Korean text", () => {
    const text = 'const 이름 = "한글 텍스트"; debugger;\nexport const b = 1;\n';
    const findings = LintReport.findingsOf(
      [
        {
          message: "Variable '이름' is declared but never used.",
          help: "Consider removing this declaration.",
          code: "eslint(no-unused-vars)",
          url: "https://oxc.rs/docs/guide/usage/linter/rules/eslint/no-unused-vars.html",
          severity: "warning",
          labels: [{ span: { offset: 6, length: 6, line: 1 } }],
        },
        {
          message: "`debugger` statement is not allowed",
          code: "eslint(no-debugger)",
          severity: "error",
          labels: [{ span: { offset: 35, length: 9, line: 1 } }],
        },
      ],
      text,
    );
    expect(findings).toEqual([
      {
        severity: "warning",
        message: "Variable '이름' is declared but never used.",
        help: "Consider removing this declaration.",
        rule: "eslint/no-unused-vars",
        url: "https://oxc.rs/docs/guide/usage/linter/rules/eslint/no-unused-vars.html",
        start: { line: 0, character: 6 },
        end: { line: 0, character: 8 },
      },
      {
        severity: "error",
        message: "`debugger` statement is not allowed",
        rule: "eslint/no-debugger",
        start: { line: 0, character: 21 },
        end: { line: 0, character: 30 },
      },
    ]);
    expect(findings.map((finding) => textAt(text, finding))).toEqual(["이름", "debugger;"]);
  });

  test("counts lines across CRLF, a byte order mark and an astral character", () => {
    const text = '\uFEFFdebugger;\r\nconst s = "한🙂";debugger;\r\n';
    const bytes = Buffer.from(text, "utf8");
    expect(LintReport.positionAt(bytes, 3)).toEqual({ line: 0, character: 0 });
    const second = bytes.indexOf("debugger", 4);
    expect(LintReport.positionAt(bytes, second)).toEqual({ line: 1, character: 16 });
    expect(LintReport.positionAt(bytes, bytes.length + 10)).toEqual({ line: 2, character: 0 });
  });

  test("places a finding without a span at the start of its line, or of the file", () => {
    const [onLine, nowhere] = LintReport.findingsOf(
      [
        { message: "a", labels: [{ span: { line: 3 } }] },
        { message: "b", url: "javascript:alert(1)" },
      ],
      "a\nb\nc\n",
    );
    expect(onLine).toEqual({
      severity: "warning",
      message: "a",
      start: { line: 2, character: 0 },
      end: { line: 2, character: 0 },
    });
    expect(nowhere).toEqual({
      severity: "warning",
      message: "b",
      start: { line: 0, character: 0 },
      end: { line: 0, character: 0 },
    });
  });

  test("lints one saved file through bun lint and places each finding on its text", async () => {
    const text = 'const 이름 = "한글 텍스트"; debugger;\nexport const b = 1;\ndebugger;\n';
    const root = await workspaceOf({
      "oxlint.config.ts": lintConfig,
      "package.json": JSON.stringify({ scripts: { lint: "echo a-script-ran" } }),
      "src/a.ts": text,
      "src/other.ts": "debugger;\n",
    });
    const outcome = await LintReport.run({ bun, root, fileName: path.join(root, "src", "a.ts") });
    const findings = outcome && "findings" in outcome ? outcome.findings : [];
    expect(
      findings
        .map((finding) => [finding.rule, finding.severity, finding.start.line, textAt(text, finding)])
        .sort((a, b) => Number(a[2]) - Number(b[2]) || String(a[0]).localeCompare(String(b[0]))),
    ).toEqual([
      ["eslint/no-debugger", "error", 0, "debugger;"],
      ["eslint/no-unused-vars", "warning", 0, "이름"],
      ["eslint/no-debugger", "error", 2, "debugger;"],
    ]);
    expect(findings.every((finding) => finding.url?.startsWith("https://"))).toBe(true);
  });

  test("reports no findings for a clean file or one deleted since it was saved", async () => {
    const root = await workspaceOf({ "oxlint.config.ts": lintConfig, "src/a.ts": "export const a = 1;\n" });
    expect(await LintReport.run({ bun, root, fileName: path.join(root, "src", "a.ts") })).toEqual({ findings: [] });
    expect(await LintReport.run({ bun, root, fileName: path.join(root, "src", "gone.ts") })).toEqual({ findings: [] });
  });

  test("acts only where the workspace has an oxlint.config.ts, and never starts bun for an env file", async () => {
    const root = await workspaceOf({
      "oxlint.config.ts": lintConfig,
      "apps/shop/env/env.server.debug.ts": 'debugger;\nexport const env = { secret: "s3cr3t" };\n',
    });
    const noBun = path.join(root, "no-such-bun");
    const envFile = path.join(root, "apps/shop/env/env.server.debug.ts");
    expect(LintReport.accepts(root, envFile)).toBe(false);
    expect(await LintReport.run({ bun: noBun, root, fileName: envFile })).toBeNull();
    expect(await LintReport.run({ bun: noBun, root, fileName: path.join(tmpdir(), "elsewhere.ts") })).toBeNull();

    const bare = await workspaceOf({ "a.ts": "debugger;\n" });
    expect(LintReport.isConfigured(bare)).toBe(false);
    expect(await LintReport.run({ bun: noBun, root: bare, fileName: path.join(bare, "a.ts") })).toBeNull();
  });

  test("says why there is no report without quoting the config's source", async () => {
    const root = await workspaceOf({
      "oxlint.config.ts": 'const token = "s3cr3t-value";\nexport default (;\n',
      "a.ts": "debugger;\n",
    });
    const outcome = await LintReport.run({ bun, root, fileName: path.join(root, "a.ts") });
    expect(outcome && "error" in outcome ? outcome.error : "").toContain("Cannot load the configuration file");
    expect(JSON.stringify(outcome)).not.toContain("s3cr3t");
    expect(JSON.stringify(outcome)).not.toContain("export default");

    const silent = { stdout: "", stderr: "" };
    expect(LintReport.errorOf({ ...silent, code: 1 })).toBe("bun lint exited with 1 and gave no report.");
    expect(LintReport.errorOf({ ...silent, code: null })).toBe("bun lint did not finish.");
    expect(
      LintReport.errorOf({
        code: 1,
        stdout: "error: Cannot load the configuration file apps/shop/env/env.server.ts:\n1 | secret\n",
        stderr: "",
      }),
    ).toBe("bun lint exited with 1 and gave no report.");
  });
});
