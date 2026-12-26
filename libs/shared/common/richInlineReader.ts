import { MentionGrammar } from "./mentionGrammar";
import { RichNode } from "./richNode";
import { RichUrl } from "./richUrl";

interface InlineNode {
  type: string;
  text?: string;
  format?: unknown;
  detail?: unknown;
  mode?: unknown;
  style?: unknown;
}

interface InlineRule {
  kind: "escape" | "code" | "mention" | "autolink" | "link" | "url" | "bold" | "strike" | "highlight" | "italic";
  opens: string;
  pattern: RegExp;
  labelled?: boolean;
}

interface InlinePass {
  plainFrom: number;
  refusedUntil: Map<string, number>;
  isLinking: boolean;
}

export class RichInlineReader {
  static readonly formatBits = { bold: 1, italic: 2, strike: 4, code: 16, highlight: 128 } as const;

  // ASCII only, unlike GFM: Korean writes its particle straight onto an address ("https://a.com에서").
  static readonly address =
    /https?:\/\/(?:[^\s<>()"'`\u0080-\uffff]|\([^\s<>()\u0080-\uffff]*\))*(?:[^\s<>()"'`\u0080-\uffff.,:;!?*_~\]]|\([^\s<>()\u0080-\uffff]*\))/;

  /*
   * Precedence order: the text is read once, left to right, and the first rule that matches where it stands wins, so
   * an escape and a code span are claimed before `**` inside them is read as emphasis. Every emphasis body steps over
   * `\x` as one unit, so an escaped delimiter never closes the span it sits in.
   *
   * Security: sticky, because this runs on the server over text a stranger sent, and a pattern that searches ahead
   * for each token reads the rest of the text once per token.
   */
  static readonly #rules: readonly InlineRule[] = [
    { kind: "escape", opens: "\\", pattern: /\\([!-/:-@[-`{-~])/y },
    { kind: "code", opens: "`", pattern: /`([^`\n]+)`/y },
    { kind: "mention", opens: "@[", pattern: new RegExp(MentionGrammar.pattern, "y"), labelled: true },
    { kind: "autolink", opens: "<", pattern: /<((?:https?|mailto):[^\s<>]+)>/y },
    {
      kind: "link",
      opens: "[",
      pattern: /\[((?:\\.|[^\]\\])*)\]\((?:<([^<>\s]+)>|([^()\s]+))(?:\s+"((?:\\.|[^"\\])*)")?\)/y,
      labelled: true,
    },
    { kind: "url", opens: "http", pattern: new RegExp(RichInlineReader.address, "y") },
    { kind: "bold", opens: "**", pattern: /\*\*((?:\\[\s\S]|[^\\])+?)\*\*/y },
    { kind: "strike", opens: "~~", pattern: /~~((?:\\[\s\S]|[^\\])+?)~~/y },
    { kind: "highlight", opens: "==", pattern: /==((?:\\[\s\S]|[^\\])+?)==/y },
    { kind: "italic", opens: "*", pattern: /\*((?:\\.|[^\\*\n])+)\*/uy },
    { kind: "italic", opens: "_", pattern: /_((?:\\.|[^\\_\n])+)_(?![\p{L}\p{N}_])/uy },
  ];
  static readonly #opener = /[\\`@<[*~=_]|https?:\/\//g;
  static readonly #label = /(?:\\.|[^\]\\])*/y;
  static readonly #wordEnd = /[\p{L}\p{N}_\\]$/u;

  static read(text: string, format = 0): object[] {
    return RichInlineReader.#merge(RichInlineReader.#read(text, format, true));
  }

  /**
   * Soft line breaks stay inside one block, as `linebreak` nodes — the shape the editor's import produces. A line
   * holding only a backslash is an empty one, since a blank line would end the block.
   */
  static readLines(lines: string[]): object[] {
    return lines.flatMap((line, idx) => {
      const inline = RichInlineReader.read(line.trim() === "\\" ? "" : line);
      return idx ? [{ type: "linebreak", version: 1 }, ...inline] : inline;
    });
  }

  static #read(text: string, format: number, isLinking: boolean): InlineNode[] {
    const nodes: InlineNode[] = [];
    const refusedUntil = new Map<string, number>();
    let plainFrom = 0;
    let at = RichInlineReader.#openerFrom(text, 0);
    while (at >= 0) {
      const found = RichInlineReader.#tokenAt(text, at, { plainFrom, refusedUntil, isLinking });
      if (!found) {
        at = RichInlineReader.#openerFrom(text, at + 1);
        continue;
      }
      if (at > plainFrom) nodes.push(RichNode.text(text.slice(plainFrom, at), format));
      for (const node of RichInlineReader.#node(found.kind, found.match, format, isLinking)) nodes.push(node);
      plainFrom = at + found.match[0].length;
      at = RichInlineReader.#openerFrom(text, plainFrom);
    }
    if (plainFrom < text.length) nodes.push(RichNode.text(text.slice(plainFrom), format));
    return nodes;
  }

  static #openerFrom(text: string, from: number) {
    RichInlineReader.#opener.lastIndex = from;
    return RichInlineReader.#opener.exec(text)?.index ?? -1;
  }

  static #tokenAt(text: string, at: number, { plainFrom, refusedUntil, isLinking }: InlinePass) {
    for (const { kind, opens, pattern, labelled } of RichInlineReader.#rules) {
      if (!text.startsWith(opens, at) || (kind === "url" && !isLinking)) continue;
      if (at < (refusedUntil.get(kind) ?? 0)) continue;
      if (opens === "_" && RichInlineReader.#insideWord(text, at, plainFrom)) continue;
      pattern.lastIndex = at;
      const match = pattern.exec(text);
      if (match) return { kind, match };
      if (labelled) refusedUntil.set(kind, RichInlineReader.#labelEnd(text, at + opens.length));
    }
    return null;
  }

  // Every `[` before the `]` that ends this label shares it, so what follows that `]` refuses all of them at once.
  static #labelEnd(text: string, from: number) {
    RichInlineReader.#label.lastIndex = from;
    RichInlineReader.#label.exec(text);
    return RichInlineReader.#label.lastIndex;
  }

  // `_` never opens inside a word, so `snake_case_name` stays one literal word as CommonMark reads it.
  static #insideWord(text: string, at: number, plainFrom: number) {
    return RichInlineReader.#wordEnd.test(text.slice(Math.max(plainFrom, at - 2), at));
  }

  static #node(kind: string, match: RegExpExecArray, format: number, isLinking: boolean): InlineNode[] {
    const bits = RichInlineReader.formatBits;
    switch (kind) {
      case "escape":
        return [RichNode.text(match[1], format)];
      case "code":
        return [RichNode.text(match[1], format | bits.code)];
      case "mention": {
        const [, label, refName, refId] = match;
        return [RichNode.mention({ refName, id: refId, name: MentionGrammar.unescape(label) })];
      }
      case "autolink":
        return [
          RichNode.block("autolink", [RichNode.text(match[1], format)], {
            isUnlinked: false,
            rel: null,
            target: null,
            title: null,
            url: match[1],
          }),
        ];
      case "url":
        return [
          RichNode.block("autolink", [RichNode.text(RichUrl.readable(match[0]), format)], {
            isUnlinked: false,
            rel: null,
            target: null,
            title: null,
            url: match[0],
          }),
        ];
      case "link":
        return [RichInlineReader.#link(match, format)];
      case "bold":
        return RichInlineReader.#read(match[1], format | bits.bold, isLinking);
      case "strike":
        return RichInlineReader.#read(match[1], format | bits.strike, isLinking);
      case "highlight":
        return RichInlineReader.#read(match[1], format | bits.highlight, isLinking);
      default:
        return RichInlineReader.#read(match[1], format | bits.italic, isLinking);
    }
  }

  // `[text](<url>)` is an autolink whose text is not its url — the editor detected it, so it is no ordinary link.
  static #link(match: RegExpExecArray, format: number) {
    const [, label, autolink, url, title] = match;
    const children = RichInlineReader.#merge(RichInlineReader.#read(label, format, false));
    if (autolink)
      return RichNode.block("autolink", children, {
        isUnlinked: false,
        rel: null,
        target: null,
        title: null,
        url: autolink,
      });
    return RichNode.block("link", children, {
      rel: null,
      target: null,
      title: title === undefined ? null : title.replace(/\\(.)/g, "$1"),
      url,
    });
  }

  /** An escape splits a run of text in two; the editor would merge them back, so the reader does it first. */
  static #merge(nodes: InlineNode[]) {
    return nodes.reduce<InlineNode[]>((merged, node) => {
      const last = merged.at(-1);
      if (
        last?.type === "text" &&
        node.type === "text" &&
        last.format === node.format &&
        last.detail === node.detail &&
        last.mode === node.mode &&
        last.style === node.style
      )
        merged[merged.length - 1] = { ...last, text: `${last.text}${node.text}` };
      else merged.push(node);
      return merged;
    }, []);
  }
}
