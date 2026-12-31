import { describe, expect, test } from "bun:test";
import type { VerifyDiagnostic } from "@akanjs/devkit/verify/verifyDiagnostics";
import { VerifyReport, type VerifyResult } from "./verifyReport";

const diagnosticOf = (overrides: Partial<VerifyDiagnostic>): VerifyDiagnostic => ({
  step: "typecheck",
  file: "apps/minimal/lib/memo/memo.constant.ts",
  line: 21,
  col: 14,
  code: "TS2322",
  severity: "error",
  message: "Type 'string' is not assignable to type 'number'.",
  ...overrides,
});

const resultOf = (overrides: Partial<VerifyResult>): VerifyResult => ({
  ok: true,
  targets: ["minimal"],
  ms: 5800,
  steps: [
    { name: "sync", status: "pass", ms: 100, fixed: 0 },
    { name: "lint", status: "pass", ms: 700, fixed: 0 },
    { name: "typecheck", status: "pass", ms: 5000, fixed: 0 },
    { name: "build", status: "pass", ms: 2000, fixed: 0 },
  ],
  diagnostics: [],
  ...overrides,
});

describe("VerifyReport", () => {
  test("a clean run is one line, each step with its own duration", () => {
    expect(VerifyReport.text(resultOf({}))).toBe("verify ok · minimal · lint 0.7s typecheck 5.0s build 2.0s · 5.8s");
  });

  test("nothing changed is one line, which says that nothing was checked and how to check what is committed", () => {
    expect(VerifyReport.text(resultOf({ targets: [], steps: [] }))).toBe(
      "verify ok · nothing was checked: no uncommitted change under apps/, libs/ or pkgs/. To check committed work, name it: `akan verify <app-or-lib>`",
    );
  });

  test("a failure names each step's state, then one line per diagnostic, errors first", () => {
    const text = VerifyReport.text(
      resultOf({
        ok: false,
        steps: [
          { name: "sync", status: "pass", ms: 100, fixed: 0 },
          { name: "lint", status: "fail", ms: 700, fixed: 2 },
          { name: "typecheck", status: "fail", ms: 5000, fixed: 0 },
          { name: "build", status: "skip", ms: 0, fixed: 0 },
        ],
        diagnostics: [
          diagnosticOf({ step: "lint", severity: "warning", code: "lint/suspicious/noExplicitAny", message: "any" }),
          diagnosticOf({ step: "lint", file: "apps/minimal/main.ts", line: 2, col: 3, code: "lint/x", message: "x" }),
          diagnosticOf({}),
        ],
      }),
    );
    expect(text.split("\n")).toEqual([
      "verify fail · minimal · lint 1 error 0.7s · typecheck 1 error 5.0s · build skipped · fixed 2 files · 5.8s",
      "apps/minimal/main.ts:2:3 lint/x x",
      "apps/minimal/lib/memo/memo.constant.ts:21:14 TS2322 Type 'string' is not assignable to type 'number'.",
      "apps/minimal/lib/memo/memo.constant.ts:21:14 warning lint/suspicious/noExplicitAny any",
    ]);
  });

  test("groups one problem repeated across files and caps the listing", () => {
    const diagnostics = [
      diagnosticOf({ file: "apps/a.ts" }),
      diagnosticOf({ file: "apps/a.ts", line: 30 }),
      diagnosticOf({ file: "apps/b.ts" }),
      diagnosticOf({ file: "apps/c.ts" }),
      ...Array.from({ length: 25 }, (_, idx) => diagnosticOf({ code: `TS${idx}`, message: `m${idx}` })),
    ];
    const lines = VerifyReport.text(resultOf({ ok: false, diagnostics })).split("\n");
    expect(lines[1]).toBe(
      "apps/a.ts:21:14 (×4: :30, apps/b.ts, +1) TS2322 Type 'string' is not assignable to type 'number'.",
    );
    expect(lines).toHaveLength(1 + VerifyReport.defaultMax + 1);
    expect(lines.at(-1)).toBe("+6 more · akan verify --max 0");
    expect(VerifyReport.text(resultOf({ ok: false, diagnostics }), { max: 0 }).split("\n")).toHaveLength(27);
  });

  test("caps a line and keeps the whole report within its byte budget", () => {
    const fix = "Move the write into one service method behind one endpoint. ".repeat(10);
    const diagnostics = Array.from({ length: 40 }, (_, idx) =>
      diagnosticOf({ code: `akan.rule.${idx}`, message: "too long ".repeat(20), fix }),
    );
    const text = VerifyReport.text(resultOf({ ok: false, diagnostics }));
    for (const line of text.split("\n")) expect(line.length).toBeLessThanOrEqual(VerifyReport.lineMax);
    expect(new TextEncoder().encode(text).length).toBeLessThan(6_500);
  });

  test("ends a type error with its cause, and shortens the message rather than lose it", () => {
    const types = `{ ${"title: string; ".repeat(12)} }`;
    const diagnostics = ["note", "place"].map((field) =>
      diagnosticOf({
        code: "TS2345",
        message: `Argument of type '${types}' is not assignable to parameter of type 'DataInputOf<ItemInput, Item>'.`,
        detail: `  Types are incompatible.\n    Property '${field}' is missing in type '${types}' but required in type 'Item'.`,
      }),
    );
    const [, note = "", place = "", ...rest] = VerifyReport.text(resultOf({ ok: false, diagnostics })).split("\n");
    expect(note).toContain("memo.constant.ts:21:14 TS2345 Argument of type '{ title: string;");
    expect(note).toContain("… · Property 'note' is missing in type");
    expect(place).toContain("… · Property 'place' is missing in type");
    expect(note.length).toBe(VerifyReport.lineMax);
    expect(rest).toEqual([]);

    const short = diagnosticOf({ detail: "  Types of property 'a' are incompatible.\n    Type 'x' is not 'y'." });
    expect(VerifyReport.text(resultOf({ ok: false, diagnostics: [short] })).split("\n")[1]).toBe(
      "apps/minimal/lib/memo/memo.constant.ts:21:14 TS2322 Type 'string' is not assignable to type 'number'. · Type 'x' is not 'y'.",
    );
  });

  test("prints each diagnostic's fix", () => {
    const barrels = ["@apps/pokedex/common", "@libs/shared/srvkit"];
    const diagnostics = barrels.map((barrel, idx) =>
      diagnosticOf({
        step: "lint",
        file: `apps/pokedex/lib/_pokedex/file${idx}.ts`,
        code: "lint/style/noRestrictedImports",
        message: `deep import ${idx}`,
        fix: `import from "${barrel}"`,
      }),
    );
    const text = VerifyReport.text(resultOf({ ok: false, diagnostics }));
    for (const barrel of barrels) expect(text).toContain(`fix: import from "${barrel}"`);
  });

  describe("what two steps say of one place", () => {
    const place = { file: "tsconfig.json", line: 24, col: 5 };
    const cause = "Option 'baseUrl' has been removed.";
    const paths = `Use '"paths": {"*": ["./*"]}' instead.`;
    const checked = diagnosticOf({ ...place, code: "TS5102", message: cause, detail: `  ${paths}` });
    const linted = diagnosticOf({
      ...place,
      step: "lint",
      code: "typescript/tsconfig-error",
      message: `Invalid tsconfig, so the rules that read types skipped its files: ${cause}`,
      fix: paths,
    });
    const linesOf = (...diagnostics: VerifyDiagnostic[]) =>
      VerifyReport.text(resultOf({ ok: false, diagnostics }))
        .split("\n")
        .slice(1);

    test("is one line where it holds all the other says", () => {
      const line = `tsconfig.json:24:5 typescript/tsconfig-error ${linted.message} fix: ${paths}`;
      expect(linesOf(checked, linted)).toEqual([line]);
      expect(linesOf({ ...checked, severity: "warning" }, linted)).toEqual([line]);
    });

    test("stays two lines where something would be lost", () => {
      expect(linesOf(checked, { ...linted, fix: undefined })).toHaveLength(2);
      expect(linesOf(checked, { ...linted, line: 25 })).toHaveLength(2);
      expect(linesOf(checked, { ...linted, severity: "warning" })).toHaveLength(2);
      expect(linesOf(checked, { ...checked, code: "TS5101" })).toHaveLength(2);
    });

    test("is all in the JSON", () => {
      const { diagnostics } = JSON.parse(VerifyReport.json(resultOf({ diagnostics: [checked, linted] })));
      expect(diagnostics).toHaveLength(2);
    });
  });
});
