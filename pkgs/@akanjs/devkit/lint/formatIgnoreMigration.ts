export interface FormatIgnoreNote {
  line: number;
  why: "format-range" | "format-file";
}

export interface FormatIgnoreRewrite {
  text: string;
  converted: number;
  left: FormatIgnoreNote[];
}

//* `bun fmt` leaves the statement under `// prettier-ignore` as written. The comment holds those words alone, so a
//* Biome comment's reason moves to the line above it. Class order was a lint rule under Biome and is formatting now.
export class FormatIgnoreMigration {
  static readonly #category = "(?:format|lint/nursery/useSortedClasses)";
  static readonly #comment = new RegExp(
    `^(\\s*)(//|\\{/\\*|/\\*)\\s*biome-ignore(-all|-start)?\\s+${FormatIgnoreMigration.#category}\\s*:\\s*(.*?)\\s*(?:\\*/\\}?)?\\s*$`,
  );

  static rewrite(source: string): FormatIgnoreRewrite {
    const left: FormatIgnoreNote[] = [];
    const lines: string[] = [];
    let converted = 0;
    for (const text of source.split("\n")) {
      const [, indent = "", opener, scope, reason = ""] = text.match(FormatIgnoreMigration.#comment) ?? [];
      if (!opener) {
        lines.push(text);
        continue;
      }
      if (scope) {
        lines.push(text);
        left.push({ line: lines.length, why: scope === "-all" ? "format-file" : "format-range" });
        continue;
      }
      converted += 1;
      const comment = (body: string) => (opener === "{/*" ? `${indent}{/* ${body} */}` : `${indent}// ${body}`);
      lines.push(...(reason ? [comment(reason)] : []), comment("prettier-ignore"));
    }
    return { text: lines.join("\n"), converted, left };
  }
}
