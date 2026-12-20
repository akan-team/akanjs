import { afterAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { akan } from "./index";
import { akanLintPlugin } from "./plugin";
import { akanRuleScopes } from "./preset/akanRuleScopes";

//? The expectation is read from the Biome configs, so a scope changed on one side alone fails while both exist.
const devkitDir = path.resolve(import.meta.dir, "..");
const repoRoot = path.resolve(devkitDir, "../../..");
const repoLayerUrl = pathToFileURL(path.join(repoRoot, "infra/lint/repoLintConfig.ts")).href;
const workspaceTemplatePath = path.join(devkitDir, "templates/workspaceRoot/biome.json.template");
const hooksRule = "react-hooks/rules-of-hooks";

//? A GritQL rule reporting at two severities is two rule ids here, since a rule id has one severity.
const tierRulesOf: Record<string, string[] | undefined> = {
  "no-daisyui-legacy-class": ["no-daisyui-color-slot", "no-daisyui-legacy-class"],
  "no-inline-color": ["no-inline-color", "no-attribute-color"],
  "no-throw-raw-error": ["no-throw-raw-error", "no-construct-raw-error"],
};

interface BiomeOverride {
  includes?: string[];
  plugins?: string[];
  linter?: { enabled?: boolean; rules?: { correctness?: { useHookAtTopLevel?: string } } };
}

interface BiomeConfig {
  files?: { includes?: string[] };
  overrides?: BiomeOverride[];
}

interface BiomeScoping {
  includes: string[];
  overrides: BiomeOverride[];
}

interface LintDiagnostic {
  code?: string;
  severity: "error" | "warning";
  filename: string;
  labels: { span: { line: number } }[];
}

const readBiomeConfig = async (file: string) => JSON.parse(await readFile(file, "utf-8")) as BiomeConfig;

const baseConfig = await readBiomeConfig(path.join(devkitDir, "biome.base.json"));
const rootConfig = await readBiomeConfig(path.join(repoRoot, "biome.json"));
const templateConfig = await readBiomeConfig(workspaceTemplatePath);

const scopingOf = (config: BiomeConfig): BiomeScoping => ({
  includes: config.files?.includes ?? [],
  overrides: [...(baseConfig.overrides ?? []), ...(config.overrides ?? [])],
});

const workspaceScoping = scopingOf(templateConfig);
const repoScoping = scopingOf(rootConfig);

//? A nested `biome.json` without `extends` takes nothing from the root one but the files it lints.
const nestedConfigs = await Promise.all(
  [...new Bun.Glob("{apps,libs}/**/biome.json").scanSync({ cwd: repoRoot })].map(async (file) => ({
    dir: `${path.dirname(file).replaceAll(path.sep, "/")}/`,
    overrides: (await readBiomeConfig(path.join(repoRoot, file))).overrides ?? [],
  })),
);

//? Biome reads `includes` in order, a `!` or `!!` pattern excluding what came before, a folder with its files.
const isIncluded = (patterns: string[], file: string) =>
  patterns.reduce((included, pattern) => {
    const glob = pattern.replace(/^!+/, "");
    if (glob === pattern) return new Bun.Glob(glob).match(file) || included;
    return new Bun.Glob(glob).match(file) || new Bun.Glob(`${glob}/**`).match(file) ? false : included;
  }, false);

const byId = (left: string, right: string) => left.localeCompare(right);

const biomeScope = ({ includes, overrides }: BiomeScoping, file: string) => {
  if (file.includes("node_modules/") || !isIncluded(includes, file)) return null;
  const matched = overrides.filter((override) => isIncluded(override.includes ?? [], file));
  if (matched.some((override) => override.linter?.enabled === false)) return null;
  const akanRules = matched
    .flatMap((override) => override.plugins ?? [])
    .map((plugin) => path.basename(plugin, ".grit"))
    .flatMap((rule) => tierRulesOf[rule] ?? [rule])
    .map((id) => `akan/${id}`);
  const hooks = matched.some((override) => override.linter?.rules?.correctness?.useHookAtTopLevel === "error");
  return [...new Set([...akanRules, ...(hooks ? [hooksRule] : [])])].sort(byId);
};

const repoBiomeScope = (file: string) => {
  const nested = nestedConfigs.find((config) => file.startsWith(config.dir));
  return biomeScope(nested ? { includes: repoScoping.includes, overrides: nested.overrides } : repoScoping, file);
};

const workspaceFiles = [
  "apps/demo/akan.config.ts",
  "apps/demo/main.ts",
  "apps/demo/client.ts",
  "apps/demo/server.ts",
  "apps/demo/page/_layout.tsx",
  "apps/demo/page/user/[userId]/_index.tsx",
  "apps/demo/page/robots.ts",
  "apps/demo/page/user/_index.test.tsx",
  "apps/demo/lib/cnst.ts",
  "apps/demo/lib/st.ts",
  "apps/demo/lib/useClient.ts",
  "apps/demo/lib/option.ts",
  "apps/demo/lib/__lib/lib.signal.ts",
  "apps/demo/lib/user/index.tsx",
  "apps/demo/lib/user/user.constant.ts",
  "apps/demo/lib/user/user.dictionary.ts",
  "apps/demo/lib/user/user.document.ts",
  "apps/demo/lib/user/user.service.ts",
  "apps/demo/lib/user/user.signal.ts",
  "apps/demo/lib/user/user.store.ts",
  "apps/demo/lib/user/user.service.test.ts",
  "apps/demo/lib/user/user.signal.test.ts",
  "apps/demo/lib/user/user.store.test.ts",
  "apps/demo/lib/user/User.Template.tsx",
  "apps/demo/lib/user/User.Unit.tsx",
  "apps/demo/lib/user/User.Util.tsx",
  "apps/demo/lib/user/User.View.tsx",
  "apps/demo/lib/user/User.Zone.tsx",
  "apps/demo/lib/user/User.Zone.test.tsx",
  "apps/demo/lib/_mailer/mailer.service.ts",
  "apps/demo/lib/__scalar/address/address.constant.ts",
  "apps/demo/ui/Badge.tsx",
  "apps/demo/ui/Badge.test.tsx",
  "apps/demo/ui/Recipe/badge.ts",
  "apps/demo/webkit/useShare.tsx",
  "apps/demo/webkit/share.ts",
  "apps/demo/srvkit/mailGuard.ts",
  "apps/demo/common/format.ts",
  "apps/demo/common/format.test.ts",
  "apps/demo/native/camera/index.ts",
  "apps/demo/script/migration/renameField.ts",
  "apps/demo/script/seed.ts",
  "apps/demo/env/env.client.ts",
  "libs/kit/index.ts",
  "libs/kit/lib/dict.ts",
  "libs/kit/lib/file/file.signal.ts",
  "libs/kit/common/slug.ts",
  "libs/kit/ui/Field.tsx",
  "libs/kit/webkit/useField.tsx",
  "libs/kit/srvkit/storage.ts",
  "pkgs/tool/index.ts",
  "pkgs/tool/ui/Panel.tsx",
  "pkgs/tool/common/slug.ts",
  "pkgs/tool/tool.store.ts",
  "pkgs/tool/tool.test.ts",
  "apps/demo/dist/main.ts",
  "apps/demo/.akan/route.ts",
  "apps/demo/ios/DerivedData/build.ts",
  "apps/demo/script/build.js",
  "apps/demo/README.md",
  "dump/records.ts",
  "local/notes.ts",
  "infra/master/createRecords.ts",
  "node_modules/tool/index.ts",
  ".claude/skills/probe.ts",
];

const templateFiles = ["pkgs/contract/env.ts", "apps/demo/.claude/probe.ts"];

const repoFiles = [
  "apps/akan/page/_layout.tsx",
  "apps/akan/page/v1/_layout.tsx",
  "apps/akan/page/v1/docs/intro/_index.tsx",
  "apps/akan/ui/Start.tsx",
  "libs/shared/lib/user/user.signal.ts",
  "pkgs/akanjs/ui/Button.tsx",
  "pkgs/akanjs/ui/Button.test.tsx",
  "pkgs/akanjs/client/router.ts",
  "pkgs/akanjs/store/baseSt.store.ts",
  "pkgs/@akanjs/devkit/lint/linter.ts",
  "pkgs/@akanjs/devkit/lint/__fixtures__/no-web-storage/bad.tsx",
  "pkgs/@akanjs/cli/ui/Dashboard.tsx",
  "pkgs/@akanjs/native/packages/core/src/contract.ts",
  "pkgs/@akanjs/native/packages/core/vectors/acl.ts",
  "benchmarks/sample-app-productivity/tmp/run.ts",
  "benchmarks/sample-app-productivity/workspaces/a/apps/demo/main.ts",
  "benchmarks/api-benchmark/run.ts",
];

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
  await rm(tempRoot, { recursive: true, force: true });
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
  sources,
);

