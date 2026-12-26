export interface AddedLines {
  /** Lines the change wrote. */
  fresh: number[];
  /** Lines it took out elsewhere, or from another place in the file. */
  moved: number[];
}

/** The lines a change adds to each file, those it only moved apart. */
export class ChangedLines {
  static async between(root: string, base: string, head: string) {
    const args = ["-c", "core.quotepath=off", "diff", "--unified=0", "--no-color", "--no-ext-diff", "-M", base, head];
    const proc = Bun.spawn(["git", ...args, "--", "pkgs"], { cwd: root, stdout: "pipe", stderr: "inherit" });
    const [text, exitCode] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
    if (exitCode !== 0) throw new Error(`git diff ${base} ${head} exited with ${exitCode}`);
    return ChangedLines.in(text);
  }

  static in(diff: string) {
    const removed = new Map<string, number>();
    const added: { file: string; line: number; text: string }[] = [];
    let file = "";
    let line = 0;
    let left = 0;
    for (const row of diff.split("\n")) {
      if (left > 0 && (row.startsWith("+") || row.startsWith("-") || row.startsWith("\\"))) {
        if (row.startsWith("\\")) continue;
        left--;
        const text = ChangedLines.#shapeOf(row.slice(1));
        if (row.startsWith("+")) added.push({ file, line: line++, text });
        else if (text) removed.set(text, (removed.get(text) ?? 0) + 1);
        continue;
      }
      if (row.startsWith("+++ ")) file = row.slice("+++ b/".length).replace(/\t$/, "");
      const [, minus = "1", start = "0", plus = "1"] = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(row) ?? [];
      if (!row.startsWith("@@ ")) continue;
      line = Number(start);
      left = Number(minus) + Number(plus);
    }
    const files = new Map<string, AddedLines>();
    for (const { file: addedTo, line: number, text } of added) {
      const lines = files.get(addedTo) ?? { fresh: [], moved: [] };
      files.set(addedTo, lines);
      const copies = removed.get(text) ?? 0;
      if (copies) removed.set(text, copies - 1);
      (copies ? lines.moved : lines.fresh).push(number);
    }
    return files;
  }

  //? What a move changes about a line without touching what it does: its indent, whether others see it, and whether it
  //? is reached as `this.#name`, `Other.name` or `name`.
  static #shapeOf(text: string) {
    return text
      .replace(/\b(export|default|public|private|protected|static|readonly|override|async|const|function|get)\b/g, "")
      .replace(/\b(?:this|[A-Z]\w*)\??\.#?(?=\w)/g, "")
      .replace(/[\s#,;]/g, "");
  }
}
