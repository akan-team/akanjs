import { existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";

export interface ManagedWorktree {
  id: string;
  dir: string;
  baseHead: string;
}

export class WorktreeManager {
  readonly #workspaceRoot: string;
  readonly #baseDir: string;
  readonly #active = new Map<string, ManagedWorktree>();

  constructor(workspaceRoot: string, baseDir?: string) {
    this.#workspaceRoot = path.resolve(workspaceRoot);
    this.#baseDir = baseDir ?? path.join(this.#workspaceRoot, ".akan", "code", "worktrees");
  }

  get list(): ManagedWorktree[] {
    return [...this.#active.values()];
  }

  #git(args: string[], cwd = this.#workspaceRoot) {
    const proc = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
    return {
      ok: proc.exitCode === 0,
      stdout: proc.stdout.toString("utf8").trim(),
      stderr: proc.stderr.toString("utf8").trim(),
    };
  }

  create(taskId: string): ManagedWorktree {
    const safe = taskId.replace(/[^A-Za-z0-9._-]+/g, "-");
    const head = this.#git(["rev-parse", "HEAD"]);
    if (!head.ok || !head.stdout)
      throw new Error(`Cannot create worktree: ${this.#workspaceRoot} is not a git repository with a commit.`);
    mkdirSync(this.#baseDir, { recursive: true });
    const dir = path.join(this.#baseDir, safe);
    if (existsSync(dir)) this.remove(safe);
    const added = this.#git(["worktree", "add", "--detach", dir, head.stdout]);
    if (!added.ok) throw new Error(`git worktree add failed: ${added.stderr}`);
    const entry: ManagedWorktree = { id: safe, dir, baseHead: head.stdout };
    this.#active.set(safe, entry);
    return entry;
  }

  diff(taskId: string): string {
    const entry = this.#active.get(taskId);
    if (!entry) return "";
    const status = this.#git(["diff", entry.baseHead], entry.dir);
    return status.ok ? status.stdout : "";
  }

  remove(taskId: string): boolean {
    const entry = this.#active.get(taskId);
    const dir = entry?.dir ?? path.join(this.#baseDir, taskId.replace(/[^A-Za-z0-9._-]+/g, "-"));
    this.#active.delete(taskId);
    if (!existsSync(dir)) return false;
    const removed = this.#git(["worktree", "remove", "--force", dir]);
    if (!removed.ok) rmSync(dir, { recursive: true, force: true });
    return true;
  }

  disposeAll() {
    for (const id of [...this.#active.keys()]) this.remove(id);
  }
}
