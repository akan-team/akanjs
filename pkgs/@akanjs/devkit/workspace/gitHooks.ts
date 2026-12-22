import { chmod, realpath, stat } from "node:fs/promises";
import path from "node:path";

export type GitHooksState = "none" | "wired" | "unwired" | "not-executable";

export class GitHooks {
  static readonly dir = ".husky";
  static readonly hook = ".husky/pre-commit";

  static async #git(cwd: string, args: string[]) {
    try {
      const proc = Bun.spawn(["git", ...args], { cwd, env: process.env, stdout: "pipe", stderr: "ignore" });
      const [stdout, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
      return code === 0 ? stdout.trim() : null;
    } catch {
      return null;
    }
  }

  static async #isRepositoryRoot(root: string) {
    const top = await GitHooks.#git(root, ["rev-parse", "--show-toplevel"]);
    if (!top) return false;
    return (await realpath(top).catch(() => null)) === (await realpath(root).catch(() => null));
  }

  static async #isExecutable(file: string) {
    if (process.platform === "win32") return true;
    return ((await stat(file)).mode & 0o111) !== 0;
  }

  static async #hasHook(root: string) {
    return await stat(path.join(root, GitHooks.hook))
      .then((info) => info.isFile())
      .catch(() => false);
  }

  static async makeExecutable(root: string) {
    if (process.platform === "win32" || !(await GitHooks.#hasHook(root))) return false;
    const file = path.join(root, GitHooks.hook);
    if (await GitHooks.#isExecutable(file)) return false;
    await chmod(file, 0o755);
    return true;
  }

  static async inspect(root: string): Promise<GitHooksState> {
    if (!(await GitHooks.#hasHook(root)) || !(await GitHooks.#isRepositoryRoot(root))) return "none";
    const configured = await GitHooks.#git(root, ["config", "--get", "core.hooksPath"]);
    if (!configured) return "unwired";
    if (path.normalize(configured) !== GitHooks.dir) return "wired";
    return (await GitHooks.#isExecutable(path.join(root, GitHooks.hook))) ? "wired" : "not-executable";
  }

  static async wire(root: string): Promise<{ config: boolean; mode: boolean }> {
    const state = await GitHooks.inspect(root);
    if (state === "none" || state === "wired") return { config: false, mode: false };
    const mode = await GitHooks.makeExecutable(root);
    if (state === "not-executable") return { config: false, mode };
    const config = (await GitHooks.#git(root, ["config", "core.hooksPath", GitHooks.dir])) !== null;
    return { config, mode };
  }
}
