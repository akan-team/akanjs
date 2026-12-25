export interface CodeSnapshotChange {
  file: string;
  /** git's id of the content before and after; empty for a file that is not there. */
  from: string;
  to: string;
  /** git's mode of the file before and after. */
  mode: string;
  toMode: string;
}

/** In place of the id of a file that is there, and in no tree. */
export const leftOutContent = "left out";

export const isHeldContent = (content: string) => !!content && content !== leftOutContent;

interface CodeSnapshotStep extends CodeSnapshotChange {
  began: number;
  previous: CodeSnapshotStep | undefined;
  /** An undo put back what somebody else had left there. */
  isTheirs?: boolean;
  /** When what it brought here had last been somebody else's. */
  metAt?: number;
  /** The texts taken from their files of which it may hold what is left. */
  sources: ReadonlySet<string>;
}

export type CodeSnapshotHistory = ReadonlyMap<string, CodeSnapshotStep>;

export interface CodeSnapshotMark {
  began: number;
  history: CodeSnapshotHistory;
}

export interface CodeSnapshotText {
  content: string;
  mode: string;
}

interface CodeSnapshotTexts {
  atCheckpoint: ReadonlySet<string>;
  /** Texts the session brought back, and that no earlier checkpoint has. */
  broughtBack: ReadonlySet<string>;
}

interface CodeSnapshotOrigin {
  /** What the session's last steps in a row began with: the checkpoint's content, or what somebody else left there. */
  content: string;
  mode: string;
  /** Whether those steps lead to what the file holds now. */
  isReached: boolean;
  /** Everything somebody else left there, or the session brought there from somebody else's file. */
  theirs: string[];
  /** What the file held first, when the session made it. */
  made: string | undefined;
  /** The texts of somebody else's that the session brought here, as they were. */
  copies: CodeSnapshotText[];
  /** Texts of somebody else's or of the checkpoint, taken from their files, of which this one may hold what is left. */
  sources: string[];
}

/** For each file the session's own steps, and which of them an undo has taken back. */
export class CodeSnapshotChanges {
  readonly #last = new Map<string, CodeSnapshotStep>();
  /** Every text the session found and had not made, wherever it comes up again: `git stash pop` brings one back. */
  readonly #met = new Map<string, number>();
  /** Of those it then took from a file: when that had last been somebody else's. */
  readonly #taken = new Map<string, number>();
  /** What was in a file before a step: the store has it, so a file made of it was not brought from elsewhere. */
  readonly #replaced = new Set<string>();
  #moment = 0;

  //? Not a clock: two reads of one within a millisecond are the same.
  next(): number {
    this.#moment += 1;
    return this.#moment;
  }

  get history(): CodeSnapshotHistory {
    return new Map(this.#last);
  }

  add(change: CodeSnapshotChange, began: number) {
    this.#meet(change.file, change.from, began);
    this.#take([change]);
    this.#add(change, began, new Set());
  }

  //? A command may move a file and change it at once. Then nothing tells which of the files it made has the text.
  addCommand(steps: CodeSnapshotChange[], began: number, before: ReadonlyMap<string, { content: string }>) {
    for (const [file, { content }] of before) this.#meet(file, content, began);
    this.#take(steps);
    const held = new Set(steps.map(({ to }) => to));
    const moved = new Map<string, Set<string>>();
    const lost = new Set<string>();
    for (const { file, from, to } of steps) {
      if (to || !isHeldContent(from)) continue;
      const sources = this.#sourcesOf(file, from);
      moved.set(from, new Set([...(moved.get(from) ?? []), ...sources]));
      if (!held.has(from)) for (const source of sources) lost.add(source);
    }
    for (const step of steps) this.#add(step, began, moved.get(step.to) ?? (step.from ? new Set() : lost));
  }

  wasReplaced(content: string): boolean {
    return this.#replaced.has(content);
  }

  #add(change: CodeSnapshotChange, began: number, sources: ReadonlySet<string>) {
    if (isHeldContent(change.from)) this.#replaced.add(change.from);
    const metAt = isHeldContent(change.to) ? this.#met.get(change.to) : undefined;
    this.#last.set(change.file, { ...change, began, previous: this.#last.get(change.file), metAt, sources });
  }

