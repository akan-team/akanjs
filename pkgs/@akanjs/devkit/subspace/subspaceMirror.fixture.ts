import { afterAll } from "bun:test";
import { cp, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Executor, WorkspaceExecutor } from "../executors";
import { isolateEnv, tempDirs, writeText as write } from "../test/testHelpers";
import { Subspace } from "./subspace";
import { SubspaceConfig } from "./subspaceConfig";

export const git = async (cwd: string, args: string[]) =>
  await new Executor("fixture", cwd).spawn("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args]);

const wsGitignore = [
  "node_modules",
  "**/.akan",
  "**/bun.lock",
  "apps/*/lib/cnst.ts",
  "**/env.server.local.ts",
  "**/akan.app.json",
  "",
  "# akan:secrets (managed by akan.config.ts — do not edit)",
  "apps/served/secrets/**/*",
  "apps/private/secrets/**",
  "# akan:secrets:end",
].join("\n");

const wsAgents = [
  "# Workspace",
  "",
  "## Workspace",
  "",
  "- Repo: workspace",
  "- Apps: private, served",
  "- Libraries: kit",
  "",
].join("\n");

const makeSys = async (root: string, member: "apps" | "libs", name: string, extra: Record<string, string> = {}) => {
  await write(path.join(root, member, name, "akan.config.ts"), "export default {};\n");
  await write(path.join(root, member, name, "tsconfig.json"), "{}\n");
  await write(path.join(root, member, name, "package.json"), `{ "name": "@${name}", "version": "0.0.1" }\n`);
  await mkdir(path.join(root, member, name, "lib"), { recursive: true });
  for (const [relative, content] of Object.entries(extra))
    await write(path.join(root, member, name, relative), content);
};

/** Registers the hooks of the test file that calls it: git's identity, and the removal of what each case made. */
export const subspaceMirrors = () => {
  //? Subspace commits in its clone with the host's identity, and a CI host has none configured.
  isolateEnv({
    AKAN_PUBLIC_REPO_NAME: "workspace",
    AKAN_PUBLIC_SERVE_DOMAIN: "example.com",
    AKAN_PUBLIC_ENV: "local",
    GIT_AUTHOR_NAME: "t",
    GIT_AUTHOR_EMAIL: "t@t",
    GIT_COMMITTER_NAME: "t",
    GIT_COMMITTER_EMAIL: "t@t",
  });
  const makeTempRoot = tempDirs("akan-subspace-");

  let seedDir = "";
  let seededBare: Promise<string> | null = null;
  /** The subspace before its first push, made once: each case starts from a copy. */
  const seedBare = async () => {
    seedDir = await mkdtemp(path.join(tmpdir(), "akan-subspace-seed-"));
    const [bareRoot, seedRoot] = [path.join(seedDir, "subspace.git"), path.join(seedDir, "seed")];
    await git(seedDir, ["init", "--bare", "--quiet", "--initial-branch=develop", bareRoot]);
    await git(seedDir, ["clone", "--quiet", bareRoot, seedRoot]);
    await write(path.join(seedRoot, "README.md"), "subspace\n");
    await git(seedRoot, ["checkout", "--quiet", "-B", "develop"]);
    await git(seedRoot, ["add", "-A"]);
    await git(seedRoot, ["commit", "--quiet", "-m", "seed"]);
    await git(seedRoot, ["push", "--quiet", "origin", "develop"]);
    return bareRoot;
  };
  afterAll(async () => {
    if (seedDir) await rm(seedDir, { recursive: true, force: true });
  });

  const makeMirror = async (servedApp: string, privateApp: string, libName: string) => {
    const workRoot = await makeTempRoot();
    const wsRoot = path.join(workRoot, "workspace");
    const bareRoot = path.join(workRoot, "subspace.git");
    await mkdir(wsRoot, { recursive: true });

    await write(
      path.join(wsRoot, "package.json"),
      `${JSON.stringify(
        {
          name: "workspace",
          version: "0.0.1",
          description: "workspace",
          dependencies: { lodash: "4.0.0", "another-app-dep": "1.0.0", ioredis: "5.0.0" },
          devDependencies: { typescript: "6.0.0" },
        },
        null,
        2,
      )}\n`,
    );
    await write(path.join(wsRoot, ".gitignore"), `${wsGitignore}\n`);
    await write(path.join(wsRoot, "AGENTS.md"), wsAgents);
    await write(path.join(wsRoot, "bunfig.toml"), "[fmt]\n");
    await write(
      path.join(wsRoot, "node_modules/akanjs/package.json"),
      '{ "name": "akanjs", "version": "3.0.0", "peerDependencies": { "ioredis": "5.0.0" } }\n',
    );
    await write(path.join(wsRoot, "benchmarks/bench.ts"), "export {};\n");
    await write(
      path.join(wsRoot, "akan.config.ts"),
      `export default { subspace: { pushableBranches: ["develop"], exclude: ["benchmarks"], subspaces: [{ name: "acme", repo: ${JSON.stringify(bareRoot)}, apps: ["${servedApp}"] }] } };\n`,
    );
    await write(path.join(wsRoot, "Jenkinsfile"), "pipeline { agent any }\n");

    await makeSys(wsRoot, "apps", servedApp, {
      "lib/task/task.constant.ts": [
        `import { helper } from "@libs/${libName}/common";`,
        'import lodash from "lodash";',
        "",
        "export { helper, lodash };",
        "",
      ].join("\n"),
      "lib/cnst.ts": "export {};\n",
      "env/env.server.local.ts": "export const env = { from: 'workspace' };\n",
      "env/env.server.ts": "export const env = {};\n",
    });
    await makeSys(wsRoot, "apps", privateApp, { "lib/task/task.constant.ts": "export const task = 1;\n" });
    await makeSys(wsRoot, "libs", libName, { "common/helper.ts": "export const helper = 1;\n" });

    await git(wsRoot, ["init", "--quiet", "--initial-branch=develop"]);
    await git(wsRoot, ["add", "-A"]);
    await git(wsRoot, ["commit", "--quiet", "-m", "workspace"]);

    seededBare ??= seedBare();
    await cp(await seededBare, bareRoot, { recursive: true });

    const workspace = WorkspaceExecutor.fromRoot({ workspaceRoot: wsRoot, repoName: `workspace-${servedApp}` });
    const config = await SubspaceConfig.from(workspace);
    if (!config) throw new Error("fixture config missing");
    const declaration = config.subspaces[0];
    if (!declaration) throw new Error("fixture subspace missing");
    const subspace = new Subspace(workspace, config, declaration);
    const clonePath = path.join(wsRoot, ".akan/subspace/acme");
    return { workRoot, wsRoot, bareRoot, workspace, subspace, clonePath };
  };

  /** A working copy of the subspace, as a customer developer would have. */
  const cloneSubspace = async (workRoot: string, bareRoot: string, name: string) => {
    const root = path.join(workRoot, name);
    await git(workRoot, ["clone", "--quiet", bareRoot, root]);
    await git(root, ["checkout", "--quiet", "develop"]);
    return root;
  };

  return { makeMirror, cloneSubspace };
};
