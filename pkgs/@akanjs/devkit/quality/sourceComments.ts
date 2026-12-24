import type { TypeScript } from "../util/loadTypescript";
import type { ts } from "../util/typescript";

export interface SourceComment {
  raw: string;
  line: number;
  col: number;
  lastLine: number;
  isJsDoc: boolean;
  body: string[];
}

export class SourceComments {
  static readonly #directive =
    /^(?:@ts-|eslint-|prettier-ignore|#region|#endregion|<reference|[#@]__PURE__|@__NO_SIDE_EFFECTS__)/;
  static #scanner: ts.Scanner | undefined;

  static isDirective({ body }: SourceComment) {
    return SourceComments.#directive.test(body.find((text) => text !== "") ?? "");
  }

  static of({ ts, createScanner, forEachChild }: TypeScript, sourceFile: ts.SourceFile): SourceComment[] {
    const comments: SourceComment[] = [];
    SourceComments.#scanner ??= createScanner(false);
    const scanner = SourceComments.#scanner;
    const scanGap = (start: number, end: number) => {
      if (end <= start) return;
      scanner.setText(sourceFile.text, start, end - start);
      for (let kind = scanner.scan(); kind !== ts.SyntaxKind.EndOfFileToken; kind = scanner.scan()) {
        if (kind !== ts.SyntaxKind.SingleLineCommentTrivia && kind !== ts.SyntaxKind.MultiLineCommentTrivia) continue;
        comments.push(SourceComments.#commentOf(sourceFile, scanner.getTokenStart(), scanner.getTokenText()));
      }
      scanner.setText(undefined);
    };
    //? Only the trivia between AST children is scanned: string, template, regex and JSX text tokens can hold `//`.
    const visit = (node: ts.Node) => {
      if (node.kind === ts.SyntaxKind.JsxText) return;
      if (ts.isToken(node)) {
        scanGap(node.pos, node.getStart(sourceFile));
        return;
      }
      const children: ts.Node[] = [];
      forEachChild(
        node,
        (child) => {
          children.push(child);
        },
        (nodes) => {
          children.push(...nodes);
        },
      );
      let cursor = node.pos;
      for (const child of children) {
        scanGap(cursor, child.pos);
        visit(child);
        cursor = Math.max(cursor, child.end);
      }
      scanGap(cursor, node.end);
    };
    visit(sourceFile);
    return comments;
  }

  static #commentOf(sourceFile: ts.SourceFile, pos: number, raw: string): SourceComment {
    const start = sourceFile.getLineAndCharacterOfPosition(pos);
    return {
      raw,
      line: start.line + 1,
      col: start.character + 1,
      lastLine: sourceFile.getLineAndCharacterOfPosition(pos + raw.length).line + 1,
      isJsDoc: raw.startsWith("/**") && !raw.startsWith("/**/"),
      body: SourceComments.#bodyOf(raw),
    };
  }

  static #bodyOf(raw: string) {
    if (raw.startsWith("//")) return [raw.replace(/^\/\/+/, "").trim()];
    return raw
      .slice(2, raw.endsWith("*/") ? -2 : undefined)
      .split(/\r?\n/)
      .map((line) => line.replace(/^\s*\*+/, "").trim());
  }
}
