import { existsSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { akanCodePaths } from "@akanjs/devkit/codeAgent";
import { GitStatus } from "@akanjs/devkit/workspace/gitStatus";
import { CodeSnapshotFolder } from "./CodeSnapshotFolder";
import { type CodeSnapshotGitRun, CodeSnapshotSeed } from "./CodeSnapshotSeed";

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

//? Undo has to bring back the file's own bytes, so the workspace's attributes may convert nothing here.
const rawAttributes = "* -text -ident !filter !working-tree-encoding\n";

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
  readonly #procs = new Set<Bun.Subprocess>();
  #workspaceObjects: string | undefined;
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

  #env({ workspace, objects }: CodeSnapshotGitRun, isInit: boolean): Record<string, string> {
    const base: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env)) {
      const keeps = !key.startsWith("GIT_") || (workspace && key.startsWith("GIT_CONFIG"));
      if (value !== undefined && keeps) base[key] = value;
    }
    if (workspace) return { ...base, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0" };
    return {
      ...base,
      GIT_DIR: this.#gitDir,
      //? `git init --bare` refuses a work tree.
      ...(isInit ? {} : { GIT_WORK_TREE: this.#workTree, GIT_INDEX_FILE: this.#indexFile }),
      ...(objects ? { GIT_ALTERNATE_OBJECT_DIRECTORIES: JSON.stringify(objects.split(path.sep).join("/")) } : {}),
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_SYSTEM: "/dev/null",
      GIT_TERMINAL_PROMPT: "0",
    };
  }

  #git = async (args: string[], run: CodeSnapshotGitRun = {}): Promise<{ ok: boolean; stdout: string }> => {
    const stopped = this.#disposed && !this.#reverting;
    if (stopped || !existsSync(this.#workTree)) return { ok: false, stdout: "" };
    try {
      const proc = Bun.spawn(GitStatus.argv(args), {
        cwd: this.#workTree,
        env: this.#env(run, args[0] === "init"),
        stdin: run.stdin === undefined ? "ignore" : new Blob([run.stdin]),
        stdout: "pipe",
        stderr: "ignore",
      });
      this.#procs.add(proc);
      try {
        const [stdout, exitCode] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
        return { ok: exitCode === 0, stdout };
      } finally {
        this.#procs.delete(proc);
      }
    } catch {
      return { ok: false, stdout: "" };
    }
  };

  get #borrowed(): CodeSnapshotGitRun {
    return this.#workspaceObjects ? { objects: this.#workspaceObjects } : {};
  }

  async #ensureInitAsync(): Promise<boolean> {
    if (this.#initialized) return true;
    if (this.#disposed || !existsSync(this.#workTree)) return false;
    this.#gitDir ||= CodeSnapshotFolder.open(this.#root, this.#workTree);
    if (!(await this.#git(["init", "--bare", this.#gitDir])).ok) return false;
    await this.#git(["config", "core.autocrlf", "false"]);
    await this.#git(["config", "core.quotepath", "false"]);
    writeFileSync(path.join(this.#gitDir, "info", "attributes"), rawAttributes);
    this.#workspaceObjects = await CodeSnapshotSeed.plant({
      git: this.#git,
      workTree: this.#workTree,
      indexFile: this.#indexFile,
      maxBytes: CodeSnapshotStore.maxUntrackedBytes,
    });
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
  //? `--missing-ok`: a committed file is in the workspace's git alone, which `add` and `write-tree` must not write to.
  async #stageCurrentTreeAsync(): Promise<string | undefined> {
    if (!(await this.#ensureInitAsync())) return undefined;
    if (existsSync(this.#indexFile)) await this.#git(["add", "--update"]);
    const listed = await this.#git(["ls-files", "--others", "--exclude-standard", "-z"]);
    if (!listed.ok) return undefined;
    const files = this.#filterUntracked(listed.stdout);
    const batchSize = 200;
    for (let i = 0; i < files.length; i += batchSize) {
      await this.#git(["add", "--force", "--", ...files.slice(i, i + batchSize)]);
    }
    const written = await this.#git(["write-tree", "--missing-ok"]);
    return written.ok ? written.stdout.trim() : undefined;
  }

  //? Without the workspace's git every file is new to the store, and a first checkpoint takes seconds, not milliseconds.
  prepare(): Promise<void> {
    return this.#enqueue(async () => {
      await this.#stageCurrentTreeAsync();
    });
  }

  //? An undo in progress runs to its end: stopped halfway it would leave files of both states.
  async dispose() {
    this.#disposed = true;
    if (!this.#reverting) for (const proc of this.#procs) proc.kill();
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
      const res = await this.#git(["diff", "--no-ext-diff", base.tree, currentTree], this.#borrowed);
      return res.ok ? res.stdout.trim() : "";
    });
  }

  stageRevertAsync(checkpointId?: string): Promise<CodeSnapshotRevertResult | undefined> {
    return this.#revert(async () => {
      const picked = this.#pickRevertTarget(checkpointId);
      if (!picked) return undefined;
      const currentTree = await this.#stageCurrentTreeAsync();
      if (!currentTree) return undefined;
      const diff = await this.#restorableDiffAsync(currentTree, picked.target.tree, picked.target.id);
      this.#redoStack.push({ tree: currentTree, prevCursor: this.#undoCursor });
      this.#undoCursor = picked.index;
      return await this.#applyAsync(picked.target.tree, diff);
    });
  }

  redoAsync(): Promise<CodeSnapshotRevertResult | undefined> {
    return this.#revert(async () => {
      const entry = this.#redoStack.at(-1);
      if (!entry) return undefined;
      const currentTree = await this.#stageCurrentTreeAsync();
      if (!currentTree) return undefined;
      const diff = await this.#restorableDiffAsync(currentTree, entry.tree, "redo");
      this.#redoStack.pop();
      this.#undoCursor = entry.prevCursor;
      return await this.#applyAsync(entry.tree, diff);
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

  async #restorableDiffAsync(from: string, to: string, checkpointId: string): Promise<CodeSnapshotRevertResult> {
    const diff = await this.#git(["diff-tree", "-r", "-z", "--no-renames", from, to]);
    if (!diff.ok) throw new Error(`The checkpoint ${checkpointId} cannot be read. No file was changed.`);
    const restored: string[] = [];
    const deleted: string[] = [];
    const oids: string[] = [];
    const fields = diff.stdout.split("\0");
    for (let at = 0; at + 1 < fields.length; at += 2) {
      const [, , , oid = "", status] = (fields[at] ?? "").split(" ");
      const file = fields[at + 1] ?? "";
      if (status === "D") deleted.push(file);
      else {
        restored.push(file);
        oids.push(oid);
      }
    }
    const stdin = oids.map((oid) => `${oid}\n`).join("");
    const types = await this.#git(["cat-file", "--batch-check=%(objecttype)"], { ...this.#borrowed, stdin });
    const typeOf = types.stdout.split("\n");
    const lost = restored.filter((_, idx) => typeOf[idx] !== "blob");
    if (lost.length)
      throw new Error(
        `git no longer has ${lost.length} of the files of ${checkpointId}, ${lost[0]} among them. No file was changed.`,
      );
    return { checkpointId, restored, deleted };
  }

  async #applyAsync(tree: string, diff: CodeSnapshotRevertResult) {
    for (const file of diff.deleted) rmSync(path.join(this.#workTree, file), { force: true });
    const batchSize = 200;
    for (let i = 0; i < diff.restored.length; i += batchSize)
      await this.#git(["checkout", tree, "--", ...diff.restored.slice(i, i + batchSize)], this.#borrowed);
    return diff;
  }
}
