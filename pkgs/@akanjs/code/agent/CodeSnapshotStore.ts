import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { akanCodePaths } from "@akanjs/devkit/codeAgent";
import { GitStatus } from "@akanjs/devkit/workspace/gitStatus";
import { isGeneratedFile } from "akanjs/common";
import type { CodeChangeRecorder, CodeCommandWatchOptions } from "./CodeAgentChanges";
import { realOrResolved } from "./codePaths";
import {
  type CodeSnapshotChange,
  CodeSnapshotChanges,
  type CodeSnapshotHistory,
  type CodeSnapshotMark,
  isHeldContent,
  leftOutContent,
} from "./CodeSnapshotChanges";
import { CodeSnapshotFolder } from "./CodeSnapshotFolder";
import { type CodeSnapshotEntry, CodeSnapshotPlan } from "./CodeSnapshotPlan";
import { type CodeSnapshotGitRun, CodeSnapshotSeed } from "./CodeSnapshotSeed";
import { type CodeSnapshotState, CodeSnapshotTrees } from "./CodeSnapshotTrees";
import { CodeSnapshotUnheld } from "./CodeSnapshotUnheld";

export interface CodeSnapshot extends CodeSnapshotState, CodeSnapshotMark {
  id: string;
  label: string;
  timestamp: number;
  /** The one an undo goes to after this: not always the one before, which an earlier undo may have gone behind. */
  behind: number;
}

export interface CodeSnapshotRevertOptions {
  all?: boolean;
}

export interface CodeSnapshotRevertResult {
  checkpointId: string;
  restored: string[];
  deleted: string[];
  /** Changed by somebody else and then by the session, and now again as that other one left them. */
  putBack: string[];
  /** Changed since the checkpoint, which has no copy of them, so they stay as they are. */
  leftOut: string[];
  failed: string[];
  kept: string[];
}

interface CodeSnapshotGoals {
  now: CodeSnapshotState;
  target: CodeSnapshotState;
  checkpointId: string;
  entries: CodeSnapshotEntry[];
  theirs: Set<string>;
  /** Of what git ignores, the files the session itself wrote. */
  written?: string[];
}

interface CodeSnapshotUndone {
  index: number;
  kept: boolean;
}

interface CodeSnapshotRedo extends CodeSnapshotState {
  files: Map<string, string>;
  history: CodeSnapshotHistory;
  undone: CodeSnapshotUndone | null;
  next: number;
}

//? Undo has to bring back the file's own bytes, so the workspace's attributes may convert nothing here.
const rawAttributes = "* -text -ident !filter !working-tree-encoding\n";
export class CodeSnapshotStore implements CodeChangeRecorder {
  static readonly maxUntrackedBytes = 2 * 1024 * 1024;

  readonly #workTree: string;
  readonly #realRoot: string;
  readonly #root: string;
  #gitDir = "";
  readonly #snapshots: CodeSnapshot[] = [];
  readonly #redoStack: CodeSnapshotRedo[] = [];
  #undone: CodeSnapshotUndone | null = null;
  #next = -1;
  readonly #changes = new CodeSnapshotChanges();
  #commands = 0;
  #isCheck: boolean = false;
  #beforeCommands: (CodeSnapshotState & { began: number }) | undefined;
  #initialized: boolean = false;
  #disposed: boolean = false;
  #reverting: boolean = false;
  readonly #procs = new Set<Bun.Subprocess>();
  #workspaceObjects: string | undefined;
  readonly #trees: CodeSnapshotTrees;
  #seq = 0;
  #serial: Promise<unknown> = Promise.resolve();

  constructor(workTree: string, baseDir?: string) {
    this.#workTree = path.resolve(workTree);
    this.#realRoot = realOrResolved(this.#workTree);
    this.#root = baseDir ?? CodeSnapshotStore.defaultRoot();
    this.#trees = new CodeSnapshotTrees(this.#git, this.#workTree, () => this.#borrowed);
  }

