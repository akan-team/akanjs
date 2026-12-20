export interface FormatIgnoreNote {
  line: number;
  why: "format-range" | "format-file";
}

export interface FormatIgnoreRewrite {
  text: string;
  converted: number;
  left: FormatIgnoreNote[];
  listed: boolean;
}

//* `bun fmt` leaves the statement under `// prettier-ignore` as written. The comment holds those words alone, so a
//* Biome comment's reason moves to the line above it. Class order was a lint rule under Biome and is formatting now.
export class FormatIgnoreMigration {
  static readonly #category = "(format|lint/nursery/useSortedClasses)";
  static readonly #comment = new RegExp(
    `^(\\s*)(//|\\{/\\*|/\\*)\\s*biome-ignore(-all|-start)?\\s+${FormatIgnoreMigration.#category}\\s*:\\s*(.*?)\\s*(?:\\*/\\}?)?\\s*$`,
  );

  //? Class order alone turned off is not a file left as written: listing it would stop its layout as well.
  static ignoresFile(source: string) {
    return source.split("\n").some((text) => {
      const [, , , scope, category] = text.match(FormatIgnoreMigration.#comment) ?? [];
      return scope === "-all" && category === "format";
    });
  }

  //? An `ignorePatterns` entry is a glob: a route folder such as `[id]` would read as a character class.
  static patternOf(file: string) {
    return file.replace(/[[\]{}*?!#\\]/g, "\\$&");
  }

  static rewrite(source: string, { listed = false }: { listed?: boolean } = {}): FormatIgnoreRewrite {
    const left: FormatIgnoreNote[] = [];
    const lines: string[] = [];
    let converted = 0;
    let replaced = false;
    for (const text of source.split("\n")) {
      const [, indent = "", opener, scope, category, reason = ""] = text.match(FormatIgnoreMigration.#comment) ?? [];
      if (!opener) {
        lines.push(text);
        continue;
      }
      const comment = (body: string) => (opener === "{/*" ? `${indent}{/* ${body} */}` : `${indent}// ${body}`);
      if (scope === "-all" && category === "format" && listed) {
        if (reason) lines.push(comment(reason));
        replaced = true;
        continue;
      }
      if (scope) {
        lines.push(text);
        left.push({ line: lines.length, why: scope === "-all" ? "format-file" : "format-range" });
        continue;
      }
      converted += 1;
      lines.push(...(reason ? [comment(reason)] : []), comment("prettier-ignore"));
    }
    return { text: lines.join("\n"), converted, left, listed: replaced };
  }
}
