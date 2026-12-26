import { existsSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

/** Files and folders as they were before a command writes them, for when it fails or is stopped halfway. */
export class FileJournal {
  readonly #texts = new Map<string, string>();
  readonly #absent: string[] = [];
  readonly #absentParents = new Set<string>();
  #closed = false;

  /** `paths` are absolute; what is there already has to be a file. */
  constructor(paths: string[]) {
    for (const target of paths) {
      if (existsSync(target)) {
        this.#texts.set(target, readFileSync(target, "utf8"));
        continue;
      }
      this.#absent.push(target);
      for (let dir = path.dirname(target); !existsSync(dir); dir = path.dirname(dir)) this.#absentParents.add(dir);
    }
  }

  /** The command is through: what it wrote stays. */
  close() {
    this.#closed = true;
  }

  //? Without an await: nothing the stopped command still has under way can write between this and the exit.
  restore() {
    if (this.#closed) return;
    this.#closed = true;
    for (const [file, text] of this.#texts) writeFileSync(file, text);
    for (const target of this.#absent) rmSync(target, { recursive: true, force: true });
    for (const dir of [...this.#absentParents].sort((a, b) => b.length - a.length)) FileJournal.#removeEmpty(dir);
  }

  static #removeEmpty(dir: string) {
    try {
      rmdirSync(dir);
    } catch {
      // Never made, or somebody else has put a file there.
    }
  }
}
