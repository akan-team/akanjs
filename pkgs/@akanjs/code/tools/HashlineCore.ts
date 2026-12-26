const alphabet = "ZPMQVRWSNKTXJBYH";
const hasWordChar = /[\p{L}\p{N}]/u;
const anchorPattern = /^(?:>>>\s*)?(\d+)#([A-Z]{2})(?:\|.*)?$/i;

export interface HashlineRef {
  line: number;
  hash: string;
}

export interface HashlineEditOp {
  op: "replace" | "insert_before" | "insert_after" | "delete";
  anchor: string;
  endAnchor?: string;
  content?: string;
}

export interface HashlineMismatch {
  expected: HashlineRef;
  actualHash: string | undefined;
  movedTo?: number;
  context: string[];
}

export class HashlineMismatchError extends Error {
  readonly mismatches: HashlineMismatch[];

  constructor(mismatches: HashlineMismatch[]) {
    const body = mismatches
      .map((item) => {
        const ref = `${item.expected.line}#${item.expected.hash}`;
        const where = item.movedTo
          ? `line moved to ${item.movedTo}#${item.expected.hash}`
          : item.actualHash
            ? `now ${item.expected.line}#${item.actualHash}`
            : "line out of range";
        return [`Anchor mismatch for ${ref} (${where}):`, ...item.context].join("\n");
      })
      .join("\n\n");
    super(`${body}\n\nRetry using the updated LINE#HH anchors shown above.`);
    this.name = "HashlineMismatchError";
    this.mismatches = mismatches;
  }
}

export class HashlineCore {
  static lineHash(line: string, lineNumber: number): string {
    const normalized = line.replace(/\r/g, "").trimEnd();
    const seed = hasWordChar.test(normalized) ? 0 : lineNumber;
    const digest = Bun.hash.xxHash32(normalized, seed) & 0xff;
    return `${alphabet[digest >> 4] ?? "Z"}${alphabet[digest & 0x0f] ?? "Z"}`;
  }

  static fileTag(content: string): string {
    return (Bun.hash.xxHash32(content, 0) & 0xffff).toString(16).toUpperCase().padStart(4, "0");
  }

  static tagLines(text: string, startLine = 1): string {
    const lines = text.split("\n");
    return lines
      .map((raw, idx) => {
        const lineNo = startLine + idx;
        const clean = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
        return `${lineNo}#${HashlineCore.lineHash(clean, lineNo)}|${clean}`;
      })
      .join("\n");
  }

  static parseRef(raw: string): HashlineRef {
    const match = anchorPattern.exec(raw.trim());
    if (!match) throw new Error(`Invalid hashline anchor "${raw}". Expected format "<line>#<HH>", e.g. "42#PM".`);
    const line = Number(match[1]);
    const hash = (match[2] ?? "").toUpperCase();
    if (!Number.isInteger(line) || line < 1) throw new Error(`Invalid line number in anchor "${raw}".`);
    return { line, hash };
  }

  /** The lines from `anchor` to `endAnchor`, unless the source has others there by now. */
  static linesAt(source: string, { anchor, endAnchor }: { anchor?: unknown; endAnchor?: unknown }) {
    const [from, to] = [anchor, endAnchor || anchor].map((ref) => anchorPattern.exec(String(ref).trim()));
    const lines = source.replace(/^\uFEFF|\r?\n$/g, "").split(/\r?\n/);
    const [first, last] = [from, to].map((ref) => {
      const line = Number(ref?.[1]);
      const text = lines[line - 1];
      return text !== undefined && HashlineCore.lineHash(text, line) === ref?.[2]?.toUpperCase() ? line : 0;
    });
    return first && last && last >= first ? lines.slice(first - 1, last) : undefined;
  }

