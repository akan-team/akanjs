import { ts } from "../util/typescript";

export class Expressions {
  /** What a field without a value holds, beside the literals, which are named by their text. */
  static readonly empty = "empty";
  static readonly #isEqual = new Map([
    [ts.SyntaxKind.EqualsEqualsToken, true],
    [ts.SyntaxKind.EqualsEqualsEqualsToken, true],
    [ts.SyntaxKind.ExclamationEqualsToken, false],
    [ts.SyntaxKind.ExclamationEqualsEqualsToken, false],
  ]);
  static readonly #either = new Set([
    ts.SyntaxKind.QuestionQuestionToken,
    ts.SyntaxKind.BarBarToken,
    ts.SyntaxKind.AmpersandAmpersandToken,
  ]);

  static unwrap(node: ts.Expression): ts.Expression {
    return ts.isParenthesizedExpression(node) ||
      ts.isAwaitExpression(node) ||
      ts.isNonNullExpression(node) ||
      ts.isAsExpression(node) ||
      ts.isSatisfiesExpression(node)
      ? Expressions.unwrap(node.expression)
      : node;
  }

  /** `true` for `===`, `false` for `!==` and `null` for anything else. */
  static equalityOf(node: ts.Node) {
    return ts.isBinaryExpression(node) ? (Expressions.#isEqual.get(node.operatorToken.kind) ?? null) : null;
  }

  static isAssignment(node: ts.Node): node is ts.BinaryExpression {
    if (!ts.isBinaryExpression(node)) return false;
    const { kind } = node.operatorToken;
    return kind >= ts.SyntaxKind.FirstAssignment && kind <= ts.SyntaxKind.LastAssignment;
  }

  static isEither({ operatorToken }: ts.BinaryExpression) {
    return Expressions.#either.has(operatorToken.kind);
  }

  static literalOf(expression: ts.Expression) {
    const node = Expressions.unwrap(expression);
    if (ts.isStringLiteralLike(node)) return JSON.stringify(node.text);
    if (ts.isNumericLiteral(node)) return node.text;
    if (node.kind === ts.SyntaxKind.TrueKeyword) return "true";
    if (node.kind === ts.SyntaxKind.FalseKeyword) return "false";
    const isNothing = node.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(node) && node.text === "undefined");
    return isNothing ? Expressions.empty : null;
  }

  static isEmptyLiteral(literal: string) {
    return [Expressions.empty, '""', "0", "false"].includes(literal);
  }

  /** The time it is while the code runs, a moment moved from it included: `dayjs().add(1, "day")`. */
  static isTimeNow(expression: ts.Expression): boolean {
    const node = Expressions.unwrap(expression);
    if (ts.isNewExpression(node)) return node.expression.getText() === "Date" && !node.arguments?.length;
    if (!ts.isCallExpression(node)) return false;
    if (ts.isIdentifier(node.expression)) return node.expression.text === "dayjs" && !node.arguments.length;
    if (!ts.isPropertyAccessExpression(node.expression)) return false;
    return node.expression.getText() === "Date.now" || Expressions.isTimeNow(node.expression.expression);
  }
}
