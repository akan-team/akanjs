import { expect, test } from "bun:test";
import { mkdir, symlink } from "node:fs/promises";
import path from "node:path";
import { AppExecutor } from "@akanjs/devkit/executors";
import { Linter } from "@akanjs/devkit/lint/linter";
import { AkanQualityScanner } from "@akanjs/devkit/quality/qualityScanner";
import { makeCliTempWorkspace, tempRoots, writeJson, writeText } from "@akanjs/devkit/test/testHelpers";

const repoRoot = path.resolve(import.meta.dir, "../../../..");
const track = tempRoots();

test("a fresh sample draws no warning, the render rules and one that reads the app's own generated types included", async () => {
  const { root, workspace } = track(await makeCliTempWorkspace());
  const dict = { repoName: "repo", appName: "myapp", serveDomain: "localhost", owner: "" };
  await workspace.applyTemplate({ basePath: ".", template: "workspaceRoot", dict, overwrite: true });
  for (const template of ["app", "appSample"])
    await workspace.applyTemplate({ basePath: "apps/myapp", template, dict, options: { libs: [] }, overwrite: true });
  await symlink(path.join(repoRoot, "node_modules"), path.join(root, "node_modules"), "junction");
  //? Windows resolves the repo's relative `node_modules/@akanjs/devkit` link against the junction it is met through.
  if (process.platform === "win32") {
    await mkdir(path.join(root, "pkgs", "@akanjs"), { recursive: true });
    await symlink(path.join(repoRoot, "pkgs/@akanjs/devkit"), path.join(root, "pkgs/@akanjs/devkit"), "junction");
  }
  const { compilerOptions } = await Bun.file(path.join(repoRoot, "tsconfig.json")).json();
  const paths = Object.entries(compilerOptions.paths as Record<string, string[]>).map(([name, files]) => [
    name,
    name.startsWith("akanjs") ? files.map((file) => path.join(repoRoot, file).replaceAll("\\", "/")) : files,
  ]);
  await writeJson(path.join(root, "tsconfig.json"), {
    compilerOptions: { ...compilerOptions, paths: Object.fromEntries(paths) },
  });
  await writeText(
    path.join(root, Linter.configFile),
    `import { akan } from "@akanjs/devkit/lint";

export default akan.compose(akan.base, akan.typeAware, { rules: { "typescript/no-unnecessary-condition": "warn" } });
`,
  );
  await AppExecutor.from(workspace, "myapp").scanSync();

  //? A canary that rule reports: with the types unread, the sample would pass whatever it held.
  const canary = "apps/myapp/lib/task/canary.ts";
  await writeText(
    path.join(root, canary),
    'import type { cnst } from "@apps/myapp/client";\n\nexport const titleOf = (task: cnst.Task) => task.title ?? "none";\n',
  );
  const lint = await Linter.run({ root, targets: ["apps/myapp"], typeAware: true });
  const ssr = await new AkanQualityScanner().scanSsr(root, ["apps/myapp"]);

  expect(lint.map(({ category, location }) => `${location?.path} ${category}`)).toEqual([
    `${canary} typescript/no-unnecessary-condition`,
  ]);
  expect(ssr.map(({ file, rule }) => `${file} ${rule}`)).toEqual([]);
}, 120_000);
