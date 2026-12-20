import { akanLintPlugin } from "../plugin";
import { type AkanRuleId, akanRuleScopes } from "./akanRuleScopes";
import { builtinRules, componentRules, testRules, typeAwareRules } from "./builtinRules";
import { composeLintConfig } from "./composeLintConfig";
import { componentTestFiles, generatedFiles, testFiles, unlintedFiles } from "./filePatterns";
import type { LintConfig, LintRules } from "./lintConfig";

const akanRules = (ids: AkanRuleId[]): LintRules =>
  Object.fromEntries(ids.map((id) => [`akan/${id}`, akanLintPlugin.rules[id].meta.docs.recommended]));

const base: LintConfig = {
  //? A rule of a built-in plugin missing from this list is dropped without a word.
  plugins: ["typescript", "react", "unicorn", "oxc", "nextjs"],
  jsPlugins: ["@akanjs/devkit/lint/plugin"],
  //? `bun lint` turns its `correctness` rules on by itself; only the rules named below run.
  categories: { correctness: "off" },
  ignorePatterns: [...unlintedFiles, ...generatedFiles],
  rules: builtinRules,
  overrides: [
    { files: ["{apps,libs}/**/*.tsx"], excludeFiles: componentTestFiles, rules: componentRules },
    { files: testFiles, rules: testRules },
    ...akanRuleScopes.map(({ rules, ...scope }) => ({ ...scope, rules: akanRules(rules) })),
  ],
};

//? Without `--type-aware` these are skipped in silence, so one config serves the pass with types and the one without.
const typeAware: LintConfig = { rules: typeAwareRules };

export const akan = { base, typeAware, compose: composeLintConfig };
