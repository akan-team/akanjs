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

const isWordStart = (code: number) => (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95;
const isWordPart = (code: number) => isWordStart(code) || (code >= 48 && code <= 57);
const isDigit = (code: number) => code >= 48 && code <= 57;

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

  // Linear scanner: avoids backtracking regexes on long or adversarial string literals / comment lines.
  static highlightLine(line: string, lang?: string): CodeTuiSpan[] {
    const normalized = (lang ?? "").toLowerCase();
    if (normalized === "diff" || normalized === "patch") {
      if (line.startsWith("@@")) return [{ text: line, color: "cyan" }];
      if (line.startsWith("+")) return [{ text: line, color: "green" }];
      if (line.startsWith("-")) return [{ text: line, color: "red" }];
      return [{ text: line, dim: true }];
    }
    const spans: CodeTuiSpan[] = [];
    const len = line.length;
    let plainStart = 0;
    let i = 0;
    const flushPlain = (end: number) => {
      if (end > plainStart) spans.push({ text: line.slice(plainStart, end) });
    };
    while (i < len) {
      const ch = line[i];
      const code = line.charCodeAt(i);
      if (ch === "/" && line[i + 1] === "/") {
        flushPlain(i);
        spans.push({ text: line.slice(i), dim: true, italic: true });
        plainStart = len;
        break;
      }
      if (ch === '"' || ch === "'" || ch === "`") {
        let j = i + 1;
        while (j < len) {
          if (line[j] === "\\") {
            j += 2;
            continue;
          }
          if (line[j] === ch) {
            j += 1;
            break;
          }
          j += 1;
        }
        flushPlain(i);
        spans.push({ text: line.slice(i, j), color: "yellow" });
        i = j;
        plainStart = j;
        continue;
      }
      if (isDigit(code) && (i === 0 || !isWordPart(line.charCodeAt(i - 1)))) {
        let j = i + 1;
        while (j < len && isDigit(line.charCodeAt(j))) j += 1;
        if (line[j] === "." && j + 1 < len && isDigit(line.charCodeAt(j + 1))) {
          j += 2;
          while (j < len && isDigit(line.charCodeAt(j))) j += 1;
        }
        flushPlain(i);
        spans.push({ text: line.slice(i, j), color: "magenta" });
        i = j;
        plainStart = j;
        continue;
      }
      if (isWordStart(code)) {
        let j = i + 1;
        while (j < len && isWordPart(line.charCodeAt(j))) j += 1;
        const word = line.slice(i, j);
        flushPlain(i);
        spans.push(keywords.has(word) ? { text: word, color: "cyan", bold: true } : { text: word, color: "green" });
        i = j;
        plainStart = j;
        continue;
      }
      i += 1;
    }
    flushPlain(len);
    return spans.length ? spans : [{ text: line, color: "green" }];
  }
}