const workspaceScopeFiles = [...workspaceFiles, ...templateFiles];
const workspaceScopes = await createWorkspace(
  "workspace-scopes",
  `${presetImport}\n\nexport default { ...akan.base, jsPlugins: ["./scopeProbe.ts"] };\n`,
  probeFiles(workspaceScopeFiles),
);

const repoScopeFiles = [...workspaceFiles, ...repoFiles];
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

  test("lints the workspace files Biome lints, each with the akan rules biome.base.json applies there", async () => {
    const expected = Object.fromEntries(workspaceScopeFiles.map((file) => [file, biomeScope(workspaceScoping, file)]));
    expect(Object.values(expected).filter((scope) => scope === null).length).toBeGreaterThan(15);
    expect(new Set(Object.values(expected).flatMap((scope) => scope ?? [])).size).toBe(
      Object.keys(akanLintPlugin.rules).length + 1,
    );
    expect(await lintScopes(workspaceScopes, workspaceScopeFiles)).toEqual(expected);
  }, 60_000);

  test("lints this repository's files Biome lints, each with the akan rules its biome.json files apply there", async () => {
    const expected = Object.fromEntries(repoScopeFiles.map((file) => [file, repoBiomeScope(file)]));
    expect(nestedConfigs.map((config) => config.dir)).toContain("apps/akan/page/v1/");
    expect(expected["apps/akan/page/v1/docs/intro/_index.tsx"]).toEqual([]);
    expect(expected["pkgs/akanjs/ui/Button.tsx"]).toContain("akan/no-raw-palette-class");
    expect(await lintScopes(repoScopes, repoScopeFiles)).toEqual(expected);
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
      "libs/kit/common/settle.ts": [
        "4 typescript/no-floating-promises warn",
        "8 typescript/await-thenable warn",
        "8 typescript/no-misused-promises error",
      ],
    });
  }, 60_000);
});
