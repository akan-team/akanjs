import { existsSync, readdirSync, rmSync, statSync, utimesSync } from "node:fs";
import path from "node:path";
import { type CodeSnapshotChange, isHeldContent, leftOutContent } from "./CodeSnapshotChanges";
import type { CodeSnapshotEntry } from "./CodeSnapshotPlan";
import type { CodeSnapshotGit, CodeSnapshotGitRun } from "./CodeSnapshotSeed";
import { CodeSnapshotUnheld } from "./CodeSnapshotUnheld";

export interface CodeSnapshotState {
  tree: string;
  seenAt: number;
  unheld: CodeSnapshotUnheld;
}

//? A file system stamps a new file with a clock that runs a few milliseconds behind.
const clockLagMs = 50;

/** What the store's trees hold, how two of them differ, and how the workspace gets back what one holds. */
export class CodeSnapshotTrees {
  readonly #git: CodeSnapshotGit;
  readonly #workTree: string;
  readonly #borrowed: () => CodeSnapshotGitRun;
  readonly #openedMs = Date.now();

  constructor(git: CodeSnapshotGit, workTree: string, borrowed: () => CodeSnapshotGitRun) {
    this.#git = git;
    this.#workTree = workTree;
    this.#borrowed = borrowed;
  }

  //? git on Windows has no file ids, so two files of one size and second can change places unseen. It reads a file that is
  //? not older than the index, and with this that is every file written since the session began.
  #backdate(indexFile: string) {
    try {
      const { atimeMs, mtimeMs } = statSync(indexFile);
      if (mtimeMs > this.#openedMs) utimesSync(indexFile, atimeMs / 1000, this.#openedMs / 1000);
    } catch {
      // Another program holds it: git then compares by size and time alone.
    }
  }