  //? `.akan/` is ignored in an Akan workspace, but a plain folder keeps the running session's own record there.
  static #isRecord(file: string) {
    return /^\.(?:git|akan)(?:\/|$)/.test(file);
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
      if (CodeSnapshotStore.#isRecord(file)) continue;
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
    if (CodeSnapshotStore.#isRecord(relative)) return () => undefined;
    const began = this.#changes.next();
    const { content: from, mode, bytes } = this.#read(relative);
    if (bytes && !this.#changes.isLast(relative, from)) void this.#holdAsync(relative, bytes);
    return () => {
      const { content: to, mode: toMode } = this.#read(relative);
      if (to !== from) this.#changes.add({ file: relative, from, to, mode, toMode }, began);
    };
  }

  //? A tool may write over what a person saved since the checkpoint, and no tree has that. Security: a file git ignores
  //? may hold a key, so no copy is made of one here either.
  #holdAsync(file: string, bytes: Uint8Array<ArrayBuffer>): Promise<void> {
    if (bytes.length > CodeSnapshotStore.maxUntrackedBytes) return Promise.resolve();
    return this.#enqueue(async () => {
      const listed = await this.#git(["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", file]);
      if (listed.stdout) await this.#git(["hash-object", "-w", "--stdin"], { ...this.#borrowed, stdin: bytes });
    });
  }

  //? What anybody saves while a command runs cannot be told from the command's own work, so it counts as that.
  async watchCommand({ isCheck = false }: CodeCommandWatchOptions = {}): Promise<() => Promise<void>> {
    if (!this.#snapshots.length) return async () => undefined;
    this.#isCheck = isCheck && (this.#isCheck || !(this.#commands || this.#beforeCommands));
    this.#commands += 1;
    await this.#enqueue(async () => {
      if (this.#beforeCommands) return;
      const began = this.#changes.next();
      const state = await this.#stageCurrentTreeAsync();
      if (state) this.#beforeCommands = { ...state, began };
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
    const before = this.#beforeCommands;
    if (!now || !before) return;
    const changed = (await this.#trees.stepsAsync(before, now)) ?? [];
    const steps = this.#isCheck ? changed.filter((step) => this.#isFixed(step)) : changed;
    const made = steps.filter(({ from, to }) => !from && isHeldContent(to)).map(({ file }) => file);
    const brought = await this.#trees.broughtAsync(made, before, now);
    const held = steps.length ? await this.#trees.contentsAsync(before.tree) : new Map<string, { content: string }>();
    const noted = steps.map((step) => (brought.has(step.file) ? { ...step, from: leftOutContent } : step));
    this.#changes.addCommand(noted, before.began, held);
    this.#beforeCommands = { ...now, began: this.#changes.next() };
  }

  //? A check makes and deletes no other file, so what else differs after it is what a person saved meanwhile.
  #isFixed({ file, from, to }: CodeSnapshotChange): boolean {
    if (isGeneratedFile(file) || path.posix.basename(file) === "akan.baseline.json") return true;
    return isHeldContent(from) && isHeldContent(to) && this.#changes.isMade(file, from);
  }

  //? The id git gives the same bytes, without starting git: this runs before and after every edit.
  #read(file: string): { content: string; mode: string; bytes?: Uint8Array<ArrayBuffer> } {
    const algorithm = this.#snapshots[0]?.tree.length === 64 ? "sha256" : "sha1";
    const stat = CodeSnapshotUnheld.statOf(this.#realRoot, file);
    const mode = stat && stat.mode & 0o100 ? "100755" : "100644";
    if (!stat) return { content: "", mode };
    try {
      const bytes = readFileSync(path.join(this.#realRoot, file));
      const content = new Bun.CryptoHasher(algorithm).update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
      return { content, mode, bytes };
    } catch {
      return { content: leftOutContent, mode };
    }
  }

  captureAsync(label: string): Promise<CodeSnapshot | undefined> {
    return this.#enqueue(async () => {
      const mark = { began: this.#changes.next(), history: this.#changes.history };
      const state = await this.#stageCurrentTreeAsync();
      if (!state) return undefined;
      await this.#noteCommandsAsync(state);
      this.#redoStack.length = 0;
      this.#undone = null;
      this.#seq += 1;
      const snap: CodeSnapshot = {
        ...state,
        ...mark,
        id: `snap-${this.#seq}`,
        label: label.slice(0, 80),
        timestamp: Date.now(),
        behind: this.#next,
      };
      this.#next = this.#snapshots.push(snap) - 1;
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
      const index = this.#pickRevertTarget(checkpointId, all);
      const target = this.#snapshots[index];
      const now = target && (await this.#stageCurrentTreeAsync());
      if (!target || !now) return undefined;
      const goals = await this.#undoGoalsAsync(now, target, all);
      const { files, ...result } = await this.#applyAsync(goals);
      const history = this.#changes.history;
      for (const { file, checkpoint, goal, goalMode, way } of goals.entries) {
        if (!files.has(file)) continue;
        if (way === "checkpoint") this.#changes.goBackToMark(file, target, checkpoint);
        else this.#changes.goBackToTheirs(file, target, checkpoint, { content: goal, mode: goalMode });
      }
      this.#redoStack.push({ ...now, files, history, undone: this.#undone, next: this.#next });
      this.#undone = { index, kept: result.kept.length + result.putBack.length > 0 };
      this.#next = target.behind;
      return result;
    });
  }

  redoAsync(): Promise<CodeSnapshotRevertResult | undefined> {
    return this.#revert(async () => {
      const entry = this.#redoStack.at(-1);
      const now = entry && (await this.#stageCurrentTreeAsync());
      if (!entry || !now) return undefined;
      const entries = (await this.#trees.differencesAsync(now, entry, "redo")).map((step) =>
        CodeSnapshotPlan.entryOf(step, entry.files.get(step.file) === step.from),
      );
      //? What was in some file before the undo is not for the redo to lose, whoever wrote it.
      const theirs = await this.#trees.textsAsync(entry.tree);
      const goals = { now, target: entry, checkpointId: "redo", entries, theirs };
      const { files, ...result } = await this.#applyAsync(goals);
      this.#redoStack.pop();
      this.#undone = entry.undone;
      this.#next = entry.next;
      for (const file of files.keys()) this.#changes.goBackToHistory(file, entry.history);
      const isTouched = (file: string) => entry.files.has(file);
      return { ...result, kept: result.kept.filter(isTouched), leftOut: result.leftOut.filter(isTouched) };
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
      this.#next = -1;
      this.#redoStack.length = 0;
      this.#undone = null;
      this.#changes.clear();
    });
  }

  //? After an undo that left files alone, `all` takes those back too, and not one more prompt.
  #pickRevertTarget(checkpointId: string | undefined, all: boolean): number {
    if (checkpointId) return this.#snapshots.findIndex(({ id }) => id === checkpointId);
    return all && this.#undone?.kept ? this.#undone.index : this.#next;
  }

  async #undoGoalsAsync(now: CodeSnapshotState, target: CodeSnapshot, all: boolean): Promise<CodeSnapshotGoals> {
    const steps = await this.#trees.differencesAsync(now, target, target.id);
    const touched = this.#changes.since(target);
    //? What was in some file at the checkpoint is not for the undo to lose, also when the session made it before that.
    const theirs = all ? new Set<string>() : await this.#trees.textsAsync(target.tree);
    const earlier = this.#snapshots.slice(0, this.#snapshots.indexOf(target)).map(({ tree }) => tree);
    //? The agent may have taken its own change back: a text an earlier checkpoint has does not hold the undo of that up.
    const broughtBack = await this.#trees.textsInNoneAsync(this.#changes.broughtBackSince(target), earlier);
    const texts = { atCheckpoint: new Set(theirs), broughtBack };
    const differing = new Set(steps.map(({ file }) => file));
    //? One that is as it was at the checkpoint may have been a person's in between.
    const isUnheld = (file: string) => target.unheld.covers(file) || now.unheld.covers(file);
    const same = touched.filter((file) => !differing.has(file) && !isUnheld(file));
    const written = touched
      .filter((file) => isUnheld(file) && !target.unheld.isUnchanged(file))
      .filter((file) => this.#read(file).content !== this.#changes.firstSince(file, target)?.from);
    const held = await this.#trees.contentsAsync(now.tree);
    const unchanged = same.map((file) => {
      const { content = "", mode = "" } = held.get(file) ?? {};
      return { file, from: content, to: content, mode, toMode: mode };
    });
    const entries = [...steps, ...unchanged].map((step) => {
      const { file, from, to } = step;
      const origin = this.#changes.originOf(file, target, to, from, texts);
      const isOwn = all || (!!origin?.isReached && origin.content === to);
      const entry: CodeSnapshotEntry = { ...CodeSnapshotPlan.entryOf(step, isOwn), made: origin?.made };
      if (all) return entry;
      if (origin?.sources.length) Object.assign(entry, { sources: origin.sources, copies: origin.copies });
      for (const content of origin?.theirs ?? []) theirs.add(content);
      if (!origin?.isReached) theirs.add(from);
      if (isOwn || !origin?.isReached || origin.content === from || !isHeldContent(origin.content)) return entry;
      return { ...entry, goal: origin.content, goalMode: origin.mode, way: "theirs" as const };
    });
    const changing = entries.filter(({ file, way }) => differing.has(file) || way === "theirs");
    return { now, target, checkpointId: target.id, entries: changing, theirs, written };
  }

  async #planAsync({ now, target, checkpointId, entries, theirs, written = [] }: CodeSnapshotGoals) {
    const known = new Set([...entries.map(({ checkpoint }) => checkpoint).filter(isHeldContent), ...theirs]);
    const isMoved = (content: string) => known.has(content) || this.#changes.wasReplaced(content);
    const gone = entries.filter(
      ({ checkpoint, way, made = "" }) =>
        way !== "theirs" && !isHeldContent(checkpoint) && (!!checkpoint || !isMoved(made)),
    );
    const unsure = await this.#trees.unsureAsync(
      gone.map(({ file }) => file),
      now,
      target,
    );
    const held = entries.filter(({ file }) => !unsure.has(file));
    for (const file of await this.#trees.uncopiedAsync(held, checkpointId)) unsure.add(file);
    const sure = held.filter(({ file }) => !unsure.has(file));
    const contents = theirs.size ? await this.#trees.contentsAsync(now.tree) : new Map<string, { content: string }>();
    for (const { file } of sure) contents.delete(file);
    const elsewhere = new Set([...contents.values()].map(({ content }) => content));
    const changed = [...unsure].filter((file) => !target.unheld.isUnchanged(file));
    const leftOut = new Set([...changed, ...target.unheld.changedUntil(now.unheld), ...written]);
    for (const { file } of sure) leftOut.delete(file);
    return { plan: new CodeSnapshotPlan(sure, { theirs, elsewhere }), leftOut: [...leftOut] };
  }

  async #applyAsync(goals: CodeSnapshotGoals) {
    const { target, checkpointId } = goals;
    const { plan, leftOut } = await this.#planAsync(goals);
    const moving = plan.moving;
    await this.#trees.writeAsync(moving.map(({ file, goal, goalMode }) => ({ file, content: goal, mode: goalMode })));
    let left = await this.#leftAsync(target);
    //? What could not be put in its place is still where the session had moved it, or it would be nowhere.
    const lost = left ? plan.lastCopies(({ file, checkpoint }) => left?.get(file) ?? checkpoint) : [];
    if (lost.length) {
      await this.#trees.writeAsync(lost.map(({ file, now, nowMode }) => ({ file, content: now, mode: nowMode })));
      lost.forEach(CodeSnapshotPlan.keep);
      left = await this.#leftAsync(target);
    }
    const isDone = ({ file, goal, checkpoint }: CodeSnapshotEntry) =>
      !!left && (goal === checkpoint ? !left.has(file) : left.get(file) === goal);
    const done = plan.moving.filter(isDone);
    const doneFiles = (isWanted: (entry: CodeSnapshotEntry) => boolean) =>
      done.filter(isWanted).map(({ file }) => file);
    return {
      checkpointId,
      restored: doneFiles(({ way, goal }) => way === "checkpoint" && !!goal),
      deleted: doneFiles(({ goal }) => !goal),
      putBack: doneFiles(({ way }) => way === "theirs"),
      leftOut,
      failed: plan.moving.filter((entry) => !isDone(entry)).map(({ file }) => file),
      kept: plan.filesOf("kept"),
      files: new Map(done.map(({ file, goal }) => [file, goal])),
    };
  }

  async #leftAsync(target: CodeSnapshotState): Promise<Map<string, string> | undefined> {
    const after = await this.#stageCurrentTreeAsync();
    const steps = after && (await this.#trees.stepsAsync(after, target));
    return steps && new Map(steps.map(({ file, from }) => [file, from]));
  }
}
