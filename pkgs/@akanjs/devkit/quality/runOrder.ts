import { ts } from "../util/typescript";

/** What of one method surely ran before what, by where the code stands. */
export class RunOrder {
  static readonly #choices = new Set([
    ts.SyntaxKind.AmpersandAmpersandToken,
    ts.SyntaxKind.BarBarToken,
    ts.SyntaxKind.QuestionQuestionToken,
  ]);

  static isBefore(first: ts.Node, then: ts.Node) {
    return first.end <= then.pos && RunOrder.#alwaysRuns(first, (node) => then.pos >= node.pos && then.end <= node.end);
  }

  static isDoneBy(first: ts.Node, scope: ts.Node, returns: readonly ts.ReturnStatement[]) {
    return !returns.some(({ end }) => end <= first.pos) && RunOrder.#alwaysRuns(first, (node) => node === scope);
  }

  static #alwaysRuns(start: ts.Node, isWhole: (node: ts.Node) => boolean) {
    for (let node = start; node.parent && !isWhole(node); node = node.parent)
      if (RunOrder.#mayBeSkipped(node) && !(ts.isFunctionLike(node.parent) && isWhole(node.parent))) return false;
    return true;
  }

  static #mayBeSkipped(node: ts.Node) {
    const { parent } = node;
    if (ts.isIfStatement(parent)) return parent.expression !== node;
    if (ts.isConditionalExpression(parent)) return parent.condition !== node;
    if (ts.isBinaryExpression(parent)) return parent.right === node && RunOrder.#choices.has(parent.operatorToken.kind);
    if (ts.isForStatement(parent) || ts.isForOfStatement(parent) || ts.isForInStatement(parent))
      return parent.statement === node;
    if (ts.isWhileStatement(parent)) return parent.statement === node;
    return ts.isCaseOrDefaultClause(node) || ts.isCatchClause(node) || ts.isFunctionLike(parent);
  }
}
