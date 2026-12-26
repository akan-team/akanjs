import { afterEach, describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { TestFolders } from "../test/testHelpers";
import { GitRevision } from "./gitRevision";

const roots: string[] = [];
const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => TestFolders.remove(root)));
});

const repoOf = async () => {
  const root = await mkdtemp(path.join(tmpdir(), "akan-git-"));
  roots.push(root);
  const git = (...args: string[]) => {
    const result = Bun.spawnSync(
      ["git", "-c", "user.name=akan", "-c", "user.email=akan@example.com", "-c", "commit.gpgsign=false", ...args],
      { cwd: root, env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" } },
    );
    expect(result.exitCode).toBe(0);
    return result.stdout.toString().trim();
  };
  const write = async (file: string, text: string) => {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), text);
  };
  git("init", "-q", "-b", "main");
  return { root, git, write };
};

describe("GitRevision", () => {
  it("runs git with the repository's fsmonitor command and hooks switched off", async () => {
    const { root, git, write } = await repoOf();
    const marker = path.join(root, "fsmonitor-ran");
    await write("monitor.sh", `#!/bin/sh\ntouch ${marker}\n`);
    git("config", "core.fsmonitor", `sh ${path.join(root, "monitor.sh")}`);
    expect(await new GitRevision(root).run(["status", "--porcelain"])).not.toBeNull();
    expect(await Bun.file(marker).exists()).toBe(false);
    expect(GitRevision.argv(["status"])).toEqual([
      "git",
      "-c",
      "core.fsmonitor=",
      "-c",
      "core.hooksPath=/dev/null",
      "status",
    ]);
  });

  it("lists each changed file with its change, a rename as a removal and an addition", async () => {
    const { root, git, write } = await repoOf();
    await write(".gitignore", "apps/*/scripts\n");
    await write("apps/demo/lib/memo/memo.constant.ts", "a\n");
    await write("apps/demo/lib/memo/memo.service.ts", "b\n");
    await write("apps/demo/lib/memo/memo.store.ts", "c\n");
    git("add", "-A");
    git("commit", "-q", "--no-verify", "-m", "base");
    const base = git("rev-parse", "HEAD");
    await write("apps/demo/lib/memo/memo.constant.ts", "a2\n");
    await unlink(path.join(root, "apps/demo/lib/memo/memo.service.ts"));
    git("mv", "apps/demo/lib/memo/memo.store.ts", "apps/demo/lib/memo/memo2.store.ts");
    await write("apps/demo/lib/memo/memo.signal.ts", "d\n");
    await write("apps/demo/scripts/seed.ts", "e\n");
    const git2 = new GitRevision(root);
    expect(await git2.changedFilesSince(base)).toEqual([
      { file: "apps/demo/lib/memo/memo.constant.ts", change: "changed" },
      { file: "apps/demo/lib/memo/memo.service.ts", change: "removed" },
      { file: "apps/demo/lib/memo/memo.signal.ts", change: "added" },
      { file: "apps/demo/lib/memo/memo.store.ts", change: "removed" },
      { file: "apps/demo/lib/memo/memo2.store.ts", change: "added" },
    ]);
    expect((await git2.workingFiles()).sort(byName)).toEqual([
      "apps/demo/lib/memo/memo.constant.ts",
      "apps/demo/lib/memo/memo.service.ts",
      "apps/demo/lib/memo/memo.signal.ts",
      "apps/demo/lib/memo/memo2.store.ts",
    ]);
    expect([...(await git2.filesAt(base, () => true)).keys()].sort(byName)).toEqual([
      "apps/demo/lib/memo/memo.constant.ts",
      "apps/demo/lib/memo/memo.service.ts",
      "apps/demo/lib/memo/memo.store.ts",
    ]);
  });

  it("says so when HEAD shares no commit with the revision, instead of comparing with its tip", async () => {
    const { git, write, root } = await repoOf();
    await write("apps/demo/a.ts", "a\n");
    git("add", "-A");
    git("commit", "-q", "--no-verify", "-m", "main");
    git("checkout", "-q", "--orphan", "other");
    await write("apps/demo/b.ts", "b\n");
    git("add", "-A");
    git("commit", "-q", "--no-verify", "-m", "other");
    const revision = new GitRevision(root);
    expect((await revision.forkPointOf("main")).error).toContain("shares no commit with main");
    expect((await revision.forkPointOf(null)).error).toContain("shares no commit with main");
    expect((await revision.forkPointOf("-x")).error).toBe("-x is not a commit in this repository.");
  });

  it("runs git with the env it is given, and answers null for a failed command", async () => {
    const { root } = await repoOf();
    const revision = new GitRevision(root);
    const env = { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "akan.probe", GIT_CONFIG_VALUE_0: "seen" };
    expect((await revision.run(["config", "--get", "akan.probe"], env))?.trim()).toBe("seen");
    expect(await revision.run(["rev-parse", "--verify", "--quiet", "no-such-branch"])).toBeNull();
  });

  it("refuses, when strict, a shallow clone holding none of the default branches, which otherwise falls back to HEAD", async () => {
    const origin = await repoOf();
    await origin.write("apps/demo/a.ts", "a\n");
    origin.git("add", "-A");
    origin.git("commit", "-q", "--no-verify", "-m", "one");
    await origin.write("apps/demo/a.ts", "b\n");
    origin.git("commit", "-q", "--no-verify", "-am", "two");
    const shallow = await repoOf();
    shallow.git("fetch", "-q", "--depth=1", `file://${origin.root}`, "+refs/heads/main:refs/remotes/pull/1/merge");
    shallow.git("checkout", "-q", "--detach", "refs/remotes/pull/1/merge");
    const revision = new GitRevision(shallow.root);
    expect((await revision.forkPointOf(null)).sha).toBe(shallow.git("rev-parse", "HEAD"));
    expect(await revision.forkPointOf(null, { strict: true })).toEqual({
      error: "this is a shallow clone, and none of the default branches is fetched.",
    });
  });

  it("takes the pull request's target in a CI checkout, which names no default branch", async () => {
    const origin = await repoOf();
    origin.git("checkout", "-q", "-b", "develop");
    await origin.write("apps/demo/a.ts", "a\n");
    origin.git("add", "-A");
    origin.git("commit", "-q", "--no-verify", "-m", "one");
    const forkPoint = origin.git("rev-parse", "HEAD");
    origin.git("checkout", "-q", "-b", "work");
    await origin.write("apps/demo/a.ts", "b\n");
    origin.git("commit", "-q", "--no-verify", "-am", "two");
    const checkout = await repoOf();
    checkout.git("remote", "add", "origin", `file://${origin.root}`);
    checkout.git("fetch", "-q", "origin", "+refs/heads/*:refs/remotes/origin/*");
    checkout.git("checkout", "-q", "--detach", "refs/remotes/origin/work");
    const revision = new GitRevision(checkout.root);
    const target = process.env.GITHUB_BASE_REF;
    try {
      process.env.GITHUB_BASE_REF = "develop";
      expect(await revision.forkPointOf(null, { strict: true })).toEqual({ sha: forkPoint });
      //? A push has no target, and GitHub sets the variable to an empty text then.
      process.env.GITHUB_BASE_REF = "";
      expect(await revision.forkPointOf(null, { strict: true })).toEqual({ sha: checkout.git("rev-parse", "HEAD") });
    } finally {
      if (target === undefined) delete process.env.GITHUB_BASE_REF;
      else process.env.GITHUB_BASE_REF = target;
    }
  });

  it("marks a workspace with no history at all as absent, apart from history that is only missing", async () => {
    const { root } = await repoOf();
    expect(await new GitRevision(root).forkPointOf(null, { strict: true })).toEqual({
      error: "The repository has no commit to compare with yet.",
      absent: true,
    });
  });
});
