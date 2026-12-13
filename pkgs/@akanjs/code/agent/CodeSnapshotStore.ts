import { createHash } from "node:crypto";
import { existsSync, mkdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { akanCodePaths } from "@akanjs/devkit/codeAgent";
import { hostGitArgs } from "./hostGit";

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
  readonly #gitDir: string;
  readonly #indexFile: string;
  readonly #snapshots: CodeSnapshot[] = [];
  readonly #redoStack: { tree: string; prevCursor: number | null }[] = [];
  #undoCursor: number | null = null;
  #initialized: boolean = false;
  #seq = 0;
  #serial: Promise<unknown> = Promise.resolve();

  constructor(workTree: string, baseDir?: string) {
    this.#workTree = path.resolve(workTree);
    const hash = createHash("sha256").update(this.#workTree).digest("hex").slice(0, 16);
    const root = baseDir ?? path.join(akanCodePaths.globalDir(), "snapshots");
    this.#gitDir = path.join(root, hash);
    this.#indexFile = path.join(this.#gitDir, "shadow-index");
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

  #git(args: string[], withWorkTree = true): { ok: boolean; stdout: string; stderr: string } {
    if (!existsSync(this.#workTree)) return { ok: false, stdout: "", stderr: "" };
    try {
      const proc = Bun.spawnSync(hostGitArgs(args), {
        cwd: this.#workTree,
        env: this.#env(withWorkTree),
        stdout: "pipe",
        stderr: "pipe",
      });
      return {
        ok: proc.exitCode === 0,
        stdout: proc.stdout.toString("utf8"),
        stderr: proc.stderr.toString("utf8"),
      };
    } catch {
      return { ok: false, stdout: "", stderr: "" };
    }
  }

  async #gitAsync(args: string[], withWorkTree = true): Promise<{ ok: boolean; stdout: string; stderr: string }> {
    if (!existsSync(this.#workTree)) return { ok: false, stdout: "", stderr: "" };
    try {
      const proc = Bun.spawn(hostGitArgs(args), {
        cwd: this.#workTree,
        env: this.#env(withWorkTree),
        stdout: "pipe",
        stderr: "pipe",
      });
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

  #ensureInit(): boolean {
    if (this.#initialized) return true;
    if (!existsSync(this.#workTree)) return false;
    mkdirSync(this.#gitDir, { recursive: true });
    if (!existsSync(path.join(this.#gitDir, "HEAD"))) {
      if (!this.#git(["init", "--bare", this.#gitDir], false).ok) return false;
      this.#git(["config", "core.autocrlf", "false"], false);
      this.#git(["config", "core.quotepath", "false"], false);
    }
    this.#initialized = true;
    return true;
  }

  #filterUntracked(stdout: string): string[] {
    return stdout
      .split("\0")
      .filter((entry) => !!entry && !entry.startsWith(".git/") && entry !== ".git")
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
  #stageCurrentTree(): string | undefined {
    if (!this.#ensureInit()) return undefined;
    if (existsSync(this.#indexFile)) this.#git(["add", "--update"]);
    const listed = this.#git(["ls-files", "--others", "--exclude-standard", "-z"]);
    if (!listed.ok) return undefined;
    const files = this.#filterUntracked(listed.stdout);
    const batchSize = 200;
    for (let i = 0; i < files.length; i += batchSize) {
      this.#git(["add", "--force", "--", ...files.slice(i, i + batchSize)]);
    }
    const written = this.#git(["write-tree"]);
    return written.ok ? written.stdout.trim() : undefined;
  }

  async #stageCurrentTreeAsync(): Promise<string | undefined> {
    if (!this.#ensureInit()) return undefined;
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

  #recordSnapshot(tree: string, label: string): CodeSnapshot {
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
  }

  capture(label: string): CodeSnapshot | undefined {
    const tree = this.#stageCurrentTree();
    return tree ? this.#recordSnapshot(tree, label) : undefined;
  }

  captureAsync(label: string): Promise<CodeSnapshot | undefined> {
    return this.#enqueue(async () => {
      const tree = await this.#stageCurrentTreeAsync();
      return tree ? this.#recordSnapshot(tree, label) : undefined;
    });
  }

  diff(fromId?: string): string {
    const currentTree = this.#stageCurrentTree();
    if (!currentTree) return "";
    const base = fromId ? this.#snapshots.find((item) => item.id === fromId) : this.#snapshots.at(-1);
    if (!base) return "";
    const res = this.#git(["diff", "--no-ext-diff", base.tree, currentTree]);
    return res.ok ? res.stdout.trim() : "";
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

  stageRevert(checkpointId?: string): CodeSnapshotRevertResult | undefined {
    const picked = this.#pickRevertTarget(checkpointId);
    if (!picked) return undefined;
    const currentTree = this.#stageCurrentTree();
    if (!currentTree) return undefined;
    this.#redoStack.push({ tree: currentTree, prevCursor: this.#undoCursor });
    this.#undoCursor = picked.index;
    return this.#applyTreeDiff(currentTree, picked.target.tree, picked.target.id);
  }

  stageRevertAsync(checkpointId?: string): Promise<CodeSnapshotRevertResult | undefined> {
    return this.#enqueue(async () => {
      const picked = this.#pickRevertTarget(checkpointId);
      if (!picked) return undefined;
      const currentTree = await this.#stageCurrentTreeAsync();
      if (!currentTree) return undefined;
      this.#redoStack.push({ tree: currentTree, prevCursor: this.#undoCursor });
      this.#undoCursor = picked.index;
      return await this.#applyTreeDiffAsync(currentTree, picked.target.tree, picked.target.id);
    });
  }

  redo(): CodeSnapshotRevertResult | undefined {
    const entry = this.#redoStack.at(-1);
    if (!entry) return undefined;
    const currentTree = this.#stageCurrentTree();
    if (!currentTree) return undefined;
    this.#redoStack.pop();
    this.#undoCursor = entry.prevCursor;
    return this.#applyTreeDiff(currentTree, entry.tree, "redo");
  }

  redoAsync(): Promise<CodeSnapshotRevertResult | undefined> {
    return this.#enqueue(async () => {
      const entry = this.#redoStack.at(-1);
      if (!entry) return undefined;
      const currentTree = await this.#stageCurrentTreeAsync();
      if (!currentTree) return undefined;
      this.#redoStack.pop();
      this.#undoCursor = entry.prevCursor;
      return await this.#applyTreeDiffAsync(currentTree, entry.tree, "redo");
    });
  }

  commitRevert() {
    this.#redoStack.length = 0;
    this.#undoCursor = null;
  }

  reset() {
    this.#snapshots.length = 0;
    this.#redoStack.length = 0;
    this.#undoCursor = null;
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

  #parseNameStatus(stdout: string): { restored: string[]; deleted: string[] } {
    const restored: string[] = [];
    const deleted: string[] = [];
    if (!stdout) return { restored, deleted };
    const tokens = stdout.split("\0").filter(Boolean);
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
    return { restored, deleted };
  }

  #applyTreeDiff(fromTree: string, toTree: string, checkpointId: string): CodeSnapshotRevertResult {
    const nameStatus = this.#git(["diff-tree", "-r", "--name-status", "-z", fromTree, toTree]);
    const { restored, deleted } = this.#parseNameStatus(nameStatus.ok ? nameStatus.stdout : "");
    const batchSize = 200;
    for (let i = 0; i < restored.length; i += batchSize) {
      this.#git(["checkout", toTree, "--", ...restored.slice(i, i + batchSize)]);
    }
    return { checkpointId, restored, deleted };
  }

  async #applyTreeDiffAsync(fromTree: string, toTree: string, checkpointId: string): Promise<CodeSnapshotRevertResult> {
    const nameStatus = await this.#gitAsync(["diff-tree", "-r", "--name-status", "-z", fromTree, toTree]);
    const { restored, deleted } = this.#parseNameStatus(nameStatus.ok ? nameStatus.stdout : "");
    const batchSize = 200;
    for (let i = 0; i < restored.length; i += batchSize) {
      await this.#gitAsync(["checkout", toTree, "--", ...restored.slice(i, i + batchSize)]);
    }
    return { checkpointId, restored, deleted };
  }
}
