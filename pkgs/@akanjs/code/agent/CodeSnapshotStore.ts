import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { akanCodePaths } from "@akanjs/devkit/codeAgent";
import { GitStatus } from "@akanjs/devkit/workspace/gitStatus";
import type { CodeChangeRecorder } from "./CodeAgentChanges";
import { realOrResolved } from "./codePaths";
import { type CodeSnapshotChange, CodeSnapshotChanges, leftOutContent } from "./CodeSnapshotChanges";
import { CodeSnapshotFolder } from "./CodeSnapshotFolder";
import { type CodeSnapshotGitRun, CodeSnapshotSeed } from "./CodeSnapshotSeed";
import { CodeSnapshotUnheld } from "./CodeSnapshotUnheld";

interface CodeSnapshotState {
  tree: string;
  seenAt: number;
  unheld: CodeSnapshotUnheld;
}

export interface CodeSnapshot extends CodeSnapshotState {
  id: string;
  label: string;
  timestamp: number;
  steps: number;
}

export interface CodeSnapshotRevertOptions {
  all?: boolean;
}

export interface CodeSnapshotRevertResult {
  checkpointId: string;
  restored: string[];
  deleted: string[];
  /** Changed since the checkpoint, which has no copy of them, so they stay as they are. */
  leftOut: string[];
  failed: string[];
  kept: string[];
}

interface CodeSnapshotPlan extends Pick<CodeSnapshotRevertResult, "checkpointId" | "leftOut" | "kept"> {
  own: CodeSnapshotChange[];
}

interface CodeSnapshotUndone {
  index: number;
  kept: boolean;
}

interface CodeSnapshotRedo extends CodeSnapshotState {
  before: CodeSnapshotUndone | null;
  files: Map<string, string>;
}

//? Undo has to bring back the file's own bytes, so the workspace's attributes may convert nothing here.
const rawAttributes = "* -text -ident !filter !working-tree-encoding\n";
//? A file system stamps a new file with a clock that runs a few milliseconds behind.
const clockLagMs = 50;

export class CodeSnapshotStore implements CodeChangeRecorder {
  static readonly maxUntrackedBytes = 2 * 1024 * 1024;

  readonly #workTree: string;
  readonly #realRoot: string;
  readonly #root: string;
  #gitDir = "";
  readonly #snapshots: CodeSnapshot[] = [];
  readonly #redoStack: CodeSnapshotRedo[] = [];
  #undone: CodeSnapshotUndone | null = null;
  readonly #changes = new CodeSnapshotChanges();
  #commands = 0;
  #beforeCommands: CodeSnapshotState | undefined;
  #initialized: boolean = false;
  #disposed: boolean = false;
  #reverting: boolean = false;
  readonly #procs = new Set<Bun.Subprocess>();
  #workspaceObjects: string | undefined;
  #seq = 0;
  #serial: Promise<unknown> = Promise.resolve();

