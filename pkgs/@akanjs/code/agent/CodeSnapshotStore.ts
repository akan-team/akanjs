import { existsSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { akanCodePaths } from "@akanjs/devkit/codeAgent";
import { GitStatus } from "@akanjs/devkit/workspace/gitStatus";
import { CodeSnapshotFolder } from "./CodeSnapshotFolder";

export interface CodeSnapshot {
  id: string;
  tree: string;
  label: string;
  timestamp: number;
}

export interface CodeSnapshotRevertResult {
  checkpointId: string;
  restored: string[];
  deleted: string[];
}

export class CodeSnapshotStore {
  static readonly maxUntrackedBytes = 2 * 1024 * 1024;

  readonly #workTree: string;
  readonly #root: string;
  #gitDir = "";
  readonly #snapshots: CodeSnapshot[] = [];
  readonly #redoStack: { tree: string; prevCursor: number | null }[] = [];
  #undoCursor: number | null = null;
  #initialized: boolean = false;
  #disposed: boolean = false;
  #reverting: boolean = false;
  #proc: Bun.Subprocess | undefined;
  #seq = 0;
  #serial: Promise<unknown> = Promise.resolve();

  constructor(workTree: string, baseDir?: string) {
    this.#workTree = path.resolve(workTree);
    this.#root = baseDir ?? CodeSnapshotStore.defaultRoot();
  }

  static defaultRoot() {
    return path.join(akanCodePaths.globalDir(), "snapshots");
  }

  static async sweep(root = CodeSnapshotStore.defaultRoot(), signal?: AbortSignal) {
    await CodeSnapshotFolder.sweep(root, signal);
  }

  get #indexFile() {
    return path.join(this.#gitDir, "shadow-index");
  }

  get list(): readonly CodeSnapshot[] {
    return this.#snapshots;
  }

  get canRedo() {
    return this.#redoStack.length > 0;
  }

  #enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.#serial.catch(() => undefined).then(task);
    this.#serial = next;
    return next;
  }

  #env(withWorkTree = true): Record<string, string> {
    const base: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env)) {
      if (value !== undefined && !key.startsWith("GIT_")) base[key] = value;
    }
    return {
      ...base,
      GIT_DIR: this.#gitDir,
      ...(withWorkTree ? { GIT_WORK_TREE: this.#workTree, GIT_INDEX_FILE: this.#indexFile } : {}),
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_SYSTEM: "/dev/null",
      GIT_TERMINAL_PROMPT: "0",
    };
  }

  async #gitAsync(args: string[], withWorkTree = true): Promise<{ ok: boolean; stdout: string; stderr: string }> {
    const stopped = this.#disposed && !this.#reverting;
    if (stopped || !existsSync(this.#workTree)) return { ok: false, stdout: "", stderr: "" };
    try {
      const proc = Bun.spawn(GitStatus.argv(args), {
        cwd: this.#workTree,
        env: this.#env(withWorkTree),
        stdout: "pipe",
        stderr: "pipe",
      });
      this.#proc = proc;
      const [stdout, stderr, exitCode] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ]);
      return { ok: exitCode === 0, stdout, stderr };
    } catch {
      return { ok: false, stdout: "", stderr: "" };
    }
  }

  async #ensureInitAsync(): Promise<boolean> {
    if (this.#initialized) return true;
    if (this.#disposed || !existsSync(this.#workTree)) return false;
    this.#gitDir ||= CodeSnapshotFolder.open(this.#root, this.#workTree);
    if (!(await this.#gitAsync(["init", "--bare", this.#gitDir], false)).ok) return false;
    await this.#gitAsync(["config", "core.autocrlf", "false"], false);
    await this.#gitAsync(["config", "core.quotepath", "false"], false);
    this.#initialized = true;
    return true;
  }

  //? `.akan/` is ignored in an Akan workspace, but a plain folder keeps the running session's own record there.
  #filterUntracked(stdout: string): string[] {
    return stdout
      .split("\0")
      .filter((entry) => !!entry && !/^\.(?:git|akan)(?:\/|$)/.test(entry))
      .filter((rel) => {
        try {
          const stat = statSync(path.join(this.#workTree, rel));
          return stat.isFile() && stat.size <= CodeSnapshotStore.maxUntrackedBytes;
        } catch {
          return false;
        }
      });
  }

  // Keep the shadow index between captures so git's stat cache avoids re-hashing unchanged files on large repos.
  async #stageCurrentTreeAsync(): Promise<string | undefined> {
    if (!(await this.#ensureInitAsync())) return undefined;
    if (existsSync(this.#indexFile)) await this.#gitAsync(["add", "--update"]);
    const listed = await this.#gitAsync(["ls-files", "--others", "--exclude-standard", "-z"]);
    if (!listed.ok) return undefined;
    const files = this.#filterUntracked(listed.stdout);
    const batchSize = 200;
    for (let i = 0; i < files.length; i += batchSize) {
      await this.#gitAsync(["add", "--force", "--", ...files.slice(i, i + batchSize)]);
    }
    const written = await this.#gitAsync(["write-tree"]);
    return written.ok ? written.stdout.trim() : undefined;
  }

  //? Every file is new to an empty store, so the first checkpoint takes seconds where the next takes milliseconds.
  prepare(): Promise<void> {
    return this.#enqueue(async () => {
      await this.#stageCurrentTreeAsync();
    });
  }

  //? An undo in progress runs to its end: stopped halfway it would leave files of both states.
  async dispose() {
    this.#disposed = true;
    if (!this.#reverting) this.#proc?.kill();
    await this.#serial.catch(() => undefined);
    if (this.#gitDir) await CodeSnapshotFolder.close(this.#gitDir);
  }

  captureAsync(label: string): Promise<CodeSnapshot | undefined> {
    return this.#enqueue(async () => {
      const tree = await this.#stageCurrentTreeAsync();
      if (!tree) return undefined;
      this.#redoStack.length = 0;
      this.#undoCursor = null;
      this.#seq += 1;
      const snap: CodeSnapshot = {
        id: `snap-${this.#seq}`,
        tree,
        label: label.slice(0, 80),
        timestamp: Date.now(),
      };
      this.#snapshots.push(snap);
      return snap;
    });
  }

  diffAsync(fromId?: string): Promise<string> {
    return this.#enqueue(async () => {
      const currentTree = await this.#stageCurrentTreeAsync();
      if (!currentTree) return "";
      const base = fromId ? this.#snapshots.find((item) => item.id === fromId) : this.#snapshots.at(-1);
      if (!base) return "";
      const res = await this.#gitAsync(["diff", "--no-ext-diff", base.tree, currentTree]);
      return res.ok ? res.stdout.trim() : "";
    });
  }

  stageRevertAsync(checkpointId?: string): Promise<CodeSnapshotRevertResult | undefined> {
    return this.#revert(async () => {
      const picked = this.#pickRevertTarget(checkpointId);
      if (!picked) return undefined;
      const currentTree = await this.#stageCurrentTreeAsync();
      if (!currentTree) return undefined;
      this.#redoStack.push({ tree: currentTree, prevCursor: this.#undoCursor });
      this.#undoCursor = picked.index;
      return await this.#applyTreeDiffAsync(currentTree, picked.target.tree, picked.target.id);
    });
  }

  redoAsync(): Promise<CodeSnapshotRevertResult | undefined> {
    return this.#revert(async () => {
      const entry = this.#redoStack.at(-1);
      if (!entry) return undefined;
      const currentTree = await this.#stageCurrentTreeAsync();
      if (!currentTree) return undefined;
      this.#redoStack.pop();
      this.#undoCursor = entry.prevCursor;
      return await this.#applyTreeDiffAsync(currentTree, entry.tree, "redo");
    });
  }

  #revert(task: () => Promise<CodeSnapshotRevertResult | undefined>) {
    return this.#enqueue(async () => {
      if (this.#disposed) return undefined;
      this.#reverting = true;
      try {
        return await task();
      } finally {
        this.#reverting = false;
      }
    });
  }

  commitRevert(): Promise<void> {
    return this.#enqueue(async () => {
      this.#redoStack.length = 0;
      this.#undoCursor = null;
    });
  }

  reset(): Promise<void> {
    return this.#enqueue(async () => {
      this.#snapshots.length = 0;
      this.#redoStack.length = 0;
      this.#undoCursor = null;
    });
  }

  #pickRevertTarget(checkpointId?: string): { index: number; target: CodeSnapshot } | undefined {
    const index = checkpointId
      ? this.#snapshots.findIndex((item) => item.id === checkpointId)
      : this.#undoCursor === null
        ? this.#snapshots.length - 1
        : this.#undoCursor - 1;
    const target = index >= 0 ? this.#snapshots[index] : undefined;
    return target ? { index, target } : undefined;
  }

  async #applyTreeDiffAsync(fromTree: string, toTree: string, checkpointId: string): Promise<CodeSnapshotRevertResult> {
    const nameStatus = await this.#gitAsync(["diff-tree", "-r", "--name-status", "-z", fromTree, toTree]);
    const restored: string[] = [];
    const deleted: string[] = [];
    if (nameStatus.ok && nameStatus.stdout) {
      const tokens = nameStatus.stdout.split("\0").filter(Boolean);
      for (let i = 0; i + 1 < tokens.length; i += 2) {
        const status = tokens[i] ?? "";
        const file = tokens[i + 1] ?? "";
        if (!file) continue;
        if (status === "D") {
          rmSync(path.join(this.#workTree, file), { force: true });
          deleted.push(file);
        } else {
          restored.push(file);
        }
      }
    }
    const batchSize = 200;
    for (let i = 0; i < restored.length; i += batchSize) {
      await this.#gitAsync(["checkout", toTree, "--", ...restored.slice(i, i + batchSize)]);
    }
    return { checkpointId, restored, deleted };
  }
}
