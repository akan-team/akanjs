import { expect, setDefaultTimeout, spyOn, test } from "bun:test";
import { copyFile, mkdir, readdir, symlink } from "node:fs/promises";
import path from "node:path";
import { LibExecutor, WorkspaceExecutor } from "@akanjs/devkit/executors";
import { makeCliTempWorkspace, tempRoots } from "@akanjs/devkit/test/testHelpers";
import { Logger } from "akanjs/common";

//? Verifies a whole app, with the type check and the build that takes, through the CLI from source.
setDefaultTimeout(300_000);

const repoRoot = path.resolve(import.meta.dir, "../../../..");
const track = tempRoots();

//? Only what git tracks: a checkout's `env/` holds the values of whoever works in it.
const copyLibrary = async (root: string, lib: string) => {
  const listed = Bun.spawnSync(["git", "ls-files", "-z", "--", `libs/${lib}`], { cwd: repoRoot });
  for (const file of listed.stdout.toString().split("\0").filter(Boolean)) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await copyFile(path.join(repoRoot, file), path.join(root, file));
  }
};

const linkPackages = async (root: string) => {
  await mkdir(path.join(root, "node_modules/@akanjs"), { recursive: true });
  const installed = (await readdir(path.join(repoRoot, "node_modules"))).filter((name) => name !== "@akanjs");
  const links = [
    ...installed.map((name) => [`node_modules/${name}`, name]),
    ...["akanjs", "@akanjs/devkit"].map((name) => [`pkgs/${name}`, name]),
  ] as const;
  for (const [from, name] of links)
    await symlink(path.join(repoRoot, from), path.join(root, "node_modules", name), "junction");
};

const freshWorkspace = async () => {
  const { root } = track(await makeCliTempWorkspace());
  const workspace = WorkspaceExecutor.fromRoot({ workspaceRoot: root, repoName: "myrepo" });
  const libs = ["util", "shared"];
  const dict = { repoName: "myrepo", appName: "shop", serveDomain: "localhost", owner: "" };
  await workspace.applyTemplate({ basePath: ".", template: "workspaceRoot", dict, overwrite: true });
  for (const lib of libs) await copyLibrary(root, lib);
  await workspace.applyTemplate({ basePath: "apps/shop", template: "app", dict, options: { libs } });
  await linkPackages(root);
  for (const lib of libs) await LibExecutor.from(workspace, lib).scan();
  return root;
};

const akan = async (cwd: string, args: string[]) => {
  const child = Bun.spawn([process.execPath, path.join(import.meta.dir, "../index.ts"), ...args], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { said: stdout + stderr, code };
};

test("the modules `create-module` writes beside a library's user and admin pass `akan verify` as they come out", async () => {
  spyOn(Logger, "rawLog").mockImplementation(() => undefined);
  const root = await freshWorkspace();

  for (const model of ["user", "admin"]) {
    const { said, code } = await akan(root, ["create-module", model, "shop"]);
    expect([code, said]).toEqual([0, expect.stringContaining(`${model} extends the model of libs/shared`)]);
  }
  const { said, code } = await akan(root, ["verify", "shop"]);

  expect([said.split("\n").filter((line) => line.startsWith("verify ")), code]).toEqual([
    [expect.stringMatching(/^verify ok · shop · .*server .*build /)],
    0,
  ]);
});
