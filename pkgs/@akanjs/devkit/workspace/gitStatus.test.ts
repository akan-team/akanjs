import { describe, expect, test } from "bun:test";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { tempDirs } from "../test/testHelpers";
import { GitStatus } from "./gitStatus";

const makeTempRoot = tempDirs("akan-git-status-");

const repoOf = async () => {
  const root = await makeTempRoot();
  const git = (...args: string[]) =>
    expect(
      Bun.spawnSync(
        ["git", "-c", "user.name=akan", "-c", "user.email=akan@example.com", "-c", "commit.gpgsign=false", ...args],
        { cwd: root },
      ).exitCode,
    ).toBe(0);
  const write = async (file: string, text: string) => {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), text);
  };
  git("init", "-q", "-b", "main");
  return { root, git, write };
};

describe("GitStatus", () => {
  test("parses porcelain -z output, a rename as the file it took away and the one it made", () => {
    const status = [
      " M apps/minimal/lib/memo/memo.service.ts",
      "R  libs/shared/ui/New.tsx",
      "libs/util/ui/Old.tsx",
      "C  apps/minimal/ui/Copy.tsx",
      "apps/minimal/ui/Card.tsx",
      "?? pkgs/@akanjs/cli/verify/my file.ts",
      "",
    ].join("\0");
    expect(GitStatus.parse(status)).toEqual([
      { code: " M", file: "apps/minimal/lib/memo/memo.service.ts" },
      { code: "D ", file: "libs/util/ui/Old.tsx" },
      { code: "R ", file: "libs/shared/ui/New.tsx" },
      { code: "C ", file: "apps/minimal/ui/Copy.tsx" },
      { code: "??", file: "pkgs/@akanjs/cli/verify/my file.ts" },
    ]);
  });

  test("keeps only paths under the workspace prefix and makes them workspace-relative", () => {
    const status = [" M repo/apps/minimal/main.ts", " M other/README.md", ""].join("\0");
    expect(GitStatus.parse(status, "repo/")).toEqual([{ code: " M", file: "apps/minimal/main.ts" }]);
    expect(GitStatus.parse("R  other/a.ts\0repo/libs/util/a.ts\0", "repo/")).toEqual([
      { code: "D ", file: "libs/util/a.ts" },
    ]);
  });

  test("reads changes relative to a workspace below the repository root", async () => {
    const { root, git, write } = await repoOf();
    await write("ws/apps/demo/main.ts", "export {};\n");
    await write("other.ts", "export {};\n");
    git("add", "-A");
    git("commit", "-q", "-m", "init");
    await write("ws/apps/demo/main.ts", "export const a = 1;\n");
    await write("other.ts", "export const b = 1;\n");
    expect(await GitStatus.changesIn(path.join(root, "ws"))).toEqual([{ code: " M", file: "apps/demo/main.ts" }]);
  });

  test("counts a re-edit of an already dirty file, a new file and a revert, but not an untouched dirty file", async () => {
    const { root, git, write } = await repoOf();
    await write("apps/demo/a.ts", "a\n");
    await write("apps/demo/b.ts", "b\n");
    await write("apps/demo/c.ts", "c\n");
    git("add", "-A");
    git("commit", "-q", "-m", "init");
    await write("apps/demo/a.ts", "a1\n");
    await write("apps/demo/b.ts", "b1\n");
    await write("apps/demo/c.ts", "c1\n");
    const before = await GitStatus.snapshot(root);
    await write("apps/demo/a.ts", "a2\n");
    await write("apps/demo/c.ts", "c\n");
    await write("libs/shared/new.ts", "n\n");
    const changed = GitStatus.changedBetween(before, await GitStatus.snapshot(root));
    expect(changed.map(({ file }) => file).sort((a, b) => a.localeCompare(b))).toEqual([
      "apps/demo/a.ts",
      "apps/demo/c.ts",
      "libs/shared/new.ts",
    ]);
    await rm(path.join(root, "libs"), { recursive: true });
    const settled = await GitStatus.snapshot(root);
    expect(GitStatus.changedBetween(settled, await GitStatus.snapshot(root))).toEqual([]);
  });

  test("maps changed paths to app, lib and scoped package names", () => {
    const files = ["apps/demo/main.ts", "apps/demo/ui/Card.tsx", "libs/shared/index.ts", "pkgs/@akanjs/cli/a.ts"];
    expect(GitStatus.targetsOf(files, "apps")).toEqual(["demo"]);
    expect(GitStatus.targetsOf(files, "libs")).toEqual(["shared"]);
    expect(GitStatus.targetsOf([...files, "pkgs/akanjs/x.ts"], "pkgs")).toEqual(["@akanjs/cli", "akanjs"]);
  });
});