  static apply(source: string, ops: HashlineEditOp[]): { content: string; applied: number } {
    if (!ops.length) return { content: source, applied: 0 };
    const hasBom = source.startsWith("\uFEFF");
    const body = hasBom ? source.slice(1) : source;
    const eol = body.includes("\r\n") ? "\r\n" : "\n";
    const trailingNewline = body.endsWith("\n");
    const stripped = trailingNewline ? body.slice(0, body.endsWith("\r\n") ? -2 : -1) : body;
    const lines = stripped.length ? stripped.split(/\r?\n/) : [];

    const parsed = ops.map((op) => {
      const start = HashlineCore.parseRef(op.anchor);
      const end = op.endAnchor ? HashlineCore.parseRef(op.endAnchor) : start;
      if (end.line < start.line)
        throw new Error(`Invalid range ${op.anchor}..${op.endAnchor}: end line precedes start line.`);
      return { op, start, end };
    });

    const mismatches: HashlineMismatch[] = [];
    for (const entry of parsed) {
      for (const ref of entry.end === entry.start ? [entry.start] : [entry.start, entry.end]) {
        const actual = lines[ref.line - 1];
        const actualHash = actual === undefined ? undefined : HashlineCore.lineHash(actual, ref.line);
        if (actualHash === ref.hash) continue;
        mismatches.push({
          expected: ref,
          actualHash,
          movedTo: HashlineCore.#findMoved(lines, ref.hash, ref.line),
          context: HashlineCore.#contextAround(lines, ref.line, 2),
        });
      }
    }
    if (mismatches.length) throw new HashlineMismatchError(mismatches);

    const opOrder = (op: HashlineEditOp["op"]) => (op === "insert_after" ? 0 : op === "insert_before" ? 2 : 1);
    const sorted = [...parsed].sort(
      (a, b) => b.start.line - a.start.line || b.end.line - a.end.line || opOrder(a.op.op) - opOrder(b.op.op),
    );
    for (let idx = 1; idx < sorted.length; idx += 1) {
      const upper = sorted[idx - 1];
      const lower = sorted[idx];
      if (!upper || !lower) continue;
      const samePoint =
        upper.start.line === lower.start.line &&
        upper.end.line === lower.end.line &&
        upper.op.op !== lower.op.op &&
        (upper.op.op === "insert_before" || upper.op.op === "insert_after") &&
        (lower.op.op === "insert_before" || lower.op.op === "insert_after");
      if (!samePoint && lower.end.line >= upper.start.line)
        throw new Error(
          `Overlapping hashline edits at lines ${lower.start.line}-${lower.end.line} and ${upper.start.line}-${upper.end.line}.`,
        );
    }

    for (const { op, start, end } of sorted) {
      const rawReplacement = op.content !== undefined ? HashlineCore.#stripTagPrefix(op.content) : "";
      const nextLines = rawReplacement.length ? rawReplacement.split(/\r?\n/) : [];
      if (op.op === "delete") {
        lines.splice(start.line - 1, end.line - start.line + 1);
      } else if (op.op === "insert_before") {
        lines.splice(start.line - 1, 0, ...nextLines);
      } else if (op.op === "insert_after") {
        lines.splice(end.line, 0, ...nextLines);
      } else {
        const previous = lines.slice(start.line - 1, end.line);
        const healed = HashlineCore.#autocorrectIndent(previous, nextLines);
        lines.splice(start.line - 1, end.line - start.line + 1, ...healed);
      }
    }

    const joined = lines.join(eol) + (trailingNewline && lines.length ? eol : "");
    return { content: hasBom ? `\uFEFF${joined}` : joined, applied: sorted.length };
  }

  static #stripTagPrefix(content: string): string {
    const rows = content.split(/\r?\n/);
    const nonEmpty = rows.filter((row) => row.trim().length > 0);
    if (!nonEmpty.length || !nonEmpty.every((row) => /^\d+#[A-Z]{2}\|/.test(row))) return content;
    return rows.map((row) => row.replace(/^\d+#[A-Z]{2}\|/, "")).join("\n");
  }

  static #autocorrectIndent(previous: string[], replacement: string[]): string[] {
    if (previous.length !== 1 || replacement.length !== 1) return replacement;
    const oldLine = previous[0] ?? "";
    const newLine = replacement[0] ?? "";
    if (!newLine.trim() || /^\s/.test(newLine)) return replacement;
    const indent = /^([ \t]+)/.exec(oldLine)?.[1];
    return indent ? [`${indent}${newLine}`] : replacement;
  }

  static #findMoved(lines: string[], targetHash: string, origin: number): number | undefined {
    const matches: number[] = [];
    for (let idx = 0; idx < lines.length; idx += 1) {
      const lineNo = idx + 1;
      if (HashlineCore.lineHash(lines[idx] ?? "", lineNo) === targetHash) matches.push(lineNo);
    }
    if (matches.length !== 1) return undefined;
    const found = matches[0];
    return found !== undefined && Math.abs(found - origin) <= 50 ? found : undefined;
  }

  static #contextAround(lines: string[], center: number, radius: number): string[] {
    const from = Math.max(1, center - radius);
    const to = Math.min(lines.length, center + radius);
    const out: string[] = [];
    for (let lineNo = from; lineNo <= to; lineNo += 1) {
      const content = lines[lineNo - 1] ?? "";
      const marker = lineNo === center ? ">>> " : "    ";
      out.push(`${marker}${lineNo}#${HashlineCore.lineHash(content, lineNo)}|${content}`);
    }
    return out;
  }
}
