import { afterEach, describe, expect, mock, test } from "bun:test";
import { mkdtemp, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { makeCliTempWorkspace, tempRoots, writeJson, writeText } from "@akanjs/devkit/test/testHelpers";
import { AkanReleaseRunner } from "./akanRelease.runner";
import type { ReleaseRuns } from "./releaseRuns";
import { StableRelease } from "./stableRelease";

const track = tempRoots();
const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

const packages = ["akanjs", "@akanjs/cli"];
const changelog = [
  "# akanjs",
  "",
  "## 4.0.0",
  "",
  "### Major Changes",
  "",
  "- abc1234: Akan.js 4.0.0. Read **Upgrade notes** first.",
  "",
  "  ## Upgrade notes",
  "",
  "  - Bun 1.5 or later.",
  "",
  "## 3.5.0",
  "",
  "### Minor Changes",
  "",
  "- 2eccc94: Akan.js 3.5.0.",
  "",
].join("\n");
const lineChangelog = changelog.replace(
  /## 4\.0\.0[^]*(?=## 3\.5\.0)/,
  "## 3.5.3\n\n### Patch Changes\n\n- fed9876: A fix.\n\n",
);
const notes = [
  "### Major Changes",
  "",
  "- abc1234: Akan.js 4.0.0. Read **Upgrade notes** first.",
  "",
  "  ## Upgrade notes",
  "",
  "  - Bun 1.5 or later.",
].join("\n");

const git = (root: string, ...args: string[]) => {
  const identity = ["-c", "user.name=release", "-c", "user.email=release@example.com", "-c", "commit.gpgsign=false"];
  const result = Bun.spawnSync(["git", "-c", "core.hooksPath=/dev/null", ...identity, ...args], { cwd: root });
  if (result.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr.toString()}`);
  return result.stdout.toString().trim();
};

const registryWith = (versions: Record<string, string[]>) => {
  const fetched = mock(async (url: string) => {
    const published = versions[decodeURIComponent(new URL(url).pathname.slice(1))];
    if (!published) return new Response("{}", { status: 404 });
    return new Response(
      JSON.stringify({
        "dist-tags": { latest: published.at(-1) },
        versions: Object.fromEntries(published.map((version) => [version, {}])),
      }),
    );
  });
  globalThis.fetch = fetched as never;
  return fetched;
};

const releaseCommit = async ({
  version = "4.0.0",
  pushed = true,
  branch = "main",
  entries = changelog,
}: { version?: string; pushed?: boolean; branch?: string; entries?: string } = {}) => {
  const { root, workspace } = track(await makeCliTempWorkspace());
  for (const name of packages) await writeJson(path.join(root, "pkgs", name, "package.json"), { name, version });
  await writeText(path.join(root, "pkgs/akanjs/CHANGELOG.md"), entries);
  await writeText(path.join(root, ".changeset/README.md"), "# Changesets\n");
  await writeText(path.join(root, ".gitignore"), "dist\n");
  git(root, "init", "--quiet", `--initial-branch=${branch}`);
  git(root, "add", "--all");
  git(root, "commit", "--quiet", "--message", `release: ${version}`);
  if (pushed) {
    const remote = track({ root: await mkdtemp(path.join(os.tmpdir(), "akan-release-remote-")) }).root;
    git(remote, "init", "--quiet", "--bare");
    git(root, "remote", "add", "origin", remote);
    git(root, "push", "--quiet", "origin", branch);
  }
  return { root, workspace, sha: git(root, "rev-parse", "HEAD") };
};

describe("StableRelease", () => {
  test("reads one version's changelog entry, down to the next version heading", () => {
    expect(StableRelease.notesOf(changelog, "4.0.0")).toBe(notes);
    expect(StableRelease.notesOf(changelog, "3.5.0")).toBe("### Minor Changes\n\n- 2eccc94: Akan.js 3.5.0.");
    expect(StableRelease.notesOf(changelog.replaceAll("\n", "\r\n"), "3.5.0")).toBe(
      "### Minor Changes\n\n- 2eccc94: Akan.js 3.5.0.",
    );
  });

  test("answers null for a version with no entry or an empty one", () => {
    expect(StableRelease.notesOf(changelog, "4.0")).toBeNull();
    expect(StableRelease.notesOf(changelog, "4.0.1")).toBeNull();
    expect(StableRelease.notesOf("# akanjs\n\n## 4.0.1\n\n## 4.0.0\n\n- note\n", "4.0.1")).toBeNull();
  });

  test("takes only a plain x.y.z as a release version", () => {
    expect(StableRelease.isStable("4.0.0")).toBe(true);
    expect(["4.0.0-rc.1", "4.0", "v4.0.0", "4.0.0-dev.3", ""].filter(StableRelease.isStable)).toEqual([]);
  });
});

describe("AkanReleaseRunner stable release", () => {
  test("passes a pushed release commit and returns its version, commit and changelog entry", async () => {
    const { workspace, sha } = await releaseCommit();
    const fetched = registryWith({ akanjs: ["3.5.0"], "@akanjs/cli": ["3.5.0", "4.0.0-rc.3"] });

    expect(await new AkanReleaseRunner().checkStableRelease(workspace, packages)).toEqual({
      version: "4.0.0",
      sha,
      notes,
      tag: "latest",
    });
    expect(fetched).toHaveBeenCalledTimes(2);
  });

  test("releases an earlier major from its own branch, under a tag of its own", async () => {
    const { workspace, sha } = await releaseCommit({
      version: "3.5.3",
      branch: "release/3.x",
      entries: lineChangelog,
    });
    registryWith({ akanjs: ["3.5.2", "4.0.0"], "@akanjs/cli": ["3.5.2", "4.0.0"] });

    expect(await new AkanReleaseRunner().checkStableRelease(workspace, packages)).toEqual({
      version: "3.5.3",
      sha,
      notes: "### Patch Changes\n\n- fed9876: A fix.",
      tag: "latest-3",
    });
  });

  test("refuses a version that would move latest, or an earlier line's tag, back", async () => {
    const { root, workspace } = await releaseCommit({ version: "3.5.3", entries: lineChangelog });
    const refusalOf = async (branch: string, published: string[]) => {
      git(root, "branch", "--move", branch);
      registryWith({ akanjs: published, "@akanjs/cli": published });
      return await new AkanReleaseRunner().checkStableRelease(workspace, packages).then(
        ({ tag }) => tag,
        (error: Error) => error.message.split("\n  - ").slice(1),
      );
    };

    expect(await refusalOf("main", ["3.5.2", "4.0.0"])).toEqual([
      "npm's latest is 4.0.0, and every new install would go back to 3.5.3: release it from release/3.x, which publishes under latest-3",
    ]);
    expect(await refusalOf("main", ["3.5.2", "3.6.0"])).toEqual([
      "npm's latest is 3.6.0, and every new install would go back to 3.5.3",
    ]);
    expect(await refusalOf("release/3.x", ["3.5.2"])).toEqual([
      "npm's latest is 3.5.2, so 3.x is no earlier line: release it from main",
    ]);
    expect(await refusalOf("release/3.x", ["3.5.2", "3.6.0", "4.0.0"])).toEqual([
      "npm has 3.6.0, and latest-3 would go back to 3.5.3",
    ]);
    expect(await refusalOf("release/2.x", ["3.5.2", "4.0.0"])).toEqual(["release/2.x releases 2.x versions only"]);
  });

  test("names every reason a commit cannot be released at once", async () => {
    const { root, workspace } = await releaseCommit({ pushed: false });
    await writeJson(path.join(root, "pkgs/@akanjs/cli/package.json"), { name: "@akanjs/cli", version: "3.5.0" });
    await writeJson(path.join(root, "pkgs/akanjs/package.json"), { name: "akanjs", version: "4.1.0" });
    await writeText(path.join(root, ".changeset/late-fix.md"), '---\n"akanjs": patch\n---\n\nA late fix.\n');
    registryWith({ akanjs: ["4.0.0", "4.1.0"] });

    await expect(new AkanReleaseRunner().checkStableRelease(workspace, packages)).rejects.toThrow(
      [
        "akanjs 4.1.0 cannot be released from this commit:",
        "  - the tree has uncommitted changes (pkgs/@akanjs/cli/package.json, pkgs/akanjs/package.json, .changeset/late-fix.md)",
        "  - HEAD is on no remote branch",
        "  - @akanjs/cli carries 3.5.0, and the packages release as one version",
        "  - 1 changeset(s) are left in .changeset (late-fix.md): run `bun run changeset:version` and commit what it writes",
        "  - npm already has akanjs@4.1.0",
        "  - pkgs/akanjs/CHANGELOG.md has no entry under `## 4.1.0`",
      ].join("\n"),
    );
  });

  test("asked for the runs, refuses a commit CI did not pass, by the commit and its tree", async () => {
    const { root, workspace, sha } = await releaseCommit();
    registryWith({ akanjs: ["3.5.0"], "@akanjs/cli": ["3.5.0"] });
    const asked: unknown[] = [];
    const runsAnswering = (problem: string | null) =>
      ({
        ciProblemOf: async (commit: unknown) => {
          asked.push(commit);
          return problem;
        },
      }) as unknown as ReleaseRuns;
    const runner = new AkanReleaseRunner();

    expect(await runner.checkStableRelease(workspace, packages, { runs: runsAnswering(null) })).toMatchObject({ sha });
    expect(asked).toEqual([{ sha, tree: git(root, "rev-parse", "HEAD^{tree}") }]);
    await expect(
      runner.checkStableRelease(workspace, packages, { runs: runsAnswering("CI of this commit ended as failure") }),
    ).rejects.toThrow("cannot be released from this commit:\n  - CI of this commit ended as failure");
  });

  test("refuses a prerelease version and a changelog entry a GitHub release cannot hold", async () => {
    const { root, workspace } = await releaseCommit({ version: "4.0.0-rc.2" });
    registryWith({});
    await expect(new AkanReleaseRunner().checkStableRelease(workspace, packages)).rejects.toThrow(
      "akanjs carries 4.0.0-rc.2, which is no release version",
    );

    for (const name of packages)
      await writeJson(path.join(root, "pkgs", name, "package.json"), { name, version: "4.0.0" });
    await writeText(
      path.join(root, "pkgs/akanjs/CHANGELOG.md"),
      `# akanjs\n\n## 4.0.0\n\n${"- note\n".repeat(20_000)}`,
    );
    git(root, "commit", "--quiet", "--all", "--message", "release: 4.0.0");
    git(root, "push", "--quiet", "origin", "main");
    await expect(new AkanReleaseRunner().checkStableRelease(workspace, packages)).rejects.toThrow(
      "the changelog entry of 4.0.0 is 139999 characters, and a GitHub release takes 125000",
    );
  });

  test("a prerelease is checked for nothing, and reads neither git nor the registry", async () => {
    const { root, workspace } = await releaseCommit({ pushed: false });
    await writeText(path.join(root, "pkgs/akanjs/index.ts"), "export const wip = 1;\n");
    const fetched = registryWith({});

    const runner = new AkanReleaseRunner();
    expect(
      await runner.checkRelease(workspace, packages, { registryUrl: "http://127.0.0.1:4873", prerelease: "local" }),
    ).toBeNull();
    expect(await runner.checkRelease(workspace, packages, { prerelease: "rc", packTo: "/tmp/packs" })).toBeNull();
    expect(fetched).not.toHaveBeenCalled();
  });

  test("a release version goes to a local registry only from a clean and pushed tree", async () => {
    const { root, workspace } = await releaseCommit({ pushed: false });
    const fetched = registryWith({});
    const runner = new AkanReleaseRunner();
    const local = { registryUrl: "http://127.0.0.1:4873" };

    await expect(runner.checkRelease(workspace, packages, local)).rejects.toThrow(
      "akanjs 4.0.0 is a release version, and HEAD is on no remote branch. Commit and push it first, or pass --prerelease <id> to publish a test build of this tree.",
    );
    const remote = track({ root: await mkdtemp(path.join(os.tmpdir(), "akan-release-remote-")) }).root;
    git(remote, "init", "--quiet", "--bare");
    git(root, "remote", "add", "origin", remote);
    git(root, "push", "--quiet", "origin", "main");
    expect(await runner.checkRelease(workspace, packages, local)).toBeNull();

    await writeText(path.join(root, "pkgs/akanjs/index.ts"), "export const wip = 1;\n");
    await expect(runner.checkRelease(workspace, packages, local)).rejects.toThrow(
      "akanjs 4.0.0 is a release version, and the tree has uncommitted changes (pkgs/akanjs/index.ts).",
    );
    expect(fetched).not.toHaveBeenCalled();
  });

  test("packs the version the packages carry under latest, with the release notes, whatever patch npm reached", async () => {
    const { root, workspace } = await releaseCommit({ version: "4.0.2" });
    await writeText(
      path.join(root, "pkgs/akanjs/CHANGELOG.md"),
      changelog.replace("## 4.0.0", "## 4.0.2\n\n### Patch Changes\n\n- def5678: A fix.\n\n## 4.0.0"),
    );
    git(root, "commit", "--quiet", "--all", "--message", "release: 4.0.2");
    git(root, "push", "--quiet", "origin", "main");
    for (const name of packages)
      await writeJson(path.join(root, "dist/pkgs", name, "package.json"), {
        name,
        version: "4.0.2",
        ...(name === "akanjs" ? {} : { dependencies: { akanjs: "4.0.2" } }),
      });
    registryWith({ akanjs: ["3.5.0", "4.0.0"], "@akanjs/cli": ["3.5.0", "4.0.0"] });
    const packDir = path.join(root, "dist/packs");
    const spawn = workspace.spawn.bind(workspace);
    const packed: string[] = [];
    workspace.spawn = (async (command: string, args: string[], options?: { cwd?: string }) => {
      if (command !== "npm") return await spawn(command, args, options);
      packed.push(
        path
          .relative(path.join(root, "dist/pkgs"), options?.cwd ?? "")
          .split(path.sep)
          .join("/"),
      );
      return JSON.stringify([{ filename: `${packed.at(-1)?.replace("@", "").replace("/", "-")}-4.0.2.tgz` }]);
    }) as never;

    await new AkanReleaseRunner().deployAkan(workspace, ["@akanjs/cli", "akanjs"], { packTo: packDir });

    expect(packed).toEqual(["akanjs", "@akanjs/cli"]);
    expect(await Bun.file(path.join(packDir, "publish.json")).json()).toEqual({
      version: "4.0.2",
      tag: "latest",
      tarballs: ["akanjs-4.0.2.tgz", "akanjs-cli-4.0.2.tgz"],
    });
    expect(await readFile(path.join(packDir, StableRelease.notesFile), "utf8")).toBe(
      "### Patch Changes\n\n- def5678: A fix.\n",
    );
  });

  test("packs a fix for an earlier major under that major's tag", async () => {
    const { root, workspace } = await releaseCommit({
      version: "3.5.3",
      branch: "release/3.x",
      entries: lineChangelog,
    });
    await writeJson(path.join(root, "dist/pkgs/akanjs/package.json"), { name: "akanjs", version: "3.5.3" });
    registryWith({ akanjs: ["3.5.2", "4.0.0"] });
    const spawn = workspace.spawn.bind(workspace);
    workspace.spawn = (async (command: string, args: string[], options?: { cwd?: string }) =>
      command === "npm"
        ? JSON.stringify([{ filename: "akanjs-3.5.3.tgz" }])
        : await spawn(command, args, options)) as never;

    await new AkanReleaseRunner().deployAkan(workspace, ["akanjs"], { packTo: path.join(root, "dist/packs") });

    expect(await Bun.file(path.join(root, "dist/packs/publish.json")).json()).toEqual({
      version: "3.5.3",
      tag: "latest-3",
      tarballs: ["akanjs-3.5.3.tgz"],
    });
  });

  test("packs no release when npm already has the version, before a manifest is rewritten", async () => {
    const { root, workspace } = await releaseCommit();
    registryWith({ akanjs: ["3.5.0", "4.0.0"], "@akanjs/cli": ["3.5.0"] });

    await expect(
      new AkanReleaseRunner().deployAkan(workspace, packages, { packTo: path.join(root, "dist/packs") }),
    ).rejects.toThrow("akanjs 4.0.0 cannot be released from this commit:\n  - npm already has akanjs@4.0.0");
    expect(git(root, "status", "--porcelain")).toBe("");
    expect(await Bun.file(path.join(root, "dist/packs/publish.json")).exists()).toBe(false);
  });
});
