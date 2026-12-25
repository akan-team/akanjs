import { mkdir } from "node:fs/promises";
import path from "node:path";
import { Executor, WorkspaceExecutor } from "../executors";
import { isolateEnv, tempDirs } from "../test/testHelpers";
import { Subspace } from "./subspace";
import { SubspaceConfig } from "./subspaceConfig";

export interface Files {
  [file: string]: string | Uint8Array | null;
}

export const git = async (cwd: string, args: string[]) => await new Executor("fixture", cwd).spawn("git", args);

export const change = async (root: string, files: Files) => {
  for (const [file, content] of Object.entries(files)) {
    const target = path.join(root, file);
    await mkdir(path.dirname(target), { recursive: true });
    if (content === null) await Bun.file(target).delete();
    else await Bun.write(target, content);
  }
};

export const commit = async (root: string, subject: string, files: Files = {}) => {
  await change(root, files);
  await git(root, ["add", "-A"]);
  await git(root, ["commit", "--quiet", "-m", subject]);
};

const systemOf = (dir: string, extra: { [file: string]: string }) =>
  Object.fromEntries(
    Object.entries({
      "akan.config.ts": "export default {};\n",
      "tsconfig.json": "{}\n",
      "package.json": `{ "name": "@${path.basename(dir)}", "version": "0.0.1" }\n`,
      ...extra,
    }).map(([file, content]) => [`${dir}/${file}`, content]),
  );

const workspaceFiles = (name: string) => ({
  "package.json": '{ "name": "workspace", "version": "0.0.1", "dependencies": { "ioredis": "5.0.0" } }\n',
  ".gitignore": "node_modules\n**/.akan\n**/env.server.local.ts\n**/akan.app.json\n",
  "AGENTS.md": "# Workspace\n\n- Repo: workspace\n- Apps: served\n- Libraries: kit\n",
  "bunfig.toml": "[fmt]\n",
  "benchmarks/bench.ts": "export {};\n",
  "node_modules/akanjs/package.json":
    '{ "name": "akanjs", "version": "3.0.0", "peerDependencies": { "ioredis": "5.0.0" } }\n',
  ...systemOf(`apps/${name}-served`, {
    "lib/task/task.constant.ts": `export { helper } from "@libs/${name}-kit/common";\n`,
    "env/env.server.ts": "export const env = {};\n",
  }),
  ...systemOf(`apps/${name}-private`, { "lib/task/task.constant.ts": "export const task = 1;\n" }),
  ...systemOf(`libs/${name}-kit`, { "common/helper.ts": "export const helper = 1;\n" }),
});

/** Registers the hooks of the test file that calls it: git's identity, and the removal of what each case made. */
export const subspaceMirrors = () => {
  //? Subspace commits in its clone with the host's identity, and a CI host has none configured. Git for Windows turns
  //? line ends into CRLF on its way out by default, and these cases compare bytes.
  isolateEnv({
    AKAN_PUBLIC_REPO_NAME: "workspace",
    AKAN_PUBLIC_SERVE_DOMAIN: "example.com",
    AKAN_PUBLIC_ENV: "local",
    GIT_AUTHOR_NAME: "t",
    GIT_AUTHOR_EMAIL: "t@t",
    GIT_COMMITTER_NAME: "t",
    GIT_COMMITTER_EMAIL: "t@t",
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "core.autocrlf",
    GIT_CONFIG_VALUE_0: "false",
  });
  const makeTempRoot = tempDirs("akan-subspace-");

  const subspaceOf = (workspaceRoot: string, repo: string, name: string) => {
    const declaration = { name: "acme", repo, apps: [`${name}-served`] };
    const config = new SubspaceConfig({
      ...{ pushableBranches: ["develop"], exclude: ["benchmarks"], subspaces: [declaration] },
    });
    const repoName = `${path.basename(workspaceRoot)}-${name}`;
    return new Subspace(WorkspaceExecutor.fromRoot({ workspaceRoot, repoName }), config, declaration);
  };

  const cloneSubspace = async (workRoot: string, bareRoot: string) => {
    const root = path.join(workRoot, "customer");
    await git(workRoot, ["clone", "--quiet", bareRoot, root]);
    await git(root, ["checkout", "--quiet", "-B", "develop"]);
    return root;
  };

  const makeMirror = async (name: string) => {
    const workRoot = await makeTempRoot();
    const wsRoot = path.join(workRoot, "workspace");
    const bareRoot = path.join(workRoot, "subspace.git");
    await git(workRoot, ["init", "--quiet", "--initial-branch=develop", wsRoot]);
    await commit(wsRoot, "workspace", workspaceFiles(name));
    await git(workRoot, ["init", "--bare", "--quiet", "--initial-branch=develop", bareRoot]);
    const customer = await cloneSubspace(workRoot, bareRoot);
    await commit(customer, "seed", { "README.md": "subspace\n" });
    await git(customer, ["push", "--quiet", "origin", "develop"]);
    return { workRoot, wsRoot, bareRoot, customer, subspace: subspaceOf(wsRoot, bareRoot, name) };
  };

  const checkoutOf = async (workRoot: string, name: string, dir: string, options: string[]) => {
    const root = path.join(workRoot, dir);
    await git(workRoot, ["clone", "--quiet", ...options, path.join(workRoot, "workspace"), root]);
    const manifest = "node_modules/akanjs/package.json";
    await change(root, { [manifest]: workspaceFiles(name)[manifest] });
    return { root, subspace: subspaceOf(root, path.join(workRoot, "subspace.git"), name) };
  };

  const otherCheckout = async (workRoot: string, name: string, revision: string) => {
    const other = await checkoutOf(workRoot, name, "other", []);
    await git(other.root, ["checkout", "--quiet", "-B", "develop", revision]);
    return other;
  };

  /** A checkout as CI makes it. Git takes no notice of `--depth` for a folder unless it is told `--no-local`. */
  const shallowCheckout = async (workRoot: string, name: string, depth: number) =>
    await checkoutOf(workRoot, name, `shallow-${depth}`, ["--no-local", `--depth=${depth}`]);

  return { makeMirror, otherCheckout, shallowCheckout, subspaceOf };
};
