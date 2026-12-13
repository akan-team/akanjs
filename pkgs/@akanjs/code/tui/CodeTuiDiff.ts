import type { CodeTuiRow, CodeTuiSpan } from "./CodeTuiLines";

const keywords = new Set([
  "import",
  "export",
  "from",
  "const",
  "let",
  "var",
  "function",
  "return",
  "if",
  "else",
  "for",
  "while",
  "switch",
  "case",
  "default",
  "class",
  "extends",
  "implements",
  "interface",
  "type",
  "enum",
  "async",
  "await",
  "try",
  "catch",
  "finally",
  "throw",
  "new",
  "true",
  "false",
  "null",
  "undefined",
  "readonly",
  "private",
  "public",
  "static",
]);

const tokenPattern =
  /(\/\/.*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_]\w*\b)/gm;

export class CodeTuiDiff {
  static diffRows(diffText: string): CodeTuiRow[] {
    if (!diffText.trim()) return [{ spans: [{ text: "(no uncommitted changes)", dim: true }] }];
    return diffText.split("\n").map((line) => {
      if (line.startsWith("+++") || line.startsWith("---") || line.startsWith("diff --git"))
        return { spans: [{ text: line, bold: true }] };
      if (line.startsWith("@@")) return { spans: [{ text: line, color: "cyan" }] };
      if (line.startsWith("+")) return { spans: [{ text: line, color: "green" }] };
      if (line.startsWith("-")) return { spans: [{ text: line, color: "red" }] };
      return { spans: [{ text: line, dim: true }] };
    });
  }

  static highlightLine(line: string, lang?: string): CodeTuiSpan[] {
    const normalized = (lang ?? "").toLowerCase();
    if (normalized === "diff" || normalized === "patch") {
      if (line.startsWith("@@")) return [{ text: line, color: "cyan" }];
      if (line.startsWith("+")) return [{ text: line, color: "green" }];
      if (line.startsWith("-")) return [{ text: line, color: "red" }];
      return [{ text: line, dim: true }];
    }
    const spans: CodeTuiSpan[] = [];
    let cursor = 0;
    for (const match of line.matchAll(tokenPattern)) {
      const index = match.index ?? 0;
      const token = match[0] ?? "";
      if (index > cursor) spans.push({ text: line.slice(cursor, index) });
      if (token.startsWith("//")) spans.push({ text: token, dim: true, italic: true });
      else if (token.startsWith('"') || token.startsWith("'") || token.startsWith("`"))
        spans.push({ text: token, color: "yellow" });
      else if (/^\d/.test(token)) spans.push({ text: token, color: "magenta" });
      else if (keywords.has(token)) spans.push({ text: token, color: "cyan", bold: true });
      else spans.push({ text: token, color: "green" });
      cursor = index + token.length;
    }
    if (cursor < line.length) spans.push({ text: line.slice(cursor) });
    return spans.length ? spans : [{ text: line, color: "green" }];
  }
}
