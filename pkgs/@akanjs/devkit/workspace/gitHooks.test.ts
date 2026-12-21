import { describe, expect, test } from "bun:test";
import { chmod, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { isolateEnv, tempDirs, writeText } from "../test/testHelpers";
import { GitHooks } from "./gitHooks";

const makeTempRoot = tempDirs("akan-git-hooks-");
isolateEnv({ GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" });

const git = (cwd: string, ...args: string[]) => {
  const proc = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  return { ok: proc.exitCode === 0, out: proc.stdout.toString().trim() };
};

const workspaceWithHook = async (mode: number) => {
  const root = await realpath(await makeTempRoot());
  const hook = path.join(root, GitHooks.hook);
  await writeText(hook, "set -e\necho hook ran\nexit 1\n");
  await chmod(hook, mode);
  return { root, hook };
};

const posix = process.platform === "win32" ? test.skip : test;

describe("GitHooks", () => {
  test("has nothing to report without a hook file or outside a repository", async () => {
    const bare = await realpath(await makeTempRoot());
    expect(await GitHooks.inspect(bare)).toBe("none");
    const { root } = await workspaceWithHook(0o755);
    expect(await GitHooks.inspect(root)).toBe("none");
    git(root, "init", "-q");
    expect(await GitHooks.inspect(root)).toBe("unwired");
  });

  posix("wires an unwired repository, so git refuses a commit the hook refuses", async () => {
    const { root, hook } = await workspaceWithHook(0o644);
    git(root, "init", "-q");
    expect(await GitHooks.inspect(root)).toBe("unwired");

    expect(await GitHooks.wire(root)).toEqual({ config: true, mode: true });

    expect(git(root, "config", "--get", "core.hooksPath").out).toBe(GitHooks.dir);
    expect((await stat(hook)).mode & 0o111).not.toBe(0);
    expect(await GitHooks.inspect(root)).toBe("wired");
    git(root, "add", ".");
    const commit = Bun.spawnSync(
      ["git", "-c", "user.name=a", "-c", "user.email=a@example.com", "commit", "-q", "-m", "x"],
      { cwd: root, stdout: "pipe", stderr: "pipe" },
    );
    expect(commit.exitCode).not.toBe(0);
    expect(commit.stderr.toString()).toContain("hook ran");
    expect(await GitHooks.wire(root)).toEqual({ config: false, mode: false });
  });

  posix("reports a wired hook that is not executable, and fixes only the mode", async () => {
    const { root, hook } = await workspaceWithHook(0o644);
    git(root, "init", "-q");
    git(root, "config", "core.hooksPath", GitHooks.dir);
    expect(await GitHooks.inspect(root)).toBe("not-executable");

    expect(await GitHooks.wire(root)).toEqual({ config: false, mode: true });
    expect((await stat(hook)).mode & 0o111).not.toBe(0);
  });

  test("leaves another hooks path of the repository alone", async () => {
    const { root } = await workspaceWithHook(0o755);
    git(root, "init", "-q");
    git(root, "config", "core.hooksPath", "tools/hooks");
    expect(await GitHooks.inspect(root)).toBe("wired");
    expect(await GitHooks.wire(root)).toEqual({ config: false, mode: false });
    expect(git(root, "config", "--get", "core.hooksPath").out).toBe("tools/hooks");
  });

  test("never writes the config of an outer repository", async () => {
    const outer = await realpath(await makeTempRoot());
    git(outer, "init", "-q");
    const inner = path.join(outer, "ws");
    await writeText(path.join(inner, GitHooks.hook), "echo hi\n");
    expect(await GitHooks.inspect(inner)).toBe("none");
    expect(await GitHooks.wire(inner)).toEqual({ config: false, mode: false });
    expect(git(outer, "config", "--get", "core.hooksPath").ok).toBe(false);
  });
});
