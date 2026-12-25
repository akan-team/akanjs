import { describe, expect, spyOn, test } from "bun:test";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { AppExecutor, LibExecutor, WorkspaceExecutor } from "@akanjs/devkit/executors";
import { MaintainabilityContract } from "@akanjs/devkit/quality/maintainabilityContract";
import { makeCliTempWorkspace, tempRoots, writeText } from "@akanjs/devkit/test/testHelpers";
import { Logger } from "akanjs/common";

const track = tempRoots();

const git = (cwd: string, args: string[]) => {
  const proc = Bun.spawnSync(
    [
      "git",
      "-c",
      "user.email=dev@example.com",
      "-c",
      "user.name=dev",
      "-c",
      "commit.gpgsign=false",
      "-c",
      "core.autocrlf=false",
      ...args,
    ],
    { cwd, env: { ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(cwd) } },
  );
  if (proc.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed: ${proc.stderr.toString()}`);
  return proc.stdout.toString();
};

const envFilesOf = async (root: string, sysDir: string) => {
  const envDir = path.join(root, sysDir, "env");
  const names = (await readdir(envDir)).sort();
  return Object.fromEntries(
    await Promise.all(names.map(async (name) => [name, await readFile(path.join(envDir, name), "utf8")] as const)),
  );
};

const syncAll = async (workspace: WorkspaceExecutor) => {
  await LibExecutor.from(workspace, "mylib").scan();
  await AppExecutor.from(workspace, "myapp").scan();
};

describe("a clone of a scaffolded workspace", () => {
  test("gets back, on its first sync, the env files the scaffold's .gitignore keeps out of git", async () => {
    spyOn(Logger, "rawLog").mockImplementation(() => undefined);
    const { root } = track(await makeCliTempWorkspace());
    const { root: cloneParent } = track(await makeCliTempWorkspace());
    const workspace = WorkspaceExecutor.fromRoot({ workspaceRoot: root, repoName: "myrepo" });
    const dict = { repoName: "myrepo", appName: "myapp", serveDomain: "localhost", owner: "" };
    await workspace.applyTemplate({ basePath: ".", template: "workspaceRoot", dict, overwrite: true });
    await workspace.applyTemplate({ basePath: "apps/myapp", template: "app", dict, options: { libs: [] } });
    await workspace.applyTemplate({ basePath: "libs/mylib", template: "libRoot", dict: { libName: "mylib" } });
    await syncAll(workspace);
    git(root, ["init", "-q"]);
    git(root, ["add", "-A"]);
    git(root, ["commit", "-q", "-m", "scaffold"]);
    const cloneRoot = path.join(cloneParent, "clone");
    git(cloneParent, ["clone", "-q", root, cloneRoot]);
    const ignored = git(root, ["ls-files", "--others", "--ignored", "--exclude-standard", "--", "*/env/*"]);

    expect(ignored.split("\n").filter(Boolean).sort()).toEqual([
      "apps/myapp/env/env.client.debug.ts",
      "apps/myapp/env/env.client.develop.ts",
      "apps/myapp/env/env.client.local.ts",
      "apps/myapp/env/env.client.main.ts",
      "apps/myapp/env/env.client.testing.ts",
      "apps/myapp/env/env.server.debug.ts",
      "apps/myapp/env/env.server.develop.ts",
      "apps/myapp/env/env.server.local.ts",
      "apps/myapp/env/env.server.main.ts",
      "apps/myapp/env/env.server.testing.ts",
      "apps/myapp/env/env.server.type.ts",
      "libs/mylib/env/env.server.testing.ts",
      "libs/mylib/env/env.server.type.ts",
    ]);
    expect(Object.keys(await envFilesOf(cloneRoot, "apps/myapp"))).toEqual([
      "env.client.ts",
      "env.client.type.ts",
      "env.server.ts",
    ]);

    await syncAll(WorkspaceExecutor.fromRoot({ workspaceRoot: cloneRoot, repoName: "myrepo" }));

    expect(await envFilesOf(cloneRoot, "apps/myapp")).toEqual(await envFilesOf(root, "apps/myapp"));
    expect(await envFilesOf(cloneRoot, "libs/mylib")).toEqual(await envFilesOf(root, "libs/mylib"));
    expect(git(cloneRoot, ["status", "--porcelain", "--", "apps/myapp/env", "libs/mylib/env"])).toBe("");
  }, 60_000);

  test("is held to the baseline its workspace recorded", async () => {
    const { root, workspace } = track(await makeCliTempWorkspace());
    const { root: cloneParent } = track(await makeCliTempWorkspace());
    await workspace.applyTemplate({ basePath: ".", template: "workspaceRoot/.gitignore.template", overwrite: true });
    await writeText(path.join(root, "apps/myapp/lib/court/Court.Zone.tsx"), "// line\n".repeat(450));
    const contractIn = (workspaceRoot: string) =>
      new MaintainabilityContract(workspaceRoot, { type: "app", name: "myapp" });
    expect((await contractIn(root).seed()).result).toBe("written");
    git(root, ["init", "-q", "-b", "main"]);
    git(root, ["add", "-A"]);
    git(root, ["commit", "-q", "-m", "baseline"]);
    const cloneRoot = path.join(cloneParent, "clone");
    git(cloneParent, ["clone", "-q", root, cloneRoot]);

    expect(await contractIn(root).enforce({ fix: false })).toEqual([]);
    expect(await contractIn(cloneRoot).enforce({ fix: false })).toEqual([]);
  }, 60_000);
});

describe("the scaffold's .gitignore", () => {
  const ignoredAmong = async (files: string[]) => {
    const { root, workspace } = track(await makeCliTempWorkspace());
    await workspace.applyTemplate({
      basePath: ".",
      template: "workspaceRoot/.gitignore.template",
      overwrite: true,
    });
    git(root, ["init", "-q"]);
    const { stdout } = Bun.spawnSync(["git", "check-ignore", "--stdin"], {
      cwd: root,
      stdin: new Blob([files.join("\n")]),
    });
    return stdout.toString().split("\n").filter(Boolean);
  };

  test("hides what Akan, a native build and a person's local env write", async () => {
    const written = [
      "node_modules/akanjs/package.json",
      "dist/apps/shop/main.js",
      "dist/native/shop/default/build/ios/bundle.json",
      "dist/verify/shop/main.js",
      "local/apps/shop/shop_local.sqlite",
      "local/apps/shop/runtime/dev.log",
      "local/docker-compose.yaml",
      "local/transfer/task.jsonl",
      "dump/shop.json",
      "apps/shop/.akan/csr/index.html",
      "apps/shop/local/storage/a.png",
      "libs/util/local/testing.sqlite",
      "pkgs/tool/local/testing.sqlite",
      "pkgs/tool/dist/index.js",
      "pkgs/@scope/tool/dist/index.js",
      "pkgs/@scope/tool/build/index.js",
      "apps/shop/native/scan/android/build/outputs/scan.aar",
      "apps/shop/native/scan/ios/build/scan.o",
      "apps/shop/native/scan/dist/index.js",
      "libs/util/native/scan/android/build/outputs/scan.aar",
      ".env",
      ".env.local",
      ".env.production",
      "apps/shop/.env.local",
      "prod.env",
    ];
    expect(await ignoredAmong(written)).toEqual(written);
  });

  test("shows a module, a page and a component whatever their name, and no index sync writes for them", async () => {
    const names = ["build", "dist", "dump", "local"];
    const sources = names.flatMap((name) => [
      `apps/shop/lib/${name}/${name}.constant.ts`,
      `apps/shop/lib/_${name}/${name}.service.ts`,
      `apps/shop/lib/__scalar/${name}/${name}.constant.ts`,
      `libs/util/lib/${name}/${name}.constant.ts`,
      `apps/shop/page/${name}/_index.tsx`,
      `apps/shop/page/(shop)/${name}/[${name}Id]/_index.tsx`,
      `apps/shop/ui/${name}/index.tsx`,
      `apps/shop/srvkit/${name}/index.ts`,
      `pkgs/tool/src/${name}/index.ts`,
    ]);
    const generated = names.map((name) => `apps/shop/lib/${name}/index.ts`);
    expect(await ignoredAmong([...sources, ".env.example", ...generated])).toEqual(generated);
  });

  test("shows the records a check compares with, and hides the manifests sync writes", async () => {
    const records = [
      "apps/shop/akan.baseline.json",
      "apps/shop/akan.budget.json",
      "libs/util/akan.baseline.json",
      "pkgs/@scope/tool/akan.baseline.json",
      "akan.subspace.json",
    ];
    const manifests = ["apps/shop/akan.app.json", "libs/util/akan.lib.json"];
    expect(await ignoredAmong([...records, ...manifests])).toEqual(manifests);
  });
});
