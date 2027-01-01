import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { WorkspaceExecutor } from "@akanjs/devkit/executors";
import { TestFolders, writeJson } from "@akanjs/devkit/test/testHelpers";
import { AgentRunner } from "./agent.runner";

describe("akan agent install --check", () => {
  const roots: string[] = [];
  const cloned = async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "akan-agent-check-"));
    roots.push(dir);
    await writeJson(path.join(dir, "package.json"), { name: "shop", workspaces: ["apps/*"] });
    return { dir, as: (repoName: string) => WorkspaceExecutor.fromRoot({ workspaceRoot: dir, repoName }) };
  };

  afterEach(async () => {
    await Promise.all(roots.splice(0).map((root) => TestFolders.remove(root)));
  });

  test("takes the guide of a clone whose repository has another name", async () => {
    const { dir, as } = await cloned();
    const runner = new AgentRunner();
    await runner.install(as("shop"), ["agents-md"]);
    expect(await readFile(`${dir}/AGENTS.md`, "utf8")).toContain("- Repo: shop\n");
    expect(await runner.check(as("shop"), ["agents-md"])).toEqual([]);
    expect(await runner.check(as("shop-web"), ["agents-md"])).toEqual([]);
  });

  test("names a guide whose rules are not those of this version", async () => {
    const { dir, as } = await cloned();
    const runner = new AgentRunner();
    await runner.install(as("shop"), ["agents-md"]);
    const guide = await readFile(`${dir}/AGENTS.md`, "utf8");
    await writeFile(`${dir}/AGENTS.md`, guide.replace("- Apps: none\n", ""));
    expect(await runner.check(as("shop-web"), ["agents-md"])).toEqual([{ path: "AGENTS.md", change: "outdated" }]);
  });
});
