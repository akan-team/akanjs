export type LintLevel = "off" | "warn" | "error";

export type LintRuleEntry = LintLevel | [LintLevel, ...unknown[]];

export type LintRules = Record<string, LintRuleEntry>;

export interface LintOverride {
  files: string[];
  excludeFiles?: string[];
  rules: LintRules;
}

export interface LintConfig {
  plugins?: string[];
  jsPlugins?: string[];
  categories?: Record<string, LintLevel>;
  ignorePatterns?: string[];
  rules?: LintRules;
  overrides?: LintOverride[];
}