  //? An entry `git add` could not renew still has the content git read before, which is not what the file holds.
  async renewIndexAsync(indexFile: string): Promise<boolean> {
    if (!existsSync(indexFile)) return true;
    if (process.platform === "win32") this.#backdate(indexFile);
    if ((await this.#git(["add", "--update", "--ignore-errors"])).ok) return true;
    const stale = await this.#git(["diff-files", "-z", "--name-only"]);
    if (!stale.ok) return false;
    return (await this.#git(["update-index", "-z", "--force-remove", "--stdin"], { stdin: stale.stdout })).ok;
  }

  async contentsAsync(tree: string): Promise<Map<string, { content: string; mode: string }>> {
    const listed = await this.#git(["ls-tree", "-r", "-z", tree]);
    const contents = new Map<string, { content: string; mode: string }>();
    for (const line of listed.stdout.split("\0")) {
      const at = line.indexOf("\t");
      const [mode = "", , content = ""] = line.slice(0, at).split(" ");
      if (at > 0) contents.set(line.slice(at + 1), { content, mode });
    }
    return contents;
  }

  async textsAsync(tree: string): Promise<Set<string>> {
    return new Set([...(await this.contentsAsync(tree)).values()].map(({ content }) => content));
  }

  /** Those of the texts that none of the trees has. */
  async textsInNoneAsync(texts: Set<string>, trees: string[]): Promise<Set<string>> {
    if (!texts.size || !trees.length) return texts;
    const stdin = trees.map((tree) => `${tree}\n`).join("");
    //? `print`: a file nobody changed is in the workspace's git alone, and git stops at one that is missing here.
    const listed = await this.#git(["rev-list", "--objects", "--missing=print", "--stdin"], { stdin });
    const held = new Set(listed.stdout.split("\n").map((line) => line.replace(/^\?| .*$/g, "")));
    return new Set([...texts].filter((text) => !held.has(text)));
  }

  async differencesAsync(from: CodeSnapshotState, to: CodeSnapshotState, checkpointId: string) {
    const steps = await this.stepsAsync(from, to);
    if (!steps) throw new Error(`The checkpoint ${checkpointId} cannot be read. No file was changed.`);
    return steps;
  }

  async stepsAsync(from: CodeSnapshotState, to: CodeSnapshotState): Promise<CodeSnapshotChange[] | undefined> {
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
      const [mode = "", toMode = "", before = "", after = ""] = (fields[at] ?? "").replace(":", "").split(" ");
      const file = fields[at + 1] ?? "";
      steps.push({ file, from: contentIn(from, file, before), to: contentIn(to, file, after), mode, toMode });
    }
    return steps;
  }

  //? A file of no checkpoint keeps the time it was made when it is moved, so its new name does not make it new.
  async unsureAsync(files: string[], now: CodeSnapshotState, target: CodeSnapshotState): Promise<Set<string>> {
    const unsure = new Set(files.filter((file) => target.unheld.covers(file)));
    const older = files.filter((file) => {
      const made = CodeSnapshotUnheld.statOf(this.#workTree, file)?.birthtimeMs;
      return !unsure.has(file) && !!made && made < target.seenAt - clockLagMs;
    });
    if (!older.length) return unsure;
    const args = ["diff-tree", "-r", "-z", "-C", "--diff-filter=CR", "--name-status", target.tree, now.tree];
    const moved = await this.#git(args, this.#borrowed());
    const held = new Set(moved.ok ? moved.stdout.split("\0").filter((_, idx) => idx % 3 === 2) : []);
    for (const file of older) if (!held.has(file)) unsure.add(file);
    return unsure;
  }

  //? Not made by the command but moved here, from a place of which there is no copy: outside, too large or ignored.
  async broughtAsync(files: string[], before: CodeSnapshotState, now: CodeSnapshotState): Promise<Set<string>> {
    const brought = await this.unsureAsync(files, now, before);
    const sizes = before.unheld.sizesGone();
    if (sizes.size)
      for (const file of files)
        if (sizes.has(CodeSnapshotUnheld.statOf(this.#workTree, file)?.size ?? -1)) brought.add(file);
    return brought;
  }

  /** The files whose earlier version nobody has a copy of. One missing from the checkpoint itself stops the undo. */
  async uncopiedAsync(entries: CodeSnapshotEntry[], checkpointId: string): Promise<string[]> {
    const wanted = entries.filter(({ way, goal }) => way !== "kept" && isHeldContent(goal));
    const stdin = wanted.map(({ goal }) => `${goal}\n`).join("");
    const types = await this.#git(["cat-file", "--batch-check=%(objecttype)"], { ...this.#borrowed(), stdin });
    const typeOf = types.stdout.split("\n");
    const missing = wanted.filter((_, idx) => typeOf[idx] !== "blob");
    const lost = missing.filter(({ way }) => way === "checkpoint");
    if (lost.length)
      throw new Error(
        `git no longer has ${lost.length} of the files of ${checkpointId}, ${lost[0]?.file} among them. No file was changed.`,
      );
    return missing.map(({ file }) => file);
  }

  async writeAsync(files: { file: string; content: string; mode: string }[]) {
    for (const { file, content } of files) {
      if (content) continue;
      try {
        rmSync(path.join(this.#workTree, file), { force: true });
      } catch {
        // The comparison afterwards names it.
      }
    }
    const held = files.filter(({ file, content }) => content && !this.#isBlocked(file));
    const batchSize = 200;
    for (let i = 0; i < held.length; i += batchSize) {
      const batch = held.slice(i, i + batchSize);
      const lines = batch.map(({ file, content, mode }) => `${mode} ${content}\t${file}\0`);
      await this.#git(["update-index", "-z", "--index-info"], { stdin: lines.join("") });
      const names = batch.map(({ file }) => `${file}\0`).join("");
      await this.#git(["checkout-index", "-z", "--force", "--stdin"], { ...this.#borrowed(), stdin: names });
    }
  }

  //? git removes what stands in its way: a folder with all that is in it, or a file where a folder belongs.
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
