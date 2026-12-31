import { describe, expect, test } from "bun:test";
import { mkdir, symlink } from "node:fs/promises";
import path from "node:path";
import { tempDirs, writeJson } from "../test/testHelpers";
import { WorkspaceVersionCheck } from "./workspaceVersionCheck";
import { WorkspaceVersions } from "./workspaceVersions";

const makeRoot = tempDirs("akan-version-check-");
const argv = (...args: string[]) => ["bun", "akan", ...args];

const makeWorkspace = async ({ akanjs, cli }: { akanjs?: string; cli?: string }) => {
  const root = await makeRoot();
  if (akanjs) await writeJson(path.join(root, "node_modules/akanjs/package.json"), { name: "akanjs", version: akanjs });
  if (cli)
    await writeJson(path.join(root, "node_modules/@akanjs/cli/package.json"), { name: "@akanjs/cli", version: cli });
  return root;
};

test("a workspace lacks a package it lists where neither it nor a folder around it holds one", async () => {
  const root = await makeRoot();
  const nested = path.join(root, "nested");
  expect(WorkspaceVersions.lacks(nested, "akanjs")).toBe(false);
  await writeJson(path.join(nested, "package.json"), { name: "repo", dependencies: { other: "1.0.0" } });
  expect(WorkspaceVersions.lacks(nested, "akanjs")).toBe(false);
  for (const listed of ["dependencies", "devDependencies"]) {
    await writeJson(path.join(nested, "package.json"), { name: "repo", [listed]: { akanjs: "4.0.0" } });
    expect(WorkspaceVersions.lacks(nested, "akanjs")).toBe(true);
  }
  await mkdir(path.join(nested, "node_modules/akanjs"), { recursive: true });
  expect(WorkspaceVersions.lacks(nested, "akanjs")).toBe(true);
  await writeJson(path.join(root, "node_modules/akanjs/package.json"), { name: "akanjs", version: "4.0.0" });
  expect(WorkspaceVersions.lacks(nested, "akanjs")).toBe(false);
});

