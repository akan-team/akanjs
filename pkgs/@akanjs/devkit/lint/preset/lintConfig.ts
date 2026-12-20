export type LintLevel = "off" | "warn" | "error";

export type LintRuleEntry = LintLevel | [LintLevel, ...unknown[]];

export type LintRules = Record<string, LintRuleEntry>;

export interface LintConfig {
  name?: string;
  files?: string[];
  ignores?: string[];
  plugins?: Record<string, object>;
  languageOptions?: { parser?: string };
  linterOptions?: { reportUnusedDisableDirectives?: LintLevel };
  rules?: LintRules;
}
