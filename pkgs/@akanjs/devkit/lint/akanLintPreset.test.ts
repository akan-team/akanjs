import { afterAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, realpath, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { TestFolders } from "../test/testHelpers";
import { akan } from "./index";
import { akanLintPlugin } from "./plugin";
import { akanRuleScopes } from "./preset/akanRuleScopes";

const devkitDir = path.resolve(import.meta.dir, "..");
const repoRoot = path.resolve(devkitDir, "../../..");
const repoLayerUrl = pathToFileURL(path.join(repoRoot, "infra/lint/repoLintConfig.ts")).href;
const hooksRule = "react-hooks/rules-of-hooks";
const byId = (left: string, right: string) => left.localeCompare(right);

//? The rules each kind of file runs under, `null` for a file that is not linted; an akan rule is named without `akan/`.
//? What every app and lib source file gets, tests aside.
const source = [
  "no-arbitrary-color",
  "no-attribute-color",
  "no-daisyui-color-slot",
  "no-daisyui-legacy-class",
  "no-deprecated-log-level",
  "no-document-cookie",
  "no-import-common-err",
  "no-init-fetch-in-client",
  "no-inline-color",
  "no-interpolated-arbitrary-class",
  "no-oversized-list-limit",
  "no-raw-palette-class",
  "no-web-storage",
];

//? A `*.constant.ts`, `common/`, `env/`, `native/` or migration file is spared the raw-error rules, `webkit/` and `native/` the web-only one.
const everywhere = [...source, "no-construct-raw-error", "no-throw-raw-error", "no-web-only-api-outside-webkit"];

const workspaceScopesOf: Record<string, string[] | null> = {
  "apps/demo/akan.config.ts": everywhere,
  "apps/demo/main.ts": everywhere,
  "apps/demo/client.ts": null,
  "apps/demo/server.ts": null,
  "apps/demo/page/_layout.tsx": [
    ...everywhere,
    "no-bang-comment-in-client",
    "no-conditional-st-hook",
    "no-deep-internal-import",
    "no-import-client-functions",
    "no-import-external-library",
    "no-import-server-in-client",
    "no-unpublished-form-setter",
    "no-use-client-in-server",
    "non-scalar-props-restricted",
    "react-hooks/rules-of-hooks",
  ],
  "apps/demo/page/user/[userId]/_index.tsx": [
    ...everywhere,
    "no-bang-comment-in-client",
    "no-conditional-st-hook",
    "no-deep-internal-import",
    "no-import-client-functions",
    "no-import-external-library",
    "no-import-server-in-client",
    "no-unpublished-form-setter",
    "no-use-client-in-server",
    "non-scalar-props-restricted",
    "react-hooks/rules-of-hooks",
  ],
  "apps/demo/page/robots.ts": [
    ...everywhere,
    "no-deep-internal-import",
    "no-import-client-functions",
    "no-import-external-library",
    "no-import-server-in-client",
    "no-use-client-in-server",
    "non-scalar-props-restricted",
  ],
  "apps/demo/page/user/_index.test.tsx": [
    "no-deep-internal-import",
    "no-deprecated-log-level",
    "no-import-client-functions",
    "no-import-external-library",
    "no-use-client-in-server",
    "non-scalar-props-restricted",
  ],
  "apps/demo/lib/cnst.ts": null,
  "apps/demo/lib/st.ts": null,
  "apps/demo/lib/useClient.ts": null,
  "apps/demo/lib/option.ts": [...everywhere, "no-deep-internal-import", "no-import-external-library"],
  "apps/demo/lib/__lib/lib.signal.ts": null,
  "apps/demo/lib/user/index.tsx": null,
  "apps/demo/lib/user/user.constant.ts": [
    ...source,
    "no-bang-comment-in-client",
    "no-deep-internal-import",
    "no-import-client-in-server",
    "no-import-external-library",
    "no-import-server-in-client",
    "no-js-private-class-method",
    "no-static-in-object-light-model",
    "no-web-only-api-outside-webkit",
  ],
  "apps/demo/lib/user/user.dictionary.ts": [
    ...everywhere,
    "no-deep-internal-import",
    "no-double-brace-placeholder",
    "no-import-client-in-server",
    "no-import-external-library",
  ],
  "apps/demo/lib/user/user.document.ts": [
    ...everywhere,
    "no-deep-internal-import",
    "no-import-client-in-server",
    "no-import-external-library",
    "no-js-private-class-method",
  ],
  "apps/demo/lib/user/user.service.ts": [
    ...everywhere,
    "no-deep-internal-import",
    "no-import-client-in-server",
    "no-import-external-library",
    "no-js-private-class-method",
  ],
  "apps/demo/lib/user/user.signal.ts": [
    ...everywhere,
    "no-deep-internal-import",
    "no-import-client-in-server",
    "no-import-external-library",
    "no-redeclare-predefined-endpoint",
    "no-unguarded-endpoint",
  ],
  "apps/demo/lib/user/user.store.ts": [
    ...everywhere,
    "no-bang-comment-in-client",
    "no-clock-in-store-state",
    "no-deep-internal-import",
    "no-import-external-library",
    "no-import-server-in-client",
    "no-js-private-class-method",
    "no-return-in-store-action",
  ],
  "apps/demo/lib/user/user.service.test.ts": [
    "no-deep-internal-import",
    "no-deprecated-log-level",
    "no-import-external-library-in-test",
  ],
  "apps/demo/lib/user/user.signal.test.ts": [
    "no-deep-internal-import",
    "no-deprecated-log-level",
    "no-import-external-library-in-test",
  ],
  "apps/demo/lib/user/user.store.test.ts": ["no-deprecated-log-level"],
  "apps/demo/lib/user/User.Template.tsx": [
    ...everywhere,
    "no-bang-comment-in-client",
    "no-conditional-st-hook",
    "no-deep-internal-import",
    "no-import-external-library",
    "no-import-server-in-client",
    "no-unpublished-form-setter",
    "react-hooks/rules-of-hooks",
  ],
  "apps/demo/lib/user/User.Unit.tsx": [
    ...everywhere,
    "no-bang-comment-in-client",
    "no-conditional-st-hook",
    "no-deep-internal-import",
    "no-import-client-functions",
    "no-import-external-library",
    "no-import-server-in-client",
    "no-unpublished-form-setter",
    "no-use-client-in-server",
    "non-scalar-props-restricted",
    "react-hooks/rules-of-hooks",
  ],
  "apps/demo/lib/user/User.Util.tsx": [
    ...everywhere,
    "no-bang-comment-in-client",
    "no-conditional-st-hook",
    "no-deep-internal-import",
    "no-import-external-library",
    "no-import-server-in-client",
    "no-model-type-in-util-zone",
    "no-unpublished-form-setter",
    "react-hooks/rules-of-hooks",
  ],
  "apps/demo/lib/user/User.View.tsx": [
    ...everywhere,
    "no-bang-comment-in-client",
    "no-conditional-st-hook",
    "no-deep-internal-import",
    "no-import-client-functions",
    "no-import-external-library",
    "no-import-server-in-client",
    "no-unpublished-form-setter",
    "no-use-client-in-server",
    "non-scalar-props-restricted",
    "react-hooks/rules-of-hooks",
  ],
  "apps/demo/lib/user/User.Zone.tsx": [
    ...everywhere,
    "no-bang-comment-in-client",
    "no-conditional-st-hook",
    "no-deep-internal-import",
    "no-import-external-library",
    "no-import-server-in-client",
    "no-model-type-in-util-zone",
    "no-unpublished-form-setter",
    "react-hooks/rules-of-hooks",
  ],
  "apps/demo/lib/user/User.Zone.test.tsx": ["no-deprecated-log-level"],
  "apps/demo/lib/_mailer/mailer.service.ts": [
    ...everywhere,
    "no-deep-internal-import",
    "no-import-client-in-server",
    "no-import-external-library",
    "no-js-private-class-method",
  ],
  "apps/demo/lib/__scalar/address/address.constant.ts": [
    ...source,
    "no-bang-comment-in-client",
    "no-deep-internal-import",
    "no-import-client-in-server",
    "no-import-external-library",
    "no-import-server-in-client",
    "no-js-private-class-method",
    "no-static-in-object-light-model",
    "no-web-only-api-outside-webkit",
  ],
  "apps/demo/ui/Badge.tsx": [
    ...everywhere,
    "no-async-component-in-ui",
    "no-bang-comment-in-client",
    "no-conditional-st-hook",
    "no-import-server-in-client",
    "no-unpublished-form-setter",
    "react-hooks/rules-of-hooks",
  ],
  "apps/demo/ui/Badge.test.tsx": ["no-deprecated-log-level"],
  "apps/demo/ui/Recipe/badge.ts": [...everywhere, "no-bang-comment-in-client", "no-import-server-in-client"],
  "apps/demo/webkit/useShare.tsx": [
    ...source,
    "no-bang-comment-in-client",
    "no-conditional-st-hook",
    "no-construct-raw-error",
    "no-import-server-in-client",
    "no-throw-raw-error",
    "no-unpublished-form-setter",
    "react-hooks/rules-of-hooks",
  ],
  "apps/demo/webkit/share.ts": [
    ...source,
    "no-bang-comment-in-client",
    "no-construct-raw-error",
    "no-import-server-in-client",
    "no-throw-raw-error",
  ],
  "apps/demo/srvkit/mailGuard.ts": [...everywhere, "no-import-client-in-server"],
  "apps/demo/common/format.ts": [
    ...source,
    "no-bang-comment-in-client",
    "no-import-client-in-server",
    "no-import-server-in-client",
    "no-web-only-api-outside-webkit",
  ],
  "apps/demo/common/format.test.ts": ["no-deprecated-log-level"],
  "apps/demo/native/camera/index.ts": [...source, "no-deep-internal-import", "no-import-external-library"],
  "apps/demo/script/migration/renameField.ts": [...source, "no-web-only-api-outside-webkit"],
  "apps/demo/script/seed.ts": everywhere,
  "apps/demo/env/env.client.ts": [...source, "no-web-only-api-outside-webkit"],
  "libs/kit/index.ts": null,
  "libs/kit/lib/dict.ts": null,
  "libs/kit/lib/file/file.signal.ts": [
    ...everywhere,
    "no-deep-internal-import",
    "no-import-client-in-server",
    "no-import-external-library",
    "no-redeclare-predefined-endpoint",
    "no-unguarded-endpoint",
  ],
  "libs/kit/common/slug.ts": [
    ...source,
    "no-bang-comment-in-client",
    "no-import-client-in-server",
    "no-import-server-in-client",
    "no-web-only-api-outside-webkit",
  ],
  "libs/kit/ui/Field.tsx": [
    ...everywhere,
    "no-async-component-in-ui",
    "no-bang-comment-in-client",
    "no-conditional-st-hook",
    "no-import-server-in-client",
    "no-unpublished-form-setter",
    "react-hooks/rules-of-hooks",
  ],
  "libs/kit/webkit/useField.tsx": [
    ...source,
    "no-bang-comment-in-client",
    "no-conditional-st-hook",
    "no-construct-raw-error",
    "no-import-server-in-client",
    "no-throw-raw-error",
    "no-unpublished-form-setter",
    "react-hooks/rules-of-hooks",
  ],
  "libs/kit/srvkit/storage.ts": [...everywhere, "no-import-client-in-server"],
  "pkgs/tool/index.ts": [],
  "pkgs/tool/ui/Panel.tsx": ["no-bang-comment-in-client"],
  "pkgs/tool/common/slug.ts": ["no-bang-comment-in-client"],
  "pkgs/tool/tool.store.ts": ["no-bang-comment-in-client"],
  "pkgs/tool/tool.test.ts": [],
  "apps/demo/lib/_local/local.service.ts": [
    ...everywhere,
    "no-deep-internal-import",
    "no-import-client-in-server",
    "no-import-external-library",
    "no-js-private-class-method",
  ],
  "apps/demo/page/dist/robots.ts": [
    ...everywhere,
    "no-deep-internal-import",
    "no-import-client-functions",
    "no-import-external-library",
    "no-import-server-in-client",
    "no-use-client-in-server",
    "non-scalar-props-restricted",
  ],
  "pkgs/tool/src/dump/index.ts": [],
  "apps/demo/dist/main.ts": null,
  "apps/demo/.akan/route.ts": null,
  "apps/demo/ios/DerivedData/build.ts": null,
  "apps/demo/script/build.js": null,
  "apps/demo/README.md": null,
  "dump/records.ts": null,
  "local/notes.ts": null,
  "libs/kit/local/notes.ts": null,
  "pkgs/@scope/tool/dist/index.ts": null,
  "infra/master/createRecords.ts": null,
  "node_modules/tool/index.ts": null,
  ".claude/skills/probe.ts": null,
};

const templateScopesOf: Record<string, string[] | null> = {
  "pkgs/contract/env.ts": null,
  "apps/demo/.claude/probe.ts": null,
};

const repoScopesOf: Record<string, string[] | null> = {
  "apps/akan/page/_layout.tsx": [
    ...everywhere,
    "no-bang-comment-in-client",
    "no-conditional-st-hook",
    "no-deep-internal-import",
    "no-import-client-functions",
    "no-import-external-library",
    "no-import-server-in-client",
    "no-unpublished-form-setter",
    "no-use-client-in-server",
    "non-scalar-props-restricted",
    "react-hooks/rules-of-hooks",
  ],
  "apps/akan/page/v1/_layout.tsx": [],
  "apps/akan/page/v1/docs/intro/_index.tsx": [],
  "apps/akan/ui/Start.tsx": [
    ...everywhere,
    "no-async-component-in-ui",
    "no-bang-comment-in-client",
    "no-conditional-st-hook",
    "no-import-server-in-client",
    "no-unpublished-form-setter",
    "react-hooks/rules-of-hooks",
  ],
  "libs/shared/lib/user/user.signal.ts": [
    ...everywhere,
    "no-deep-internal-import",
    "no-import-client-in-server",
    "no-import-external-library",
    "no-redeclare-predefined-endpoint",
    "no-unguarded-endpoint",
  ],
  "pkgs/akanjs/ui/Button.tsx": [
    "no-arbitrary-color",
    "no-attribute-color",
    "no-bang-comment-in-client",
    "no-daisyui-color-slot",
    "no-daisyui-legacy-class",
    "no-deprecated-log-level",
    "no-inline-color",
    "no-interpolated-arbitrary-class",
    "no-raw-palette-class",
  ],
  "pkgs/akanjs/ui/Button.test.tsx": [],
  "pkgs/akanjs/client/router.ts": [
    "no-arbitrary-color",
    "no-attribute-color",
    "no-daisyui-color-slot",
    "no-daisyui-legacy-class",
    "no-deprecated-log-level",
    "no-inline-color",
    "no-interpolated-arbitrary-class",
    "no-raw-palette-class",
  ],
  "pkgs/akanjs/store/baseSt.store.ts": [
    "no-arbitrary-color",
    "no-attribute-color",
    "no-bang-comment-in-client",
    "no-daisyui-color-slot",
    "no-daisyui-legacy-class",
    "no-deprecated-log-level",
    "no-inline-color",
    "no-interpolated-arbitrary-class",
    "no-raw-palette-class",
  ],
  "pkgs/@akanjs/devkit/lint/linter.ts": [],
  "pkgs/@akanjs/devkit/lint/__fixtures__/no-web-storage/bad.tsx": null,
  "pkgs/@akanjs/cli/ui/Dashboard.tsx": ["no-bang-comment-in-client"],
  "pkgs/@akanjs/native/packages/core/src/contract.ts": null,
  "pkgs/@akanjs/native/packages/core/vectors/acl.ts": null,
  "benchmarks/sample-app-productivity/tmp/run.ts": null,
  "benchmarks/sample-app-productivity/workspaces/a/apps/demo/main.ts": null,
  "benchmarks/api-benchmark/run.ts": [],
};

const scopesOf = (table: Record<string, string[] | null>) =>
  Object.fromEntries(
    Object.entries(table).map(([file, ids]) => [
      file,
      ids && ids.map((id) => (id.includes("/") ? id : `akan/${id}`)).sort(byId),
    ]),
  );

//? `--print-config` prints the whole config under an `oxlint.config.ts`, so a rule reporting on every file shows its scope.
const scopeProbePlugin = `import { akanLintPlugin } from "@akanjs/devkit/lint/plugin";

const probe = (id) => ({ create: (context) => ({ Program: (node) => context.report({ node, message: id }) }) });

export default {
  meta: { name: "akan" },
  rules: Object.fromEntries(Object.keys(akanLintPlugin.rules).map((id) => [id, probe(id)])),
};
`;

const scopeProbeSource = `import { useState } from "react";

export const Probe = (on: boolean) => {
  if (on) useState(0);
  return on;
};
`;

const sources: Record<string, string> = {
  "apps/demo/page/_index.tsx": `import { useState } from "react";

export const Page = () => {
  const [count] = useState(0);
  console.log(count);
  return (
    <p className="bg-blue-500">
      <link href="https://fonts.googleapis.com/css2?family=Inter" rel="stylesheet" />
      {count}
    </p>
  );
};
`,
  "apps/demo/lib/user/user.service.ts": `export const load = (id: string) => {
  if (!id) throw new Error("missing");
  // eslint-disable-next-line akan/no-throw-raw-error -- the caller maps this one
  if (id === "0") throw new Error("zero");
  return new Error("returned");
};
`,
  "apps/demo/ui/Badge.tsx": `import { useState } from "react";

export const Badge = ({ on }: { on: boolean }) => {
  if (on) {
    const [label] = useState("on");
    return <span>{label}</span>;
  }
  return null;
};
`,
  "apps/demo/ui/Badge.test.tsx": `import { expect, test } from "bun:test";
import { useState } from "react";

test.only("renders", () => {
  const Badge = ({ on }: { on: boolean }) => {
    if (on) useState("on");
    return <span className="bg-blue-500" />;
  };
  expect(Promise.resolve(Badge)).resolves.toBeDefined();
});
`,
  "libs/kit/common/slug.ts": `export const slug = (text: string) => {
  if (!text) throw new Error("empty");
  let lowered = text.toLowerCase();
  return { lowered, then: () => lowered, circle: 3.14159 };
};
`,
  "apps/demo/lib/cnst.ts": `console.log("generated");
`,
  "pkgs/tool/run.ts": `export const run = (input: any) => {
  localStorage.setItem("ran", "1");
  // eslint-disable-next-line eslint/no-console -- the tool prints its result
  console.log(input);
  throw new Error("failed");
};
`,
  "script/legacy.js": `console.log("not parsed" +;
`,
  "libs/kit/common/settle.ts": `const settle = async () => 1;

export const start = () => {
  settle();
};

export const check = async (value: number) => {
  if (settle()) return await value;
  return 0;
};
`,
};

//? macOS reports a temp file under /private, the path its /var symlink resolves to.
const tempRoot = await realpath(await mkdtemp(path.join(os.tmpdir(), "akan-lint-preset-")));

afterAll(async () => {
  await TestFolders.remove(tempRoot);
});

const presetImport = `import { akan } from "@akanjs/devkit/lint";`;

const createWorkspace = async (name: string, config: string, files: Record<string, string>) => {
  const workspace = path.join(tempRoot, name);
  const write = async (file: string, content: string) => {
    await mkdir(path.dirname(path.join(workspace, file)), { recursive: true });
    await writeFile(path.join(workspace, file), content);
  };
  //? A junction needs no privilege on Windows, and the type is ignored elsewhere.
  await mkdir(path.join(workspace, "node_modules", "@akanjs"), { recursive: true });
  await symlink(devkitDir, path.join(workspace, "node_modules", "@akanjs", "devkit"), "junction");
  await write("oxlint.config.ts", config);
  await write("tsconfig.json", JSON.stringify({ compilerOptions: { strict: true, jsx: "react-jsx" } }));
  for (const [file, source] of Object.entries(files)) await write(file, source);
  return workspace;
};

//? `--no-script`: a `lint` script in a package.json above the workspace would otherwise run instead of the linter.
const bunLint = async (workspace: string, args: string[]) => {
  const proc = Bun.spawn([process.execPath, "lint", "--no-script", ...args], {
    cwd: workspace,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { stdout, stderr, exitCode };
};

interface LintDiagnostic {
  code?: string;
  severity: "error" | "warning";
  filename: string;
  labels: { span: { line: number } }[];
}

const byLine = (left: string, right: string) =>
  Number.parseInt(left, 10) - Number.parseInt(right, 10) || left.localeCompare(right);

const ruleIdOf = (code = "") => code.replace(/^(.+)\((.+)\)$/, "$1/$2");

const lintFiles = async (workspace: string, args: string[]) => {
  const reportPath = path.join(workspace, "lint.report.json");
  const run = await bunLint(workspace, ["-f", "json", "-o", reportPath, ...args]);
  const { diagnostics } = JSON.parse(await readFile(reportPath, "utf-8")) as { diagnostics: LintDiagnostic[] };
  const reported: Record<string, string[]> = {};
  for (const { code, severity, filename, labels } of diagnostics) {
    const file = filename.replaceAll(path.sep, "/");
    const level = severity === "error" ? "error" : "warn";
    reported[file] = [...(reported[file] ?? []), `${labels[0]?.span.line} ${ruleIdOf(code)} ${level}`].sort(byLine);
  }
  return { ...run, reported, diagnostics };
};

const lintScopes = async (workspace: string, files: string[]) => {
  const { stdout } = await bunLint(workspace, ["--list-files"]);
  const linted = new Set(
    stdout
      .split("\n")
      .filter(Boolean)
      .map((file) => path.relative(workspace, file.trim()).replaceAll(path.sep, "/")),
  );
  const { diagnostics } = await lintFiles(workspace, ["."]);
  const scopeOf = (file: string) =>
    diagnostics
      .filter((diagnostic) => diagnostic.filename.replaceAll(path.sep, "/") === file)
      .map((diagnostic) => ruleIdOf(diagnostic.code))
      .filter((id) => id.startsWith("akan/") || id === hooksRule)
      .sort(byId);
  return Object.fromEntries(files.map((file) => [file, linted.has(file) ? scopeOf(file) : null]));
};

const probeFiles = (files: string[]) => ({
  "scopeProbe.ts": scopeProbePlugin,
  ...Object.fromEntries(files.map((file) => [file, scopeProbeSource])),
});

const workspace = await createWorkspace("workspace", `${presetImport}\n\nexport default akan.base;\n`, sources);

const typedWorkspace = await createWorkspace(
  "typed",
  [
    presetImport,
    "",
    `export default akan.compose(akan.base, akan.typeAware, { rules: { "akan/no-throw-raw-error": "off" } });`,
    "",
  ].join("\n"),
  {
    ...sources,
    "libs/kit/bunTest.d.ts": `declare module "bun:test" {
  export const mock: { module(id: string, factory: () => unknown): void | Promise<void> };
}
`,
    "libs/kit/common/settle.test.ts": `import { mock } from "bun:test";

mock.module("node:os", () => ({}));
const settle = async () => 1;
settle();
`,
  },
);

const pageModuleScopesOf = Object.fromEntries(
  ["user.service.ts", "user.store.ts", "User.Template.tsx", "User.Zone.tsx"].map((file) => [
    `apps/demo/lib/page/${file.replace("user", "page").replace("User", "Page")}`,
    workspaceScopesOf[`apps/demo/lib/user/${file}`],
  ]),
);
const workspaceScopeTable = { ...workspaceScopesOf, ...pageModuleScopesOf, ...templateScopesOf };
const workspaceScopeFiles = Object.keys(workspaceScopeTable);
const workspaceScopes = await createWorkspace(
  "workspace-scopes",
  `${presetImport}\n\nexport default { ...akan.base, jsPlugins: ["./scopeProbe.ts"] };\n`,
  probeFiles(workspaceScopeFiles),
);

const repoScopeTable = { ...workspaceScopesOf, ...repoScopesOf };
const repoScopeFiles = Object.keys(repoScopeTable);
const repoScopes = await createWorkspace(
  "repo-scopes",
  [
    presetImport,
    `import { repoLintConfig } from ${JSON.stringify(repoLayerUrl)};`,
    "",
    `export default { ...akan.compose(akan.base, repoLintConfig.base), jsPlugins: ["./scopeProbe.ts"] };`,
    "",
  ].join("\n"),
  probeFiles(repoScopeFiles),
);

const builtinPluginOf = (id: string) => id.slice(0, id.lastIndexOf("/")).replace("react-hooks", "react");

describe("akan lint preset", () => {
  test("scopes every rule of the plugin", () => {
    const scoped = new Set<string>(akanRuleScopes.flatMap((scope) => scope.rules));
    expect(Object.keys(akanLintPlugin.rules).filter((id) => !scoped.has(id))).toEqual([]);
  });

  //? `bun lint` drops a rule of a built-in plugin the config does not name, with no message.
  test("names the built-in plugin of every rule it sets", () => {
    const { plugins = [], rules = {}, overrides = [] } = akan.compose(akan.base, akan.typeAware);
    const declared = new Set([...plugins, "eslint", "bun:test", "akan"]);
    const ids = [...Object.keys(rules), ...overrides.flatMap((override) => Object.keys(override.rules))];
    expect(ids.length).toBeGreaterThan(150);
    expect([...new Set(ids.filter((id) => !declared.has(builtinPluginOf(id))))]).toEqual([]);
  });

  test("lints a workspace's files, each kind with the akan rules scoped to it", async () => {
    const expected = scopesOf(workspaceScopeTable);
    expect(Object.values(expected).filter((scope) => scope === null).length).toBeGreaterThan(15);
    expect(new Set(Object.values(expected).flatMap((scope) => scope ?? [])).size).toBe(
      Object.keys(akanLintPlugin.rules).length + 1,
    );
    expect(await lintScopes(workspaceScopes, workspaceScopeFiles)).toEqual(expected);
  }, 60_000);

  test("lints this repository's files, with the rules its own layer adds for pkgs/ and takes from the v1 docs", async () => {
    expect(await lintScopes(repoScopes, repoScopeFiles)).toEqual(scopesOf(repoScopeTable));
  }, 60_000);

  test("reports each file kind's rules at their severity from the three-line workspace config", async () => {
    const { exitCode, stderr, reported } = await lintFiles(workspace, ["."]);
    expect(stderr).not.toContain("not supported");
    expect(exitCode).toBe(1);
    expect(reported).toEqual({
      "apps/demo/lib/user/user.service.ts": ["2 akan/no-throw-raw-error error", "5 akan/no-construct-raw-error warn"],
      "apps/demo/page/_index.tsx": [
        "1 akan/no-import-client-functions error",
        "5 eslint/no-console error",
        "7 akan/no-raw-palette-class error",
        "8 next/google-font-display warn",
      ],
      "apps/demo/ui/Badge.test.tsx": ["4 bun:test/no-focused-tests warn", "9 bun:test/valid-expect error"],
      "apps/demo/ui/Badge.tsx": ["5 react-hooks/rules-of-hooks error"],
      "libs/kit/common/slug.ts": [
        "3 eslint/prefer-const warn",
        "4 oxc/approx-constant warn",
        "4 unicorn/no-thenable error",
      ],
      "pkgs/tool/run.ts": ["1 typescript/no-explicit-any warn"],
    });
  }, 60_000);

  test("runs the rules that need types only under --type-aware, and a workspace's own rule after the preset's", async () => {
    const untyped = await lintFiles(typedWorkspace, ["libs/kit/common/settle.ts", "apps/demo/lib/user"]);
    expect(untyped.stderr).toBe("");
    expect(untyped.exitCode).toBe(0);
    expect(untyped.reported).toEqual({
      "apps/demo/lib/user/user.service.ts": ["5 akan/no-construct-raw-error warn"],
    });
    const typed = await lintFiles(typedWorkspace, ["--type-aware", "libs/kit/common/settle.ts"]);
    expect(typed.stderr).not.toContain("not supported");
    expect(typed.exitCode).toBe(1);
    expect(typed.reported).toEqual({
      "libs/kit/common/settle.ts": ["4 typescript/no-floating-promises warn", "8 typescript/no-misused-promises error"],
    });
    const mocked = await lintFiles(typedWorkspace, ["--type-aware", "libs/kit/common/settle.test.ts"]);
    expect(mocked.reported).toEqual({
      "libs/kit/common/settle.test.ts": ["5 typescript/no-floating-promises warn"],
    });
  }, 60_000);
});
