export interface PastedClipboard {
  types: readonly string[];
  html: string;
  text: string;
}

//? Notion's clipboard carries Markdown as text/plain, which keeps to-dos, code languages and tables its HTML loses.
export class NotionClipboard {
  static readonly #customType = /^text\/_notion-/i;
  static readonly #htmlMarkers: readonly RegExp[] = [/<!--\s*notionvc:/i, /\bclass="[^"]*\bnotion-[\w-]+/i];
  static readonly #block =
    /^(?:#{1,6}[ \t]|[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]|[ \t]*(?:```|~~~)|>[ \t]?|[ \t]*\|.*\|[ \t]*$|[ \t]*!\[[^\]]*\]\()/;
  static readonly #fence = /^[ \t]*(?:```|~~~)/;

  static isNotion({ types, html }: Pick<PastedClipboard, "types" | "html">) {
    return (
      types.some((type) => NotionClipboard.#customType.test(type)) ||
      NotionClipboard.#htmlMarkers.some((marker) => marker.test(html))
    );
  }

  static markdownOf(clipboard: PastedClipboard): string | null {
    if (!clipboard.text.trim() || !NotionClipboard.isNotion(clipboard)) return null;
    const lines = clipboard.text.replace(/\r\n?/g, "\n").split("\n");
    const markdown = /<table[\s>]/i.test(clipboard.html) ? NotionClipboard.#withTables(lines) : lines;
    return markdown.some((line) => NotionClipboard.#block.test(line)) ? markdown.join("\n") : null;
  }

  static #withTables(lines: readonly string[]) {
    const out: string[] = [];
    let isFenced = false;
    for (let at = 0; at < lines.length;) {
      const line = lines[at] ?? "";
      if (NotionClipboard.#fence.test(line)) isFenced = !isFenced;
      const width = isFenced ? 0 : NotionClipboard.#cellsOf(line).length;
      let end = at;
      while (width >= 2 && NotionClipboard.#cellsOf(lines[end + 1] ?? "").length === width) end += 1;
      if (end > at) out.push("", ...NotionClipboard.#tableOf(lines.slice(at, end + 1)), "");
      else out.push(line);
      at = end + 1;
    }
    return out;
  }

  static #cellsOf(line: string) {
    return line.includes("\t") ? line.split("\t") : [];
  }

  static #tableOf(rows: readonly string[]) {
    const [head = [], ...body] = rows.map(NotionClipboard.#cellsOf);
    return [head, head.map(() => "---"), ...body].map(
      (cells) => `| ${cells.map((cell) => cell.trim().replace(/\|/g, "\\|")).join(" | ")} |`,
    );
  }
}
