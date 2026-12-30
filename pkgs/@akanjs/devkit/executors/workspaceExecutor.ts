import path from "node:path";
import { AkanWorkspaceConfig } from "../akanConfig";
import { FileSys } from "../util/fileSys";
import { DevEnv } from "../workspace/devEnv";
import { GitStatus } from "../workspace/gitStatus";
import { resolveRepoName } from "../workspace/repoIdentity";
import { WorkspaceInfo } from "../workspace/scanInfo";
import type { TsConfigJson } from "../workspace/types";
import { unsearchedDirs } from "../workspace/workspaceLayout";
import { CommandExecutionError } from "./commandExecutionError";
import { execEmoji, Executor } from "./executor";

interface ExecutorOptions {
  workspaceRoot: string;
  repoName: string;
}
export class WorkspaceExecutor extends Executor {
  workspaceRoot: string;
  repoName: string;
  override emoji = execEmoji.workspace;
  constructor({ workspaceRoot, repoName }: ExecutorOptions) {
    super("workspace", workspaceRoot);
    this.workspaceRoot = workspaceRoot;
    this.repoName = repoName;
  }

  static fromRoot({
    workspaceRoot = process.cwd(),
    repoName = resolveRepoName(workspaceRoot),
  }: {
    workspaceRoot?: string;
    repoName?: string;
  } = {}) {
    return new WorkspaceExecutor({ workspaceRoot, repoName });
  }
  getWorkspaceId<AllowEmpty extends boolean = false>({
    allowEmpty,
  }: {
    allowEmpty?: AllowEmpty;
  } = {}): AllowEmpty extends true ? string | undefined : string {
    const { workspaceId } = DevEnv.read();
    if (!workspaceId && !allowEmpty) throw new Error("Workspace ID is not found");
    return workspaceId as AllowEmpty extends true ? string | undefined : string;
  }
  async scan(): Promise<WorkspaceInfo> {
    return await WorkspaceInfo.fromExecutor(this);
  }
  #akanConfig: AkanWorkspaceConfig | null = null;
  async getConfig({ refresh }: { refresh?: boolean } = {}) {
    if (this.#akanConfig && !refresh) return this.#akanConfig;
    this.#akanConfig = await AkanWorkspaceConfig.from(this, { bustImportCache: refresh });
    return this.#akanConfig;
  }
  async getApps() {
    return await this.#getDirHasFile(`${this.workspaceRoot}/apps`, "akan.config.ts");
  }
  async getLibs() {
    return await this.#getDirHasFile(`${this.workspaceRoot}/libs`, "akan.config.ts");
  }
  async getSyss() {
    const [appNames, libNames] = await Promise.all([this.getApps(), this.getLibs()]);
    return [appNames, libNames] as [string[], string[]];
  }
  async getPkgs() {
    return await this.#getDirHasFile(`${this.workspaceRoot}/pkgs`, "package.json");
  }
  async getExecs() {
    const [appNames, libNames, pkgNames] = await Promise.all([this.getApps(), this.getLibs(), this.getPkgs()]);
    return [appNames, libNames, pkgNames] as [string[], string[], string[]];
  }
  async setPkgTsPaths(name: string) {
    const rootTsConfig = (await this.readJson("tsconfig.json")) as TsConfigJson;
    rootTsConfig.compilerOptions.paths ??= {};
    rootTsConfig.compilerOptions.paths[name] = [`./pkgs/${name}/index.ts`];
    rootTsConfig.compilerOptions.paths[`${name}/*`] = [`./pkgs/${name}/*`];
    if (rootTsConfig.references) {
      if (!rootTsConfig.references.some((ref) => ref.path === `./pkgs/${name}/tsconfig.json`))
        rootTsConfig.references.push({ path: `./pkgs/${name}/tsconfig.json` });
    }
    await this.writeJson("tsconfig.json", rootTsConfig);
    return this;
  }
  async unsetPkgTsPaths(name: string) {
    const rootTsConfig = (await this.readJson("tsconfig.json")) as TsConfigJson;
    const filteredKeys = Object.keys(rootTsConfig.compilerOptions.paths ?? {}).filter(
      (key) => key !== name && key !== `${name}/*`,
    );
    rootTsConfig.compilerOptions.paths = Object.fromEntries(
      filteredKeys.map((key) => [key, rootTsConfig.compilerOptions.paths?.[key] ?? []]),
    );
    if (rootTsConfig.references) {
      rootTsConfig.references = rootTsConfig.references.filter(
        (ref) => ref.path !== `./pkgs/${name}/tsconfig.json`,
      ) as TsConfigJson["references"];
    }
    await this.writeJson("tsconfig.json", rootTsConfig);
    return this;
  }
  async getDirInModule(basePath: string, name: string) {
    const AVOID_DIRS = ["__lib", "__scalar", `_`, `_${name}`];
    const getDirs = async (dirname: string, maxDepth = 3, results: string[] = [], prefix = "") => {
      const dirs = await this.readdir(dirname);
      await Promise.all(
        dirs.map(async (dir) => {
          if (dir.includes("_") || AVOID_DIRS.includes(dir)) return;
          const dirPath = path.join(dirname, dir);
          if (await FileSys.dirExists(this.getPath(dirPath))) {
            results.push(`${prefix}${dir}`);
            if (maxDepth > 0) await getDirs(dirPath, maxDepth - 1, results, `${prefix}${dir}/`);
          }
        }),
      );
      return results;
    };
    return await getDirs(basePath);
  }
  async commit(
    message: string,
    {
      init = false,
      add = true,
      paths,
      identity,
    }: { init?: boolean; add?: boolean; paths?: string[]; identity?: { name: string; email: string } } = {},
  ) {
    const pathspec = paths ? ["--", ...paths] : [];
    if (init) await this.spawn("git", ["init", "--quiet"]);
    if (add) await this.spawn("git", ["add", ...(paths ? pathspec : ["."])]);
    const author = identity ? ["-c", `user.name=${identity.name}`, "-c", `user.email=${identity.email}`] : [];
    // Argument vector, not a shell string: a message carrying a double quote breaks the interpolated form.
    await this.spawn("git", [...author, "commit", "--quiet", "-m", message, ...pathspec]);
  }
  //? `git var` fails exactly where `git commit` would stop on "Please tell me who you are": a container, a CI image.
  async knowsGitAuthor() {
    const known = await Promise.all(
      ["GIT_AUTHOR_IDENT", "GIT_COMMITTER_IDENT"].map((ident) =>
        this.spawn("git", ["var", ident]).then(
          () => true,
          () => false,
        ),
      ),
    );
    return known.every(Boolean);
  }
  /** `git commit` exits non-zero on an empty index, so a re-runnable caller has to ask first. */
  async hasChanges() {
    return !!(await this.spawn("git", ["status", "--porcelain"])).trim();
  }
  /** False outside a work tree (or inside a bare repo / `.git`); locale-independent unlike matching stderr text. */
  async isInsideGitWorkTree() {
    try {
      const proc = Bun.spawn(["git", "rev-parse", "--is-inside-work-tree"], {
        cwd: this.workspaceRoot,
        env: process.env,
        stdout: "pipe",
        stderr: "ignore",
      });
      const [stdout, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
      return code === 0 && stdout.trim() === "true";
    } catch {
      return false;
    }
  }
  /** Sorted workspace-relative paths; `untracked` adds uncommitted files, still honoring `.gitignore`. */
  async listGitFiles(paths: string[], { untracked = false }: { untracked?: boolean } = {}) {
    if (!paths.length) return [];
    const mode = untracked ? ["--cached", "--others", "--exclude-standard"] : ["--cached"];
    const stdout = await this.spawn("git", ["ls-files", "-z", ...mode, "--", ...paths]);
    return stdout
      .split("\0")
      .filter((file) => !!file)
      .sort();
  }
  async #outsideGitWorkTree(error: unknown) {
    //? 128 is git's own word for it. Without git there is no code, and a Mac without its command line tools has a stand-in
    //? that ends with 1.
    if (!(error instanceof CommandExecutionError) || error.signal) return false;
    return !(await this.isInsideGitWorkTree());
  }
  /** Workspace-relative files under `paths` that differ from the last commit, or `null` outside a git work tree. */
  async tryChangedFiles(paths: string[]) {
    try {
      const prefix = await this.spawn("git", ["rev-parse", "--show-prefix"]);
      const status = ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--", ...paths];
      const changes = GitStatus.parse(await this.spawn("git", status), prefix.trim());
      return changes.map(({ file }) => file).sort();
    } catch (error) {
      if (await this.#outsideGitWorkTree(error)) return null;
      throw error;
    }
  }
  /** Like `listGitFiles` with `untracked: true`, returning `null` when the workspace is outside a git work tree. */
  async tryListGitFiles(paths: string[]) {
    try {
      return await this.listGitFiles(paths, { untracked: true });
    } catch (error) {
      if (await this.#outsideGitWorkTree(error)) return null;
      throw error;
    }
  }
  async #getDirHasFile(basePath: string, targetFilename: string) {
    if (!(await FileSys.dirExists(basePath))) return [];
    const getDirs = async (dirname: string, maxDepth = 3, results: string[] = [], prefix = "") => {
      const dirs = await this.readdir(dirname);
      await Promise.all(
        dirs.map(async (dir) => {
          if (unsearchedDirs.includes(dir)) return;
          const dirPath = path.join(dirname, dir);
          //* Not `stat`: a dangling symlink would throw, and this walk backs `getApps`, i.e. every command.
          if (await FileSys.dirExists(dirPath)) {
            const hasTargetFile = await FileSys.fileExists(path.join(dirPath, targetFilename));
            if (hasTargetFile) results.push(`${prefix}${dir}`);
            if (maxDepth > 0) await getDirs(dirPath, maxDepth - 1, results, `${prefix}${dir}/`);
          }
        }),
      );
      return results;
    };
    return (await getDirs(basePath)).sort((a, b) => a.localeCompare(b));
  }
}
