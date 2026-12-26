import { type CodeSnapshotChange, type CodeSnapshotText, isHeldContent } from "./CodeSnapshotChanges";

export interface CodeSnapshotEntry {
  file: string;
  now: string;
  nowMode: string;
  checkpoint: string;
  /** What the file is to hold, of the checkpoint, of what somebody else left there, or still. */
  goal: string;
  goalMode: string;
  way: "checkpoint" | "theirs" | "kept";
  /** What it held first, when the session made it. */
  made?: string;
  /** Texts that must be in some file, and of which it may hold what is left. */
  sources?: string[];
  /** Those of them it once held as they were. */
  copies?: CodeSnapshotText[];
}

/** What an undo or a redo is to do with each file, so that nothing a person wrote is in no file after it. */
export class CodeSnapshotPlan {
  readonly entries: CodeSnapshotEntry[];
  readonly #theirs: Set<string>;
  readonly #elsewhere: Set<string>;

  constructor(entries: CodeSnapshotEntry[], { theirs, elsewhere }: { theirs: Set<string>; elsewhere: Set<string> }) {
    this.entries = entries;
    this.#theirs = theirs;
    this.#elsewhere = elsewhere;
    this.#settle();
  }

  //? A file that stays may have been to hold what another one then has to keep.
  #settle() {
    const last = this.lastCopies(({ goal }) => goal);
    if (!last.length) return;
    const there = this.#textsOf(({ goal }) => goal);
    for (const entry of last) this.#save(entry, there);
    this.#settle();
  }

  //? Better than what is left of a text is the text, where the session had once brought it.
  #save(entry: CodeSnapshotEntry, there: Set<string>) {
    const copy = entry.copies?.findLast(({ content }) => !there.has(content));
    entry.copies = undefined;
    if (!copy || this.#isLast(entry.now, there)) return CodeSnapshotPlan.keep(entry);
    entry.goal = copy.content;
    entry.goalMode = copy.mode;
    entry.way = "theirs";
  }

  #isLast(content: string, there: Set<string>): boolean {
    return isHeldContent(content) && this.#theirs.has(content) && !there.has(content);
  }

  #textsOf(contentOf: (entry: CodeSnapshotEntry) => string): Set<string> {
    return new Set([...this.#elsewhere, ...this.entries.map(contentOf)]);
  }

  get moving(): CodeSnapshotEntry[] {
    return this.entries.filter(({ way }) => way !== "kept");
  }

  filesOf(way: CodeSnapshotEntry["way"]): string[] {
    return this.entries.filter((entry) => entry.way === way).map(({ file }) => file);
  }

  /** The files that lose what a person wrote, when no file has it by now or would have it. */
  lastCopies(contentOf: (entry: CodeSnapshotEntry) => string): CodeSnapshotEntry[] {
    const there = this.#textsOf(contentOf);
    const isLeft = ({ now, sources = [] }: CodeSnapshotEntry) =>
      this.#isLast(now, there) || (!!now && !sources.every((content) => there.has(content)));
    return this.moving.filter((entry) => entry.now !== entry.checkpoint && isLeft(entry));
  }

  static entryOf({ file, from, to, mode, toMode }: CodeSnapshotChange, isOwn: boolean): CodeSnapshotEntry {
    const entry = { file, now: from, nowMode: mode, checkpoint: to };
    if (isOwn) return { ...entry, goal: to, goalMode: toMode, way: "checkpoint" };
    return { ...entry, goal: from, goalMode: mode, way: "kept" };
  }

  static keep(entry: CodeSnapshotEntry) {
    entry.goal = entry.now;
    entry.goalMode = entry.nowMode;
    entry.way = "kept";
  }
}
