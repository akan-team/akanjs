import { akanLintPlugin } from "../plugin";
import { type AkanRuleId, akanRuleScopes } from "./akanRuleScopes";
import { builtinRules, componentRules, testRules, typeAwareRules } from "./builtinRules";
import { componentTestFiles, generatedFiles, sourceFiles, testFiles, unlintedFiles } from "./filePatterns";
import type { LintConfig, LintRules } from "./lintConfig";

const akanRules = (ids: AkanRuleId[]): LintRules =>
  Object.fromEntries(ids.map((id) => [`akan/${id}`, akanLintPlugin.rules[id].meta.docs.recommended]));

const base: LintConfig[] = [
  { name: "akan/ignores", ignores: [...unlintedFiles, ...generatedFiles] },
  {
    name: "akan/setup",
    files: sourceFiles,
    //? `bun lint` parses with its own parser; naming this one is what makes it read `.ts` and `.tsx` as TypeScript.
    languageOptions: { parser: "@typescript-eslint/parser" },
    //? Without types a comment disabling a type-aware rule is unused and `--fix` deletes it; that layer reports them.
    linterOptions: { reportUnusedDisableDirectives: "off" },
    //? An empty object declares a plugin `bun lint` runs natively; an undeclared `typescript/…` id cannot be disabled.
    plugins: { "@typescript-eslint": {}, react: {}, "react-hooks": {}, import: {}, akan: akanLintPlugin },
  },
  { name: "akan/builtin", files: sourceFiles, rules: builtinRules },
  {
    name: "akan/builtin/component",
    files: ["{apps,libs}/**/*.tsx"],
    ignores: componentTestFiles,
    rules: componentRules,
  },
  { name: "akan/builtin/test", files: testFiles, rules: testRules },
  ...akanRuleScopes.map(
    ({ files, ignores, rules }, index): LintConfig => ({
      name: `akan/rules/${index}`,
      files,
      ...(ignores ? { ignores } : {}),
      rules: akanRules(rules),
    }),
  ),
];

const typeAware: LintConfig[] = [
  {
    name: "akan/type-aware",
    files: sourceFiles,
    linterOptions: { reportUnusedDisableDirectives: "warn" },
    rules: typeAwareRules,
  },
];

export const akan = { base, typeAware };