describe("WorkspaceVersionCheck", () => {
  test("stays quiet when the CLI and the workspace's akanjs match, or when akanjs is not installed", async () => {
    expect(
      WorkspaceVersionCheck.warning("3.1.1-rc.5", argv("sync", "demo"), await makeWorkspace({ akanjs: "3.1.1-rc.5" })),
    ).toBeNull();
    expect(WorkspaceVersionCheck.warning("3.1.1-rc.5", argv("sync", "demo"), await makeWorkspace({}))).toBeNull();
  });

  test("names the install a pulled upgrade waits for, before the CLI that would match the old one", async () => {
    const root = await makeWorkspace({ akanjs: "4.0.1", cli: "4.0.1" });
    const warningOf = async (packages: object, ...args: string[]) => {
      await writeJson(path.join(root, "package.json"), { name: "repo", ...packages });
      return WorkspaceVersionCheck.warning("4.0.1", argv(...args), root);
    };

    expect(await warningOf({ dependencies: { akanjs: "4.0.8" } }, "verify", "shop")).toBe(
      "package.json asks for akanjs 4.0.8, and 4.0.1 is installed: run `bun install`, then the same command again.",
    );
    expect(await warningOf({ dependencies: { akanjs: "^4.0.2" } }, "start", "shop")).toContain("run `bun install`");
    for (const akanjs of ["4.0.1", "^4.0.0", "latest", "workspace:*"])
      expect(await warningOf({ dependencies: { akanjs } }, "verify", "shop")).toBeNull();
    expect(
      await warningOf({ dependencies: { akanjs: "4.0.8" }, overrides: { akanjs: "4.0.1" } }, "verify", "shop"),
    ).toBeNull();
    for (const args of [["update"], ["verify", "--help"]])
      expect(await warningOf({ dependencies: { akanjs: "4.0.8" } }, ...args)).toBeNull();
  });

  test("compares a version or a range alone, and takes a newer prerelease for what the range asks", async () => {
    const awaited = async (akanjs: string, installed: string) => {
      const root = await makeWorkspace({ akanjs: installed });
      await writeJson(path.join(root, "package.json"), { name: "repo", dependencies: { akanjs } });
      return WorkspaceVersions.awaitedAkan(root);
    };
    const words = ["latest", "rc", "catalog:", "workspace:*", "*", "file:../akanjs", "npm:akanjs@4.0.8", ""];
    const links = ["link:akanjs", "github:akan-team/akanjs", "https://example.com/akanjs-4.0.8.tgz", "catalog:4x"];
    for (const listed of [...words, ...links])
      for (const installed of ["4.0.8", "4.0.9-rc.1"])
        expect([listed, installed, await awaited(listed, installed)]).toEqual([listed, installed, null]);

    for (const listed of ["^4.0.8", "~4.0.8", ">=4.0.8", ">=4 <5", "4", "4.0.x", "^4.0.9-rc.0", "=4.0.9-rc.1"])
      expect([listed, await awaited(listed, "4.0.9-rc.1")]).toEqual([listed, null]);
    for (const listed of ["4.0.8", "4.0.9", "4.0.9-rc.2", "^4.0.9", "^4.0.9-rc.2", "^4.1.0", "~3.5.0", "<4"])
      expect([listed, await awaited(listed, "4.0.9-rc.1")]).toEqual([listed, listed]);
  });

  test("names both versions and the matching CLI with the same arguments, quoted for the shell it runs in", async () => {
    const root = await makeWorkspace({ akanjs: "3.1.0-rc.6" });
    const platform = Object.getOwnPropertyDescriptor(process, "platform");
    const warningOn = (os: NodeJS.Platform) => {
      Object.defineProperty(process, "platform", { value: os });
      return WorkspaceVersionCheck.warning("3.1.0", argv("sync", "demo", "--title", "it's"), root);
    };
    try {
      const posix = warningOn("linux");
      expect(posix).toContain("@akanjs/cli 3.1.0, but this workspace has akanjs 3.1.0-rc.6");
      expect(posix).toContain(`Run the matching CLI: bunx -p @akanjs/cli@3.1.0-rc.6 akan sync demo --title 'it'\\''s'`);
      expect(posix).toEndWith("together: akan update");
      expect(warningOn("win32")).toContain(
        `Run the matching CLI: bunx -p @akanjs/cli@3.1.0-rc.6 akan sync demo --title "it's"`,
      );
    } finally {
      if (platform) Object.defineProperty(process, "platform", platform);
    }
  });

  test("offers akan update with the CLI's prerelease tag only when the CLI is the newer one", async () => {
    const older = await makeWorkspace({ akanjs: "3.1.1-rc.4" });
    expect(WorkspaceVersionCheck.warning("3.1.1-rc.5", argv("build", "demo"), older)).toEndWith("akan update --tag rc");

    const newer = await makeWorkspace({ akanjs: "3.1.1-rc.5" });
    const warning = WorkspaceVersionCheck.warning("3.1.0", argv("build", "demo"), newer);
    expect(warning).not.toContain("akan update");
    expect(warning).toEndWith("Pin it so `bunx akan` runs it: bun add -d @akanjs/cli@3.1.1-rc.5");
  });

  test("points at the workspace's own pinned CLI when it matches akanjs", async () => {
    const root = await makeWorkspace({ akanjs: "3.1.1-rc.5", cli: "3.1.1-rc.5" });

    const warning = WorkspaceVersionCheck.warning("3.1.0", argv("start", "demo"), root);

    expect(warning).toContain("Run the matching CLI: bunx akan start demo");
    expect(warning).not.toContain("bun add -d");
  });

  test("leaves update, create-workspace, help and version alone", async () => {
    const root = await makeWorkspace({ akanjs: "3.1.0-rc.6" });
    for (const args of [["update"], ["create-workspace", "next"], ["--version"], ["-V"], ["sync", "--help"]])
      expect(WorkspaceVersionCheck.warning("3.1.0", argv(...args), root)).toBeNull();
  });

  test("skips a workspace that links akanjs from its own source", async () => {
    const root = await makeWorkspace({});
    await writeJson(path.join(root, "pkgs/akanjs/package.json"), { name: "akanjs", version: "3.1.1-rc.4" });
    await mkdir(path.join(root, "node_modules"), { recursive: true });
    await symlink(path.join(root, "pkgs/akanjs"), path.join(root, "node_modules/akanjs"), "dir");

    expect(WorkspaceVersions.installedAkan(root)).toBeNull();
    expect(WorkspaceVersionCheck.warning("3.1.0", argv("sync", "demo"), root)).toBeNull();
  });

  describe("refusal", () => {
    test("refuses another major.minor, naming both versions, akan update and the variable that overrides it", async () => {
      const root = await makeWorkspace({ akanjs: "3.1.4" });

      const refusal = WorkspaceVersionCheck.refusal("3.2.0", argv("sync", "demo"), root, {});

      expect(refusal).toContain("@akanjs/cli 3.2.0, but this workspace has akanjs 3.1.4, another major.minor");
      expect(refusal).toContain("`akan sync` is refused");
      expect(refusal).toContain("Move the workspace and this CLI to one release together: akan update\n");
      expect(refusal).toContain("Or run the matching CLI once: bunx -p @akanjs/cli@3.1.4 akan sync demo");
      expect(refusal).toEndWith("Or set AKAN_ALLOW_VERSION_MISMATCH=1 to run it anyway.");
      expect(WorkspaceVersionCheck.refusal("4.0.0-rc.1", argv("sync"), root, {})).toContain("akan update --tag rc");
    });

    test("tells a CLI older than the workspace to install the matching one, not to run akan update", async () => {
      const refusal = WorkspaceVersionCheck.refusal(
        "3.1.4",
        argv("sync", "demo"),
        await makeWorkspace({ akanjs: "3.2.0" }),
        {},
      );

      expect(refusal).toContain("Install the CLI this workspace was moved to: bun add -g @akanjs/cli@3.2.0");
      expect(refusal).not.toContain("akan update");
    });

    test("passes the same major.minor, prereleases of it included, leaving the warning", async () => {
      for (const [cli, akanjs] of [
        ["3.2.0-rc.5", "3.2.0-rc.3"],
        ["3.2.1", "3.2.0"],
        ["3.2.0", "3.2.0-rc.9"],
      ] as const) {
        const root = await makeWorkspace({ akanjs });
        expect(WorkspaceVersionCheck.refusal(cli, argv("sync"), root, {})).toBeNull();
        expect(WorkspaceVersionCheck.warning(cli, argv("sync"), root)).toContain(`akanjs ${akanjs}`);
      }
    });

    test("never refuses update, create-workspace, help or version, nor with the override set", async () => {
      const root = await makeWorkspace({ akanjs: "3.1.4" });
      for (const args of [["update"], ["create-workspace", "next"], ["--version"], ["sync", "--help"]])
        expect(WorkspaceVersionCheck.refusal("3.2.0", argv(...args), root, {})).toBeNull();
      for (const value of ["1", "true"])
        expect(
          WorkspaceVersionCheck.refusal("3.2.0", argv("sync"), root, { AKAN_ALLOW_VERSION_MISMATCH: value }),
        ).toBeNull();
      expect(
        WorkspaceVersionCheck.refusal("3.2.0", argv("sync"), root, { AKAN_ALLOW_VERSION_MISMATCH: "0" }),
      ).not.toBeNull();
    });

    test("never refuses a workspace that links akanjs from its own source", async () => {
      const root = await makeWorkspace({});
      await writeJson(path.join(root, "pkgs/akanjs/package.json"), { name: "akanjs", version: "2.0.0" });
      await mkdir(path.join(root, "node_modules"), { recursive: true });
      await symlink(path.join(root, "pkgs/akanjs"), path.join(root, "node_modules/akanjs"), "dir");

      expect(WorkspaceVersionCheck.refusal("3.2.0", argv("sync", "demo"), root, {})).toBeNull();
    });

    test("counts a command as writing unless it is marked read-only, for the values it was given", () => {
      expect(WorkspaceVersionCheck.readsOnly({}, {})).toBe(false);
      expect(WorkspaceVersionCheck.readsOnly({ readOnly: true }, {})).toBe(true);
      const lint = { readOnly: ({ fix }: { [name: string]: unknown }) => fix === false } as const;
      expect(WorkspaceVersionCheck.readsOnly(lint, { fix: true })).toBe(false);
      expect(WorkspaceVersionCheck.readsOnly(lint, { fix: false })).toBe(true);
    });
  });
});
