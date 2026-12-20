import { describe, expect, test } from "bun:test";
import { BiomeIgnoreMigration } from "./biomeIgnoreMigration";
import { biomeRuleCounterparts } from "./biomeRuleCounterparts";
import { akanLintPlugin } from "./plugin";

const source = (...lines: string[]) => lines.join("\n");

describe("BiomeIgnoreMigration", () => {
  test("writes the rule the linter reports on the line a comment covers, in the comment's own form", () => {
    const { text, converted, left } = BiomeIgnoreMigration.rewrite(
      source(
        "// biome-ignore lint/suspicious/noExplicitAny: the vendor types it so",
        "export const a: any = 1;",
        "  /* biome-ignore lint/security/noDangerouslySetInnerHtml: sanitized above */",
        "  <p dangerouslySetInnerHTML={html} />;",
        "    {/* biome-ignore lint/plugin: the brand mark keeps its colour */}",
        '    <path fill="#4285F4" />',
      ),
      [
        { line: 2, rule: "typescript/no-explicit-any" },
        { line: 4, rule: "react/no-danger" },
        { line: 6, rule: "akan/no-attribute-color" },
        { line: 6, rule: "eslint/no-console" },
      ],
    );
    expect(text).toBe(
      source(
        "// eslint-disable-next-line typescript/no-explicit-any -- the vendor types it so",
        "export const a: any = 1;",
        "  /* eslint-disable-next-line react/no-danger -- sanitized above */",
        "  <p dangerouslySetInnerHTML={html} />;",
        "    {/* eslint-disable-next-line akan/no-attribute-color -- the brand mark keeps its colour */}",
        '    <path fill="#4285F4" />',
      ),
    );
    expect([converted, left]).toEqual([3, []]);
  });

  test("makes one directive of comments stacked on a line, and of a comment naming two rules", () => {
    const findings = [
      { line: 3, rule: "unicorn/no-document-cookie" },
      { line: 3, rule: "akan/no-document-cookie" },
    ];
    const stacked = BiomeIgnoreMigration.rewrite(
      source(
        "// biome-ignore lint/plugin: the refresh runs before the client boots",
        "// biome-ignore lint/suspicious/noDocumentCookie: no Cookie Store API in the WebView",
        "document.cookie = token;",
      ),
      findings,
    );
    expect(stacked.text).toBe(
      source(
        "// eslint-disable-next-line akan/no-document-cookie, unicorn/no-document-cookie -- the refresh runs before the client boots; no Cookie Store API in the WebView",
        "document.cookie = token;",
      ),
    );
    expect(stacked.converted).toBe(2);

    const combined = BiomeIgnoreMigration.rewrite(
      source(
        "",
        "// biome-ignore lint/plugin lint/suspicious/noDocumentCookie: before boot",
        "document.cookie = token;",
      ),
      findings,
    );
    expect(combined.text).toBe(
      source(
        "",
        "// eslint-disable-next-line unicorn/no-document-cookie, akan/no-document-cookie -- before boot",
        "document.cookie = token;",
      ),
    );
  });

  test("turns a whole-file comment into a block comment naming every rule it silenced", () => {
    const { text } = BiomeIgnoreMigration.rewrite(
      source("// biome-ignore-all lint/plugin: the v1 pages keep their palette", "export const a = 1;"),
      [
        { line: 40, rule: "akan/no-raw-palette-class" },
        { line: 52, rule: "akan/no-raw-palette-class" },
        { line: 60, rule: "akan/no-arbitrary-color" },
        { line: 61, rule: "eslint/no-console" },
      ],
    );
    expect(text).toBe(
      source(
        "/* eslint-disable akan/no-raw-palette-class, akan/no-arbitrary-color -- the v1 pages keep their palette */",
        "export const a = 1;",
      ),
    );
  });

  test("leaves a comment it cannot place, saying whether the linter reports nothing or reports further down", () => {
    const text = source(
      "// biome-ignore lint/complexity/noThisInStatic: the subclass is the receiver",
      "static of() {}",
      "// biome-ignore lint/suspicious/noExplicitAny: the handler takes anything",
      "export const on = (",
      "  handler: (value: any) => void,",
      ") => handler;",
      "// biome-ignore lint/plugin: stacked above one that converts",
      "// biome-ignore lint/suspicious/noConsole: the CLI prints here",
      "console.log(1);",
    );
    const result = BiomeIgnoreMigration.rewrite(text, [
      { line: 5, rule: "typescript/no-explicit-any" },
      { line: 9, rule: "eslint/no-console" },
    ]);
    expect(result.left).toEqual([
      { line: 1, biomeRule: "lint/complexity/noThisInStatic", why: "no-finding" },
      {
        line: 3,
        biomeRule: "lint/suspicious/noExplicitAny",
        why: "not-adjacent",
        finding: { line: 5, rule: "typescript/no-explicit-any" },
      },
      { line: 7, biomeRule: "lint/plugin", why: "no-finding" },
    ]);
    expect(result.converted).toBe(1);
    expect(result.text).toBe(
      text.replace(
        "// biome-ignore lint/suspicious/noConsole: the CLI prints here",
        "// eslint-disable-next-line eslint/no-console -- the CLI prints here",
      ),
    );
  });

  test("gives a finding to the nearest comment above it, and names lines as the rewritten file has them", () => {
    const result = BiomeIgnoreMigration.rewrite(
      source(
        "// biome-ignore lint/plugin: stacked, the cookie",
        "// biome-ignore lint/suspicious/noConsole: stacked, the trace",
        "console.log(document.cookie);",
        "// biome-ignore lint/suspicious/noExplicitAny: the cast went away",
        "const size = 1;",
        "// biome-ignore lint/suspicious/noExplicitAny: a blank line slipped in",
        "",
        "const cast = value as any;",
      ),
      [
        { line: 3, rule: "akan/no-document-cookie" },
        { line: 3, rule: "eslint/no-console" },
        { line: 8, rule: "typescript/no-explicit-any" },
      ],
    );
    expect(result.left).toEqual([
      { line: 3, biomeRule: "lint/suspicious/noExplicitAny", why: "no-finding" },
      {
        line: 5,
        biomeRule: "lint/suspicious/noExplicitAny",
        why: "not-adjacent",
        finding: { line: 7, rule: "typescript/no-explicit-any" },
      },
    ]);
    expect(result.text.split("\n")[6]).toBe("const cast = value as any;");
  });

  test("lists a range suppression and leaves both of its comments", () => {
    const text = source(
      "// biome-ignore-start lint/suspicious/noExplicitAny: the legacy rows are untyped",
      "const row = value as any;",
      "// biome-ignore-end lint/suspicious/noExplicitAny: the legacy rows are untyped",
      "// biome-ignore-start format: a table kept in columns",
      "const table = [1,  2];",
      "// biome-ignore-end format: a table kept in columns",
    );
    expect(BiomeIgnoreMigration.rewrite(text, [{ line: 2, rule: "typescript/no-explicit-any" }])).toEqual({
      text,
      converted: 0,
      left: [{ line: 1, biomeRule: "lint/suspicious/noExplicitAny", why: "range" }],
    });
  });

  test("keeps a comment the formatter still reads, and changes nothing on a second pass", () => {
    const kept = source(
      "// biome-ignore format: a table kept in columns",
      "const table = [1,  2];",
      "// biome-ignore lint/nursery/useSortedClasses: the order is the cascade",
      'const cls = cn("b a");',
      "// biome-ignore assist/source/organizeImports: side effects first",
      'import "./polyfill";',
    );
    expect(BiomeIgnoreMigration.rewrite(kept, [{ line: 2, rule: "eslint/no-console" }])).toEqual({
      text: kept,
      converted: 0,
      left: [],
    });

    const findings = [{ line: 2, rule: "typescript/no-explicit-any" }];
    const once = BiomeIgnoreMigration.rewrite(
      source("// biome-ignore lint/suspicious/noExplicitAny: vendor", "export const a: any = 1;"),
      findings,
    );
    expect(BiomeIgnoreMigration.rewrite(once.text, findings)).toEqual({ text: once.text, converted: 0, left: [] });
  });

  test("maps a Biome rule only to rules that exist, the akan ones by their own name", () => {
    const akanRules = new Set(Object.keys(akanLintPlugin.rules).map((id) => `akan/${id}`));
    const targets = Object.values(biomeRuleCounterparts).flatMap((rules) => rules ?? []);
    expect(targets.length).toBeGreaterThan(100);
    expect(targets.filter((rule) => !/^[a-z-]+(?::[a-z]+)?\/[a-z-]+$/.test(rule))).toEqual([]);
    expect(targets.filter((rule) => rule.startsWith("akan/") && !akanRules.has(rule))).toEqual([]);
  });
});
