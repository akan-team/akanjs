import type { MentionToken } from "./richEditor";

/*
 * The one mention grammar, shared by the editor's markdown transformer and the markdown codec — a second copy of
 * this pattern is how the directions drift apart.
 *
 * Flagless on purpose: `markdownMention` hands the object itself to Lexical as `importRegExp`, and a `g` flag
 * would leave `lastIndex` behind between matches.
 */
export class MentionGrammar {
  static readonly pattern = /@\[((?:[^\]\\]|\\.)+)\]\(mention:([^()\s/]+)\/([^()\s]+)\)/;

  static readonly #label = /(?:\\.|[^\]\\])*/y;

  /*
   * Every mention in the text, as `matchAll` with this pattern finds them. Security: `matchAll` reads the text once
   * per `@[`; every `@[` before the `]` that ends a label shares it, so what follows that `]` refuses all of them.
   */
  static matchesIn(text: string) {
    const pattern = new RegExp(MentionGrammar.pattern, "y");
    const matches: RegExpExecArray[] = [];
    for (let at = text.indexOf("@["); at >= 0;) {
      pattern.lastIndex = at;
      const match = pattern.exec(text);
      if (match) matches.push(match);
      else {
        MentionGrammar.#label.lastIndex = at + "@[".length;
        MentionGrammar.#label.exec(text);
      }
      at = text.indexOf("@[", match ? pattern.lastIndex : MentionGrammar.#label.lastIndex);
    }
    return matches;
  }

  static token({ label, refName, refId }: MentionToken) {
    return `@[${MentionGrammar.escape(label)}](mention:${refName}/${refId})`;
  }

  /*
   * A `]` inside a label would close the token early, and a document title may well contain one. Only `]` and
   * `\` are escaped, so only those are excluded from the label — a bare `[` is ordinary text in a document
   * title and must round-trip as one.
   */
  static escape(label: string) {
    return label.replace(/\s+/g, " ").replace(/([\\\]])/g, "\\$1");
  }

  static unescape(label: string) {
    return label.replace(/\\([\\\]])/g, "$1");
  }
}
