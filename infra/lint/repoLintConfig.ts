import type { LintConfig, LintRules } from "@akanjs/devkit/lint";
import { akanLintPlugin } from "@akanjs/devkit/lint/plugin";

const testFiles = ["**/*.test.ts", "**/*.test.tsx", "**/*.spec.ts", "**/*.spec.tsx"];

// The v1 docs stay as they were published: the built-in rules only, no akan rule.
const legacyDocs = ["apps/akan/page/v1/**"];

const everyAkanRuleOff: LintRules = Object.fromEntries(
  Object.keys(akanLintPlugin.rules).map((id) => [`akan/${id}`, "off"]),
);

const base: LintConfig = {
  jsPlugins: ["./infra/lint/repoLintPlugin.ts"],
  ignorePatterns: [
    "pkgs/@akanjs/devkit/lint/__fixtures__/**",
    "pkgs/@akanjs/native/packages/core/src/contract.ts",
    "pkgs/@akanjs/native/packages/core/vectors/**",
    "pkgs/@akanjs/native/examples/*/akan-native-env.d.ts",
    "benchmarks/sample-app-productivity/tmp/**",
    "benchmarks/sample-app-productivity/workspaces/**",
  ],
  overrides: [
    {
      files: ["**/*"],
      excludeFiles: legacyDocs,
      rules: {
        "eslint/no-extra-boolean-cast": "error",
        "eslint/no-sequences": ["error", { allowInParentheses: false }],
        "eslint/no-template-curly-in-string": "error",
        "eslint/no-unused-private-class-members": "error",
        "eslint/no-useless-computed-key": "error",
        "typescript/no-empty-object-type": ["error", { allowInterfaces: "always" }],
        "typescript/no-unsafe-function-type": "error",
        "typescript/no-wrapper-object-types": "error",
        "unicorn/prefer-array-index-of": "error",
      },
    },
    {
      files: testFiles,
      rules: {
        "bun:test/no-focused-tests": "error",
        "bun:test/valid-expect": "error",
        "repo/no-count-in-until": "error",
        "repo/no-fixed-wait-before-expect": "error",
      },
    },
    {
      files: ["pkgs/akanjs/**/*.ts", "pkgs/akanjs/**/*.tsx"],
      excludeFiles: testFiles,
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
      files: ["pkgs/akanjs/ui/**/*.ts", "pkgs/akanjs/ui/**/*.tsx"],
      excludeFiles: testFiles,
      rules: { "repo/no-physical-direction": "error" },
    },
    { files: legacyDocs, rules: { ...everyAkanRuleOff, "react-hooks/rules-of-hooks": "off" } },
  ],
};

const typeAware: LintConfig = {
  rules: { "typescript/no-unnecessary-condition": "warn" },
  overrides: [
    { files: ["**/*"], excludeFiles: legacyDocs, rules: { "typescript/dot-notation": "error" } },
    { files: legacyDocs, rules: { "typescript/no-unnecessary-condition": "error" } },
  ],
};

export const repoLintConfig = { base, typeAware };