  #meet(file: string, content: string, began: number) {
    const last = this.#last.get(file);
    const metAt = last?.to === content && !last.isTheirs ? last.metAt : began;
    if (metAt && isHeldContent(content)) this.#met.set(content, Math.max(metAt, this.#met.get(content) ?? 0));
  }

  #take(steps: CodeSnapshotChange[]) {
    for (const { to } of steps) this.#taken.delete(to);
    for (const { file, from } of steps) {
      const metAt = this.#met.get(from);
      if (metAt && !this.isMade(file, from)) this.#taken.set(from, metAt);
    }
  }

  #sourcesOf(file: string, content: string): Set<string> {
    const sources = new Set([content]);
    if (!this.isMade(file, content)) return sources;
    let next = content;
    for (let step = this.#last.get(file); next && step?.to === next; step = step.previous) {
      for (const source of CodeSnapshotChanges.#madeOf(step)) sources.add(source);
      next = step.from;
    }
    return isHeldContent(next) ? sources.add(next) : sources;
  }

  static #madeOf({ to, metAt, sources }: CodeSnapshotStep): string[] {
    return metAt ? [...sources, to] : [...sources];
  }

  clear() {
    this.#last.clear();
    this.#met.clear();
    this.#taken.clear();
    this.#replaced.clear();
  }

  isLast(file: string, content: string): boolean {
    return this.#last.get(file)?.to === content;
  }

  isMade(file: string, content: string): boolean {
    const last = this.#last.get(file);
    return last?.to === content && !last.isTheirs && !last.metAt;
  }

  since({ history }: CodeSnapshotMark): string[] {
    const files = new Set([...this.#last.keys(), ...history.keys()]);
    return [...files].filter((file) => this.#last.get(file) !== history.get(file));
  }

  firstSince(file: string, mark: CodeSnapshotMark): CodeSnapshotChange | undefined {
    return this.#between(file, mark).steps[0];
  }

  goBackToMark(file: string, mark: CodeSnapshotMark, checkpoint: string) {
    this.#goBackTo(file, this.#sinceContent(file, mark, checkpoint).start);
  }

  goBackToHistory(file: string, history: CodeSnapshotHistory) {
    this.#goBackTo(file, history.get(file));
  }

  goBackToTheirs(file: string, mark: CodeSnapshotMark, checkpoint: string, theirs: CodeSnapshotText) {
    this.goBackToMark(file, mark, checkpoint);
    const { content, mode } = theirs;
    const previous = this.#last.get(file);
    this.#last.set(file, {
      file,
      from: content,
      to: content,
      mode,
      toMode: mode,
      began: this.next(),
      previous,
      isTheirs: true,
      sources: new Set(),
    });
  }

  #goBackTo(file: string, step: CodeSnapshotStep | undefined) {
    if (step) this.#last.set(file, step);
    else this.#last.delete(file);
  }

  /** Texts of somebody else's that were in no file at the mark, and that the session has brought back since. */
  broughtBackSince(mark: CodeSnapshotMark): Set<string> {
    const steps = this.since(mark).flatMap((file) => this.#between(file, mark).steps);
    return new Set(steps.filter(({ metAt }) => metAt && metAt < mark.began).map(({ to }) => to));
  }

  //? What anybody else does breaks the chain of the session's own steps, and the steps after it begin with that.
  originOf(
    file: string,
    mark: CodeSnapshotMark,
    checkpoint: string,
    now: string,
    { atCheckpoint, broughtBack }: CodeSnapshotTexts,
  ): CodeSnapshotOrigin | undefined {
    const { steps, takenBack } = this.#sinceContent(file, mark, checkpoint);
    if (!steps.length && !takenBack.length) return undefined;
    const theirs: string[] = [];
    let content = checkpoint;
    let mode = "";
    let sources = new Set<string>();
    let copies: CodeSnapshotText[] = [];
    let reached = new Set([checkpoint, ...takenBack.flatMap(({ from, to }) => [from, to])]);
    for (const step of steps) {
      if (step.isTheirs || !reached.has(step.from)) {
        //? Of what was there before there may be no copy, and then it is what the file held right after.
        const isKnown = step.from !== leftOutContent;
        content = isKnown ? step.from : step.to;
        mode = isKnown ? step.mode : step.toMode;
        theirs.push(content);
        reached = new Set([content]);
        sources = new Set();
        copies = [];
      }
      for (const source of CodeSnapshotChanges.#madeOf(step)) sources.add(source);
      if (step.metAt && (step.metAt >= mark.began || !checkpoint || broughtBack.has(step.to))) {
        theirs.push(step.to);
        copies.push({ content: step.to, mode: step.toMode });
      }
      reached.add(step.to);
    }
    const made = steps.find(({ from }) => !from)?.to;
    //? What the person replaced or deleted themselves is missed by nobody, nor what was gone at the checkpoint already.
    const isMissed = (source: string) => {
      const metAt = this.#taken.get(source);
      return atCheckpoint.has(source) || (!!metAt && (metAt >= mark.began || broughtBack.has(source)));
    };
    const missed = [...sources].filter(isMissed);
    return { content, mode, theirs, isReached: reached.has(now), made, copies, sources: missed };
  }

  //? A step that began before the checkpoint may have ended before the file was read for it, and is then part of it.
  #sinceContent(file: string, mark: CodeSnapshotMark, checkpoint: string) {
    const { steps, takenBack } = this.#between(file, mark);
    const last = steps.findLastIndex(({ began, to }) => began < mark.began && to === checkpoint);
    return { steps: steps.slice(last + 1), takenBack, start: steps[last] ?? mark.history.get(file) };
  }

  //? The checkpoint may lie behind an undo: then some steps lead away from it, back to where the two ways part.
  #between(file: string, { history }: CodeSnapshotMark) {
    const before = CodeSnapshotChanges.#stepsTo(history.get(file));
    const steps = CodeSnapshotChanges.#stepsTo(this.#last.get(file));
    const shared = new Set(before);
    const parts = steps.findLastIndex((step) => shared.has(step));
    const last = steps[parts];
    return { steps: steps.slice(parts + 1), takenBack: last ? before.slice(before.indexOf(last) + 1) : before };
  }

  static #stepsTo(last: CodeSnapshotStep | undefined): CodeSnapshotStep[] {
    const steps: CodeSnapshotStep[] = [];
    for (let step = last; step; step = step.previous) steps.push(step);
    return steps.reverse();
  }
}
