import type { ReactFont } from "akanjs/client";
import ts from "typescript";

/** Reads the fonts a root layout declares off its source, through the consts of the same file: no build runs the module. */
export class FontDeclarations {
  //? Read by the page alone, so a build that cannot read them still makes every file the page asks for.
  static readonly #pageOnlyKeys = new Set(["default", "preload"]);

  readonly fonts: ReactFont[] = [];
  /** The source of each value the build cannot read, under its place: `apps/shop/page/_layout.tsx:12:7`. */
  readonly unread = new Map<string, string>();
  readonly #sourceFile: ts.SourceFile;
  readonly #file: string;

  constructor(source: string, file: string) {
    this.#file = file;
    this.#sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const declared = this.#declaredList();
    for (const entry of declared ? this.#elementsOf(declared, []) : []) {
      const unreadBefore = this.unread.size;
      const font = this.#valueOf(entry, []);
      if (this.unread.size > unreadBefore) continue;
      if (FontDeclarations.#isFont(font)) this.fonts.push(font);
      else this.#refuse(entry);
    }
  }

  static #isFont(value: unknown): value is ReactFont {
    if (!value || typeof value !== "object") return false;
    const font = value as Partial<ReactFont>;
    return typeof font.name === "string" && Array.isArray(font.paths);
  }

  #declaredList(): ts.Expression | null {
    for (const statement of this.#sourceFile.statements) {
      if (ts.isExportAssignment(statement)) {
        if (statement.isExportEquals) continue;
        const stage = this.#chainStageArgument(statement.expression, "fonts");
        if (stage) return stage;
        continue;
      }
      if (!ts.isVariableStatement(statement)) continue;
      if (!ts.getModifiers(statement)?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)) continue;
      for (const { name, initializer } of statement.declarationList.declarations)
        if (ts.isIdentifier(name) && name.text === "fonts" && initializer) return initializer;
    }
    return null;
  }

  // Outermost call first, so `??=` keeps the stage that wins at runtime.
  #chainStageArgument(expression: ts.Expression, stageName: string): ts.Expression | null {
    let node = FontDeclarations.#unwrap(expression);
    let argument: ts.Expression | null = null;
    while (ts.isCallExpression(node)) {
      const callee = FontDeclarations.#unwrap(node.expression);
      if (ts.isIdentifier(callee)) return callee.text === "rootLayout" ? argument : null;
      if (!ts.isPropertyAccessExpression(callee)) return null;
      if (callee.name.text === stageName) argument ??= node.arguments[0] ?? null;
      node = FontDeclarations.#unwrap(callee.expression);
    }
    return null;
  }

  static #unwrap(expression: ts.Expression): ts.Expression {
    return ts.isAsExpression(expression) ||
      ts.isSatisfiesExpression(expression) ||
      ts.isParenthesizedExpression(expression)
      ? FontDeclarations.#unwrap(expression.expression)
      : expression;
  }

  #elementsOf(expression: ts.Expression, within: string[]): ts.Expression[] {
    const list = FontDeclarations.#unwrap(expression);
    if (ts.isArrayLiteralExpression(list))
      return list.elements.flatMap((element) =>
        ts.isSpreadElement(element) ? this.#elementsOf(element.expression, within) : [element],
      );
    const declared = ts.isIdentifier(list) ? this.#constOf(list.text, within) : undefined;
    if (declared && ts.isIdentifier(list)) return this.#elementsOf(declared, [...within, list.text]);
    this.#refuse(list);
    return [];
  }

  #valueOf(expression: ts.Expression, within: string[]): unknown {
    const node = FontDeclarations.#unwrap(expression);
    if (ts.isStringLiteralLike(node)) return node.text;
    if (ts.isNumericLiteral(node)) return Number(node.text);
    if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
    if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
    if (ts.isTemplateExpression(node))
      return node.templateSpans.reduce(
        (text, span) => `${text}${String(this.#valueOf(span.expression, within))}${span.literal.text}`,
        node.head.text,
      );
    if (ts.isObjectLiteralExpression(node)) return this.#objectOf(node, within);
    if (ts.isArrayLiteralExpression(node))
      return this.#elementsOf(node, within).map((element) => this.#valueOf(element, within));
    if (ts.isIdentifier(node)) {
      if (node.text === "undefined") return undefined;
      const declared = this.#constOf(node.text, within);
      if (declared) return this.#valueOf(declared, [...within, node.text]);
    }
    return this.#refuse(node);
  }

  #objectOf(node: ts.ObjectLiteralExpression, within: string[]): Record<string, unknown> {
    const value: Record<string, unknown> = {};
    for (const property of node.properties) {
      if (ts.isSpreadAssignment(property)) {
        Object.assign(value, this.#valueOf(property.expression, within));
        continue;
      }
      const { name } = property;
      const key = ts.isComputedPropertyName(name) ? name.expression : name;
      const named = ts.isStringLiteralLike(key) || (ts.isIdentifier(key) && key === name) ? key.text : null;
      if (named !== null && FontDeclarations.#pageOnlyKeys.has(named)) continue;
      if (named !== null && ts.isPropertyAssignment(property))
        value[named] = this.#valueOf(property.initializer, within);
      else if (named !== null && ts.isShorthandPropertyAssignment(property))
        value[named] = this.#valueOf(property.name, within);
      else this.#refuse(property);
    }
    return value;
  }

  #constOf(name: string, within: string[]): ts.Expression | undefined {
    if (within.includes(name)) return undefined;
    return this.#sourceFile.statements
      .filter(ts.isVariableStatement)
      .filter(({ declarationList }) => declarationList.flags & ts.NodeFlags.Const)
      .flatMap(({ declarationList }) => [...declarationList.declarations])
      .find((declaration) => ts.isIdentifier(declaration.name) && declaration.name.text === name)?.initializer;
  }

  #refuse(node: ts.Node): undefined {
    const { line, character } = this.#sourceFile.getLineAndCharacterOfPosition(node.getStart(this.#sourceFile));
    const at = `${this.#file}:${line + 1}:${character + 1}`;
    const text = node.getText(this.#sourceFile).replace(/\s+/g, " ");
    this.unread.set(at, text.length <= 60 ? text : `${text.slice(0, 59)}…`);
    return undefined;
  }
}
