import type { akanLintPlugin } from "../plugin";
import { componentTestFiles, testFiles } from "./filePatterns";

export type AkanRuleId = keyof typeof akanLintPlugin.rules;

export interface AkanRuleScope {
  files: string[];
  excludeFiles?: string[];
  rules: AkanRuleId[];
}

const moduleFiles = [
  "{apps,libs}/**/*.constant.ts",
  "{apps,libs}/**/*.dictionary.ts",
  "{apps,libs}/**/*.document.ts",
  "{apps,libs}/**/*.service.ts",
  "{apps,libs}/**/*.signal.ts",
  "{apps,libs}/**/*.store.ts",
  "{apps,libs}/**/*.Template.tsx",
  "{apps,libs}/**/*.Unit.tsx",
  "{apps,libs}/**/*.Util.tsx",
  "{apps,libs}/**/*.View.tsx",
  "{apps,libs}/**/*.Zone.tsx",
];

const serverRenderedFiles = [
  "{apps,libs}/*/page/**/*.ts",
  "{apps,libs}/*/page/**/*.tsx",
  "{apps,libs}/**/*.Unit.tsx",
  "{apps,libs}/**/*.View.tsx",
];

export const akanRuleScopes: AkanRuleScope[] = [
  {
    files: ["{apps,libs}/**/*.ts", "{apps,libs}/**/*.tsx"],
    rules: ["no-deprecated-log-level"],
  },
  {
    files: ["{apps,libs}/**/*.ts", "{apps,libs}/**/*.tsx"],
    excludeFiles: testFiles,
    rules: [
      "no-arbitrary-color",
      "no-attribute-color",
      "no-daisyui-color-slot",
      "no-daisyui-legacy-class",
      "no-document-cookie",
      "no-import-common-err",
      "no-init-fetch-in-client",
      "no-inline-color",
      "no-interpolated-arbitrary-class",
      "no-oversized-list-limit",
      "no-raw-palette-class",
      "no-web-storage",
    ],
  },
  {
    files: ["{apps,libs}/**/*.ts", "{apps,libs}/**/*.tsx"],
    excludeFiles: [
      ...testFiles,
      "**/*.constant.ts",
      "**/common/**",
      "**/env/**",
      "{apps,libs}/*/native/**",
      "apps/*/script/migration/**",
    ],
    rules: ["no-construct-raw-error", "no-throw-raw-error"],
  },
  {
    files: ["{apps,libs}/**/*.ts", "{apps,libs}/**/*.tsx"],
    excludeFiles: [...testFiles, "{apps,libs}/**/webkit/**", "{apps,libs}/*/native/**"],
    rules: ["no-web-only-api-outside-webkit"],
  },
  {
    files: ["{apps,libs}/**/*.tsx"],
    excludeFiles: componentTestFiles,
    rules: ["no-conditional-st-hook", "no-unpublished-form-setter"],
  },
  {
    files: ["{apps,libs}/*/ui/**/*.tsx"],
    excludeFiles: componentTestFiles,
    rules: ["no-async-component-in-ui"],
  },
  {
    files: serverRenderedFiles,
    rules: ["no-import-client-functions", "no-use-client-in-server", "non-scalar-props-restricted"],
  },
  {
    files: [
      ...serverRenderedFiles,
      "{apps,libs}/**/index.ts",
      "{apps,libs}/**/index.tsx",
      "{apps,libs}/**/cnst.ts",
      "{apps,libs}/**/db.ts",
      "{apps,libs}/**/dict.ts",
      "{apps,libs}/**/option.ts",
      "{apps,libs}/**/sig.ts",
      "{apps,libs}/**/srv.ts",
      "{apps,libs}/**/st.ts",
      ...moduleFiles,
    ],
    rules: ["no-deep-internal-import", "no-import-external-library"],
  },
  {
    files: ["{apps,libs}/**/*.signal.test.ts", "{apps,libs}/**/*.service.test.ts"],
    rules: ["no-deep-internal-import", "no-import-external-library-in-test"],
  },
  {
    files: [
      "{apps,libs}/**/*.tsx",
      "{apps,libs}/*/ui/**/*.ts",
      "{apps,libs}/*/webkit/**/*.ts",
      "{apps,libs}/*/page/**/*.ts",
      "{apps,libs}/*/common/**/*.ts",
      "{apps,libs}/**/*.store.ts",
      "{apps,libs}/**/*.constant.ts",
      "apps/*/background.ts",
    ],
    excludeFiles: testFiles,
    rules: ["no-import-server-in-client"],
  },
  {
    files: [
      "{apps,libs}/**/*.document.ts",
      "{apps,libs}/**/*.dictionary.ts",
      "{apps,libs}/**/*.service.ts",
      "{apps,libs}/**/*.signal.ts",
      "{apps,libs}/*/srvkit/**/*.ts",
      "{apps,libs}/*/common/**/*.ts",
      "{apps,libs}/**/*.constant.ts",
    ],
    excludeFiles: testFiles,
    rules: ["no-import-client-in-server"],
  },
  {
    files: [
      "**/ui/**/*.ts",
      "**/ui/**/*.tsx",
      "**/webkit/**/*.ts",
      "**/webkit/**/*.tsx",
      "**/common/**/*.ts",
      "**/page/**/*.tsx",
      "**/*.constant.ts",
      "**/*.store.ts",
      "**/*.Template.tsx",
      "**/*.Unit.tsx",
      "**/*.Util.tsx",
      "**/*.View.tsx",
      "**/*.Zone.tsx",
    ],
    excludeFiles: [...testFiles, "{apps,libs}/*/lib/**/*.{dictionary,document,service,signal}.ts"],
    rules: ["no-bang-comment-in-client"],
  },
  {
    files: [
      "{apps,libs}/**/*.constant.ts",
      "{apps,libs}/**/*.document.ts",
      "{apps,libs}/**/*.service.ts",
      "{apps,libs}/**/*.store.ts",
    ],
    rules: ["no-js-private-class-method"],
  },
  { files: ["{apps,libs}/**/*.constant.ts"], rules: ["no-static-in-object-light-model"] },
  { files: ["{apps,libs}/**/*.dictionary.ts"], rules: ["no-double-brace-placeholder"] },
  {
    files: ["{apps,libs}/**/*.signal.ts"],
    rules: ["no-redeclare-predefined-endpoint", "no-unguarded-endpoint"],
  },
  { files: ["{apps,libs}/**/*.store.ts"], rules: ["no-clock-in-store-state", "no-return-in-store-action"] },
  { files: ["{apps,libs}/**/*.Util.tsx", "{apps,libs}/**/*.Zone.tsx"], rules: ["no-model-type-in-util-zone"] },
];
