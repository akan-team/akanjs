import { GitStatus } from "@akanjs/devkit/workspace/gitStatus";

export class CodeTuiFiles {
  static readonly limit = 8;

  readonly #root: string;
  readonly #frecency = new Map<string, number>();
  #all: string[] = [];
  #loaded = false;

  constructor(root: string) {
    this.#root = root;
  }

  get ready() {
    return this.#loaded;
  }

  async load() {
    this.#all = await CodeTuiFiles.#list(this.#root);
    this.#loaded = true;
  }

  touch(file: string) {
    this.#frecency.set(file, (this.#frecency.get(file) ?? 0) + 1);
  }

  match(rawQuery: string, limit = CodeTuiFiles.limit) {
    const [pathPart = ""] = rawQuery.split("#", 1);
    const needle = pathPart.toLowerCase();
    if (!needle) {
      return [...this.#all].sort((a, b) => (this.#frecency.get(b) ?? 0) - (this.#frecency.get(a) ?? 0)).slice(0, limit);
    }
    const scored: { file: string; score: number }[] = [];
    for (const file of this.#all) {
      const score = CodeTuiFiles.#score(file, needle, this.#frecency.get(file) ?? 0);
      if (score >= 0) scored.push({ file, score });
    }
    return scored
      .sort((a, b) => b.score - a.score || a.file.length - b.file.length)
      .slice(0, limit)
      .map((entry) => entry.file);
  }

  static #score(file: string, needle: string, freq: number): number {
    const lower = file.toLowerCase();
    const base = lower.slice(lower.lastIndexOf("/") + 1);
    if (base.startsWith(needle)) return 300 + freq * 10 - file.length * 0.01;
    if (lower.includes(needle)) return 200 + freq * 10 - file.length * 0.01;
    let qi = 0;
    let gaps = 0;
    for (let i = 0; i < lower.length && qi < needle.length; i += 1) {
      if (lower[i] === needle[qi]) qi += 1;
      else if (qi > 0) gaps += 1;
    }
    if (qi !== needle.length) return -1;
    return Math.max(1, 100 - gaps + freq * 5);
  }

  static async #list(root: string) {
    try {
      const proc = Bun.spawn(GitStatus.argv(["ls-files", "--cached", "--others", "--exclude-standard"]), {
        cwd: root,
        stdout: "pipe",
        stderr: "ignore",
      });
      const text = await new Response(proc.stdout).text();
      if ((await proc.exited) !== 0) return [];
      return text.split("\n").filter((line) => !!line.trim());
    } catch {
      return [];
    }
  }
}
