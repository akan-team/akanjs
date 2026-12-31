import { MarkdownTable, type TableBlock } from "./markdownTable";

/** @internal */
export interface MarkdownItem {
  depth: number;
  ordered: boolean;
  num: number;
  text: string;
}

/** @internal */
export type MarkdownBlock =
  | { kind: "code"; lang?: string; text: string }
  | { kind: "heading"; level: number; text: string }
  | { kind: "list"; items: MarkdownItem[] }
  | { kind: "quote"; text: string }
  | { kind: "rule" }
  | { kind: "para"; text: string }
  | TableBlock;

const fence = /^ {0,3}(```|~~~)(.*)$/;
const heading = /^ {0,3}(#{1,6})\s+(.*)$/;
const rule = /^ {0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/;
const quote = /^ {0,3}> ?(.*)$/;
const bullet = /^(\s*)[-*+]\s+(.*)$/;
const ordered = /^(\s*)(\d{1,9})[.)]\s+(.*)$/;
const lazyLine = /^\s+\S/;

/** @internal */
export class MarkdownBlocks {
  static of(source: string): MarkdownBlock[] {
    return new MarkdownBlocks(source).blocks;
  }

  readonly #source: string;
  readonly #lines: string[];
  readonly #blocks: MarkdownBlock[] = [];
  /** The line after each block. */
  readonly #ends: number[] = [];
  #at = 0;

  constructor(source: string, before?: MarkdownBlocks) {
    this.#source = source;
    this.#lines = source.replace(/\r\n?/g, "\n").split("\n");
    if (before && source.startsWith(before.#source)) this.#keep(before);
    this.#run();
  }

  get blocks(): MarkdownBlock[] {
    return this.#blocks;
  }

  /** The same source grown at its end: a block it can no longer change stays the same object. */
  grown(source: string): MarkdownBlocks {
    return source === this.#source ? this : new MarkdownBlocks(source, this);
  }

  //? A block ends by the look of the line after it, and where that may be a table's head, of the one below too. Both
  //? must have been whole: the last line may still turn from a rule into bold text, or from a table's dashes into words.
  #keep(before: MarkdownBlocks) {
    const open = before.#lines.length - 1;
    const isSettled = (end: number) => end < open && (end + 1 < open || !before.#lines[end].includes("|"));
    const count = before.#ends.findLastIndex(isSettled) + 1;
    this.#blocks.push(...before.#blocks.slice(0, count));
    this.#ends.push(...before.#ends.slice(0, count));
    this.#at = this.#ends.at(-1) ?? 0;
  }

  #run() {
    while (this.#at < this.#lines.length) {
      const line = this.#lines[this.#at];
      const head = heading.exec(line);
      const fenced = fence.exec(line);
      const table = MarkdownTable.at(this.#lines, this.#at);
      if (!line.trim()) this.#at += 1;
      else if (fenced) this.#code(fenced[1], fenced[2]);
      else if (rule.test(line)) this.#take({ kind: "rule" });
      else if (head) this.#take({ kind: "heading", level: head[1].length, text: head[2] });
      else if (quote.test(line)) this.#quote();
      else if (ordered.test(line)) this.#list(true);
      else if (bullet.test(line)) this.#list(false);
      else if (table) {
        this.#blocks.push(table.block);
        this.#at = table.next;
      } else this.#para();
      if (this.#blocks.length > this.#ends.length) this.#ends.push(this.#at);
    }
  }

  #take(block: MarkdownBlock) {
    this.#blocks.push(block);
    this.#at += 1;
  }

  // An unclosed fence is the normal mid-stream state, so it runs to the end instead of flipping to a paragraph.
  #code(marker: string, info: string) {
    // CommonMark: the info string's first word is the language.
    const lang = info.trim().split(/\s+/)[0];
    this.#at += 1;
    const body: string[] = [];
    while (this.#at < this.#lines.length) {
      const line = this.#lines[this.#at];
      this.#at += 1;
      if (line.trimStart().startsWith(marker)) break;
      body.push(line);
    }
    this.#blocks.push({ kind: "code", ...(lang ? { lang } : {}), text: body.join("\n") });
  }

  #quote() {
    const lines: string[] = [];
    while (this.#at < this.#lines.length) {
      const match = quote.exec(this.#lines[this.#at]);
      if (!match) break;
      lines.push(match[1]);
      this.#at += 1;
    }
    this.#blocks.push({ kind: "quote", text: lines.join(" ").trim() });
  }

  #list(isOrdered: boolean) {
    const items: MarkdownItem[] = [];
    while (this.#at < this.#lines.length) {
      const line = this.#lines[this.#at];
      const item = MarkdownBlocks.#item(line, isOrdered);
      const open = items.at(-1);
      if (item) items.push(item);
      else if (open && lazyLine.test(line)) open.text += ` ${line.trim()}`;
      else break;
      this.#at += 1;
    }
    this.#blocks.push({ kind: "list", items });
  }

  // The other marker is an item only where indented (a numbered step's bullets); at the margin it starts a new list.
  static #item(line: string, isOrdered: boolean): MarkdownItem | null {
    const numbered = ordered.exec(line);
    const bulleted = bullet.exec(line);
    const other = isOrdered ? bulleted : numbered;
    const match = (isOrdered ? numbered : bulleted) ?? (other?.[1].length ? other : null);
    if (!match) return null;
    const carriesNum = match === numbered;
    return {
      depth: Math.floor(match[1].length / 2),
      ordered: carriesNum,
      num: carriesNum ? Number(match[2]) : 0,
      text: carriesNum ? match[3] : match[2],
    };
  }

  #para() {
    const lines: string[] = [];
    while (this.#at < this.#lines.length) {
      const line = this.#lines[this.#at];
      if (!line.trim() || this.#opensBlock(line) || MarkdownTable.at(this.#lines, this.#at)) break;
      lines.push(line.trim());
      this.#at += 1;
    }
    this.#blocks.push({ kind: "para", text: lines.join(" ") });
  }

  #opensBlock(line: string) {
    return [fence, heading, rule, quote, bullet, ordered].some((pattern) => pattern.test(line));
  }
}
