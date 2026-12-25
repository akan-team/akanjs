import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { TestFolders } from "@akanjs/devkit/test/testHelpers";
import { WorkspaceInstall } from "./workspaceInstall";

const lockOf = (version: string, peers: string) =>
  `{\n  "packages": {\n    "react-server-dom-webpack": ["react-server-dom-webpack@${version}", "", { "peerDependencies": { ${peers} } }, "sha512-x"],\n  }\n}\n`;
const whole = '"react": "^19.3.1", "webpack": "^5.59.0"';
const lean = '"react": "^19.3.1"';

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await TestFolders.remove(root);
});

//? Stands in for Bun: a renderer the lockfile does not hold in this version is written with the peers npm names.
const workspaceWith = async (lock: string | null, version = "19.3.1") => {
  const workspaceRoot = await mkdtemp(path.join(os.tmpdir(), "akan-workspace-install-"));
  roots.push(workspaceRoot);
  const file = path.join(workspaceRoot, "bun.lock");
  if (lock !== null) await Bun.write(file, lock);
  const installs: { args: string[]; lock: string }[] = [];
  const spawn = async (_command: string, args: string[] = []) => {
    const held = (await Bun.file(file).exists()) ? await Bun.file(file).text() : "";
    if (!held.includes(`react-server-dom-webpack@${version}`)) await Bun.write(file, lockOf(version, whole));
    installs.push({ args, lock: await Bun.file(file).text() });
    return "";
  };
  return { workspace: { workspaceRoot, spawn }, installs };
};

describe("WorkspaceInstall", () => {
  test("leaves webpack, which only the renderer's bundler plugin needs, out of a new workspace", async () => {
    const { workspace, installs } = await workspaceWith(null);
    await new WorkspaceInstall(workspace).create();
    expect(installs.map(({ args }) => args.join(" "))).toEqual(["install --lockfile-only", "install"]);
    expect(installs.at(-1)?.lock).toBe(lockOf("19.3.1", lean));
  });

  test("keeps it out when an update brings another renderer", async () => {
    const { workspace, installs } = await workspaceWith(lockOf("19.3.1", lean), "19.4.0");
    await new WorkspaceInstall(workspace, ["--registry", "http://127.0.0.1:4873"]).update();
    expect(installs.map(({ args }) => args.join(" "))).toEqual([
      "install --lockfile-only --registry http://127.0.0.1:4873",
      "install --registry http://127.0.0.1:4873",
    ]);
    expect(installs.at(-1)?.lock).toBe(lockOf("19.4.0", lean));
  });

  test("changes nothing in the update of a workspace that has webpack, or no lockfile", async () => {
    for (const lock of [lockOf("19.3.1", whole), null]) {
      const { workspace, installs } = await workspaceWith(lock);
      await new WorkspaceInstall(workspace).update();
      expect(installs).toEqual([{ args: ["install"], lock: lockOf("19.3.1", whole) }]);
    }
  });
});
