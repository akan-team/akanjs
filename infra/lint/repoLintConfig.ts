import type { LintConfig, LintRules } from "@akanjs/devkit/lint";
import { akanLintPlugin } from "@akanjs/devkit/lint/plugin";

const sourceFiles = ["**/*.ts", "**/*.tsx"];
const testFiles = ["**/*.test.ts", "**/*.test.tsx", "**/*.spec.ts", "**/*.spec.tsx"];

// Mirrors apps/akan/page/v1/biome.json, which takes nothing from the root one: workspace defaults, no akan rule.
const legacyDocs = ["apps/akan/page/v1/**"];

const everyAkanRuleOff: LintRules = Object.fromEntries(
  Object.keys(akanLintPlugin.rules).map((id) => [`akan/${id}`, "off"]),
);

const base: LintConfig[] = [
  {
    name: "repo/ignores",
    ignores: [
      "pkgs/@akanjs/devkit/lint/__fixtures__/**",
      "pkgs/@akanjs/native/packages/core/src/contract.ts",
      "pkgs/@akanjs/native/packages/core/vectors/**",
      "benchmarks/sample-app-productivity/tmp/**",
      "benchmarks/sample-app-productivity/workspaces/**",
    ],
  },
  {
    name: "repo/strict",
    files: sourceFiles,
    ignores: legacyDocs,
    rules: {
      "dot-notation": "error",
      "no-extra-boolean-cast": "error",
      "no-sequences": ["error", { allowInParentheses: false }],
      "no-template-curly-in-string": "error",
      "no-unused-private-class-members": "error",
      "no-useless-computed-key": "error",
      "@typescript-eslint/no-empty-object-type": ["error", { allowInterfaces: "always" }],
      "@typescript-eslint/no-unsafe-function-type": "error",
      "@typescript-eslint/no-wrapper-object-types": "error",
    },
  },
  { name: "repo/strict/test", files: testFiles, rules: { "bun:test/no-focused-tests": "error" } },
  {
    name: "repo/framework-style",
    files: ["pkgs/akanjs/**/*.ts", "pkgs/akanjs/**/*.tsx"],
    ignores: testFiles,
    rules: {
      "akan/no-arbitrary-color": "error",
      "akan/no-attribute-color": "warn",
      "akan/no-daisyui-color-slot": "error",
      "akan/no-daisyui-legacy-class": "warn",
      "akan/no-deprecated-log-level": "error",
      "akan/no-inline-color": "error",
      "akan/no-interpolated-arbitrary-class": "error",
      "akan/no-raw-palette-class": "error",
    },
  },
  {
    name: "repo/legacy-docs",
    files: legacyDocs,
    rules: { ...everyAkanRuleOff, "react-hooks/rules-of-hooks": "off" },
  },
];

const typeAware: LintConfig[] = [
  {
    name: "repo/type-aware",
    files: sourceFiles,
    rules: { "@typescript-eslint/no-unnecessary-condition": "warn" },
  },
  {
    name: "repo/type-aware/legacy-docs",
    files: legacyDocs,
    rules: { "@typescript-eslint/no-unnecessary-condition": "error" },
  },
];

export const repoLintConfig = { base, typeAware };