  constructor(workTree: string, baseDir?: string) {
    this.#workTree = path.resolve(workTree);
    this.#realRoot = realOrResolved(this.#workTree);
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

  get isChanging() {
    return this.#commands > 0;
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
      GIT_LITERAL_PATHSPECS: "1",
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

  #fits(file: string): boolean {
    try {
      const stat = statSync(path.join(this.#workTree, file));
      return stat.isFile() && stat.size <= CodeSnapshotStore.maxUntrackedBytes;
    } catch {
      return false;
    }
  }

  //? An entry `git add` could not renew still has the content git read before, which is not what the file holds.
  async #updateAsync(): Promise<boolean> {
    if (!existsSync(this.#indexFile)) return true;
    if ((await this.#git(["add", "--update", "--ignore-errors"])).ok) return true;
    const stale = await this.#git(["diff-files", "-z", "--name-only"]);
    if (!stale.ok) return false;
    return (await this.#git(["update-index", "-z", "--force-remove", "--stdin"], { stdin: stale.stdout })).ok;
  }

  //? One file that is gone by now makes `git add` take none of its list, also with `--ignore-errors`.
  async #refusedAsync(files: string[]): Promise<string[]> {
    const add = (names: string[]) => this.#git(["add", "--force", "--ignore-errors", "--", ...names]);
    if ((await add(files)).ok) return [];
    const left = files.filter((file) => this.#fits(file));
    if (left.length) await add(left);
    const held = await this.#git(["ls-files", "-z", "--", ...files]);
    const names = new Set(held.stdout.split("\0"));
    return files.filter((file) => !names.has(file));
  }

  // Keep the shadow index between captures so git's stat cache avoids re-hashing unchanged files on large repos.
  //? `--missing-ok`: a committed file is in the workspace's git alone, which `add` and `write-tree` must not write to.
  async #stageCurrentTreeAsync(): Promise<CodeSnapshotState | undefined> {
    if (!(await this.#ensureInitAsync()) || !(await this.#updateAsync())) return undefined;
    const seenAt = Date.now();
    const listing = ["status", "--porcelain", "-z", "--no-renames", "--untracked-files=all", "--ignored=matching"];
    const listed = await this.#git(listing);
    if (!listed.ok) return undefined;
    const unheld = new CodeSnapshotUnheld(this.#workTree);
    const files: string[] = [];
    for (const { code, file } of GitStatus.parse(listed.stdout)) {
      //? `.akan/` is ignored in an Akan workspace, but a plain folder keeps the running session's own record there.
      if (/^\.(?:git|akan)(?:\/|$)/.test(file)) continue;
      if (code === "!!") unheld.add(file, true);
      else if (code === "??" && this.#fits(file)) files.push(file);
      else if (code === "??") unheld.add(file);
    }
    const batchSize = 200;
    for (let i = 0; i < files.length; i += batchSize)
      for (const file of await this.#refusedAsync(files.slice(i, i + batchSize))) unheld.add(file);
    const written = await this.#git(["write-tree", "--missing-ok"]);
    return written.ok ? { tree: written.stdout.trim(), seenAt, unheld } : undefined;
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

  watchFile(file: string): () => void {
    const inside = path.relative(this.#realRoot, realOrResolved(file)).replaceAll("\\", "/");
    if (!this.#snapshots.length || /^\.\.(?:\/|$)/.test(inside) || path.isAbsolute(inside)) return () => undefined;
    //? git on macOS writes every name composed, however the disk has it.
    const relative = process.platform === "darwin" ? inside.normalize("NFC") : inside;
    const from = this.#contentOf(relative);
    return () => {
      const to = this.#contentOf(relative);
      if (to !== from) this.#changes.add({ file: relative, from, to });
    };
  }

  //? What anybody saves while a command runs cannot be told from the command's own work, so it counts as that.
  async watchCommand(): Promise<() => Promise<void>> {
    if (!this.#snapshots.length) return async () => undefined;
    this.#commands += 1;
    await this.#enqueue(async () => {
      this.#beforeCommands ??= await this.#stageCurrentTreeAsync();
    });
    let ended: Promise<void> | undefined;
    return () => {
      ended ??= this.#endCommand();
      return ended;
    };
  }

  #endCommand(): Promise<void> {
    this.#commands -= 1;
    return this.#enqueue(async () => {
      if (this.#commands) return;
      await this.#noteCommandsAsync(await this.#stageCurrentTreeAsync());
      this.#beforeCommands = undefined;
    });
  }

  async #noteCommandsAsync(now: CodeSnapshotState | undefined) {
    if (!now || !this.#beforeCommands) return;
    for (const step of (await this.#stepsAsync(this.#beforeCommands, now)) ?? []) this.#changes.add(step);
    this.#beforeCommands = now;
  }

  async #stepsAsync(from: CodeSnapshotState, to: CodeSnapshotState): Promise<CodeSnapshotChange[] | undefined> {
    if (from.tree === to.tree) return [];
    const diff = await this.#git(["diff-tree", "-r", "-z", "--no-renames", from.tree, to.tree]);
    if (!diff.ok) return undefined;
    const fields = diff.stdout.split("\0");
    const steps: CodeSnapshotChange[] = [];
    const contentIn = ({ unheld }: CodeSnapshotState, file: string, oid: string) => {
      if (!/^0+$/.test(oid)) return oid;
      return unheld.covers(file) ? leftOutContent : "";
    };
    for (let at = 0; at + 1 < fields.length; at += 2) {
      const [, , before = "", after = ""] = (fields[at] ?? "").split(" ");
      const file = fields[at + 1] ?? "";
      steps.push({ file, from: contentIn(from, file, before), to: contentIn(to, file, after) });
    }
    return steps;
  }

  //? The id git gives the same bytes, without starting git: this runs before and after every edit.
  #contentOf(file: string): string {
    const algorithm = this.#snapshots[0]?.tree.length === 64 ? "sha256" : "sha1";
    if (!CodeSnapshotUnheld.statOf(this.#realRoot, file)) return "";
    try {
      const bytes = readFileSync(path.join(this.#realRoot, file));
      return new Bun.CryptoHasher(algorithm).update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
    } catch {
      return leftOutContent;
    }
  }

  captureAsync(label: string): Promise<CodeSnapshot | undefined> {
    return this.#enqueue(async () => {
      const steps = this.#changes.length;
      const state = await this.#stageCurrentTreeAsync();
      if (!state) return undefined;
      await this.#noteCommandsAsync(state);
      this.#redoStack.length = 0;
      this.#undone = null;
      this.#seq += 1;
      const snap: CodeSnapshot = {
        ...state,
        id: `snap-${this.#seq}`,
        label: label.slice(0, 80),
        timestamp: Date.now(),
        steps,
      };
      this.#snapshots.push(snap);
      return snap;
    });
  }

  diffAsync(fromId?: string): Promise<string> {
    return this.#enqueue(async () => {
      const now = await this.#stageCurrentTreeAsync();
      if (!now) return "";
      const base = fromId ? this.#snapshots.find((item) => item.id === fromId) : this.#snapshots.at(-1);
      if (!base) return "";
      const res = await this.#git(["diff", "--no-ext-diff", base.tree, now.tree], this.#borrowed);
      return res.ok ? res.stdout.trim() : "";
    });
  }

  stageRevertAsync(
    checkpointId?: string,
    { all = false }: CodeSnapshotRevertOptions = {},
  ): Promise<CodeSnapshotRevertResult | undefined> {
    return this.#revert(async () => {
      const picked = this.#pickRevertTarget(checkpointId, all);
      if (!picked) return undefined;
      const { index, target } = picked;
      const now = await this.#stageCurrentTreeAsync();
      if (!now) return undefined;
      const taken = this.#changes.since(target.steps);
      const isOwn = ({ file, from, to }: CodeSnapshotChange) =>
        all || CodeSnapshotChanges.isOwnWork(taken.get(file), to, from);
      const plan = await this.#planAsync(now, target, target.id, isOwn, taken);
      const { files, ...result } = await this.#applyAsync(target, plan);
      this.#redoStack.push({ ...now, before: this.#undone, files });
      this.#undone = { index, kept: result.kept.length > 0 };
      return result;
    });
  }

  redoAsync(): Promise<CodeSnapshotRevertResult | undefined> {
    return this.#revert(async () => {
      const entry = this.#redoStack.at(-1);
      if (!entry) return undefined;
      const now = await this.#stageCurrentTreeAsync();
      if (!now) return undefined;
      const plan = await this.#planAsync(now, entry, "redo", ({ file, from }) => entry.files.get(file) === from);
      const isTouched = (file: string) => entry.files.has(file);
      this.#redoStack.pop();
      this.#undone = entry.before;
      const { files: _, ...result } = await this.#applyAsync(entry, {
        ...plan,
        kept: plan.kept.filter(isTouched),
        leftOut: plan.leftOut.filter(isTouched),
      });
      return result;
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
      this.#undone = null;
    });
  }

  reset(): Promise<void> {
    return this.#enqueue(async () => {
      this.#snapshots.length = 0;
      this.#redoStack.length = 0;
      this.#undone = null;
      this.#changes.clear();
    });
  }

  //? After an undo that left files alone, `all` takes those back too, and not one more prompt.
  #pickRevertTarget(checkpointId: string | undefined, all: boolean) {
    const { index: at = this.#snapshots.length, kept = false } = this.#undone ?? {};
    const index = checkpointId
      ? this.#snapshots.findIndex((item) => item.id === checkpointId)
      : at - (all && kept ? 0 : 1);
    const target = index >= 0 ? this.#snapshots[index] : undefined;
    return target ? { index, target } : undefined;
  }

  async #planAsync(
    now: CodeSnapshotState,
    target: CodeSnapshotState,
    checkpointId: string,
    isOwn: (step: CodeSnapshotChange) => boolean,
    taken = new Map<string, CodeSnapshotChange[]>(),
  ): Promise<CodeSnapshotPlan> {
    const steps = await this.#stepsAsync(now, target);
    if (!steps) throw new Error(`The checkpoint ${checkpointId} cannot be read. No file was changed.`);
    const isHeld = ({ to }: CodeSnapshotChange) => !!to && to !== leftOutContent;
    const held = new Set(steps.filter(isHeld).map(({ to }) => to));
    const isMoved = (file: string) => held.has(taken.get(file)?.find(({ from }) => !from)?.to ?? "");
    const gone = steps.filter((step) => !isHeld(step) && (step.to || !isMoved(step.file)));
    const unsure = await this.#unsureAsync(
      gone.map(({ file }) => file),
      now,
      target,
    );
    const sure = steps.filter(({ file }) => !unsure.has(file));
    const own = sure.filter(isOwn);
    await this.#requireBlobsAsync(own.filter(isHeld), checkpointId);
    const changed = [...unsure].filter((file) => !target.unheld.isUnchanged(file));
    //? Of what git ignores, only a file the session itself wrote.
    const written = [...taken]
      .filter(([file]) => target.unheld.covers(file) || now.unheld.covers(file))
      .filter(([file, [first]]) => !target.unheld.isUnchanged(file) && this.#contentOf(file) !== first?.from)
      .map(([file]) => file);
    const leftOut = new Set([...changed, ...target.unheld.changedUntil(now.unheld), ...written]);
    const differs = new Set(sure.map(({ file }) => file));
    const isOwnStep = new Set(own);
    return {
      checkpointId,
      own,
      leftOut: [...leftOut].filter((file) => !differs.has(file)),
      kept: sure.filter((step) => !isOwnStep.has(step)).map(({ file }) => file),
    };
  }

  async #requireBlobsAsync(steps: CodeSnapshotChange[], checkpointId: string) {
    const stdin = steps.map(({ to }) => `${to}\n`).join("");
    const types = await this.#git(["cat-file", "--batch-check=%(objecttype)"], { ...this.#borrowed, stdin });
    const typeOf = types.stdout.split("\n");
    const lost = steps.filter((_, idx) => typeOf[idx] !== "blob");
    if (lost.length)
      throw new Error(
        `git no longer has ${lost.length} of the files of ${checkpointId}, ${lost[0]?.file} among them. No file was changed.`,
      );
  }

  //? A file of no checkpoint keeps the time it was made when it is moved, so its new name does not make it new.
  async #unsureAsync(files: string[], now: CodeSnapshotState, target: CodeSnapshotState): Promise<Set<string>> {
    const unsure = new Set(files.filter((file) => target.unheld.covers(file)));
    const older = files.filter((file) => {
      const made = CodeSnapshotUnheld.statOf(this.#workTree, file)?.birthtimeMs;
      return !unsure.has(file) && !!made && made < target.seenAt - clockLagMs;
    });
    if (!older.length) return unsure;
    const args = ["diff-tree", "-r", "-z", "-C", "--diff-filter=CR", "--name-status", target.tree, now.tree];
    const moved = await this.#git(args, this.#borrowed);
    const held = new Set(moved.ok ? moved.stdout.split("\0").filter((_, idx) => idx % 3 === 2) : []);
    for (const file of older) if (!held.has(file)) unsure.add(file);
    return unsure;
  }

  async #applyAsync(target: CodeSnapshotState, { own, ...plan }: CodeSnapshotPlan) {
    const deleted = own.filter(({ to }) => !to).map(({ file }) => file);
    const restored = own.filter(({ to }) => to).map(({ file }) => file);
    for (const file of deleted) {
      try {
        rmSync(path.join(this.#workTree, file), { force: true });
      } catch {
        // The comparison below names it.
      }
    }
    const files = restored.filter((file) => !this.#isBlocked(file));
    const batchSize = 200;
    for (let i = 0; i < files.length; i += batchSize)
      await this.#git(["checkout", target.tree, "--", ...files.slice(i, i + batchSize)], this.#borrowed);
    const after = await this.#stageCurrentTreeAsync();
    const left = after && (await this.#stepsAsync(after, target));
    const differing = left && new Set(left.map(({ file }) => file));
    const isDone = (file: string) => !!differing && !differing.has(file);
    const done = own.filter(({ file }) => isDone(file));
    for (const step of done) this.#changes.add(step);
    return {
      ...plan,
      restored: restored.filter(isDone),
      deleted: deleted.filter(isDone),
      failed: [...restored, ...deleted].filter((file) => !isDone(file)),
      files: new Map(done.map(({ file, to }) => [file, to])),
    };
  }

  //? `git checkout` removes what stands in its way: a folder with all that is in it, or a file where a folder belongs.
  #isBlocked(file: string): boolean {
    for (let at = path.posix.dirname(file); at !== "."; at = path.posix.dirname(at))
      if (CodeSnapshotUnheld.statOf(this.#workTree, at)?.isDirectory() === false) return true;
    return this.#isFolderInUse(file);
  }

  #isFolderInUse(file: string): boolean {
    if (!CodeSnapshotUnheld.statOf(this.#workTree, file)?.isDirectory()) return false;
    try {
      const inside = readdirSync(path.join(this.#workTree, file), { recursive: true, withFileTypes: true });
      return inside.some((entry) => !entry.isDirectory());
    } catch {
      return true;
    }
  }
}
