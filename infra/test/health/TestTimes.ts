import { forEachChild, ts } from "../../../pkgs/@akanjs/devkit/util/typescript";

/** What makes a test fail by chance: a wait nobody hears the end of, and a claim on how long something took. */
export class TestTimes {
  static readonly #sleeps = /(?:^|\.)(?:sleep|setTimeout|wait|delay|tick)$/;
  static readonly #clocks = /^(?:Date|performance)\.now$/;
  static readonly #bounds = /^toBe(?:Less|Greater)Than(?:OrEqual)?$/;
  static readonly #comparisons = new Set([
    ts.SyntaxKind.LessThanToken,
    ts.SyntaxKind.LessThanEqualsToken,
    ts.SyntaxKind.GreaterThanToken,
    ts.SyntaxKind.GreaterThanEqualsToken,
  ]);

  /** A loop that sleeps until a condition holds or its tries are used up, after which nothing says which it was. */
  static waitOf(this: void, node: ts.Node): string | null {
    if (!ts.isWhileStatement(node) && !ts.isForStatement(node)) return null;
    const condition = ts.isWhileStatement(node) ? node.expression : node.condition;
    if (!condition || !ts.isBinaryExpression(condition)) return null;
    if (condition.operatorToken.kind !== ts.SyntaxKind.AmpersandAmpersandToken) return null;
    const ends = TestTimes.#has(condition, (each) => TestTimes.#isComparison(each));
    const asks = TestTimes.#has(
      condition,
      (each) => ts.isPrefixUnaryExpression(each) || (ts.isCallExpression(each) && !TestTimes.#isClock(each)),
    );
    const sleeps = TestTimes.#has(node.statement, (each) => TestTimes.#calls(each, TestTimes.#sleeps));
    const speaks = TestTimes.#has(node.statement, (each) => ts.isThrowStatement(each) || ts.isReturnStatement(each));
    if (!ends || !asks || !sleeps || speaks || TestTimes.#isJudged(node)) return null;
    return `goes on whether or not this came: ${condition.getText().replace(/\s+/g, " ")}`;
  }

  /** `expect(<time that passed>).toBeLessThan(…)` and its three sisters. */
  static claimOf(this: void, node: ts.Node): string | null {
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return null;
    const { name, expression } = node.expression;
    if (!TestTimes.#bounds.test(name.text)) return null;
    let expected: ts.Node = expression;
    while (ts.isPropertyAccessExpression(expected)) expected = expected.expression;
    const value = ts.isCallExpression(expected) && expected.expression.getText() === "expect" && expected.arguments[0];
    if (!value || !TestTimes.#isElapsed(value)) return null;
    return `${value.getText().replace(/\s+/g, " ")} ${name.text} ${node.arguments[0]?.getText() ?? ""}`;
  }

  static #isElapsed(value: ts.Expression): boolean {
    const time = ts.isIdentifier(value) ? TestTimes.#valueOf(value) : value;
    return !!time && ts.isBinaryExpression(time) && TestTimes.#has(time, (each) => TestTimes.#isClock(each));
  }

  static #valueOf(name: ts.Identifier): ts.Expression | undefined {
    for (let scope: ts.Node = name.parent; scope; scope = scope.parent) {
      if (!ts.isBlock(scope) && !ts.isSourceFile(scope)) continue;
      for (const statement of scope.statements) {
        if (!ts.isVariableStatement(statement)) continue;
        const declared = statement.declarationList.declarations.find((each) => each.name.getText() === name.text);
        if (declared) return declared.initializer;
      }
    }
    return undefined;
  }

  static #isJudged(loop: ts.Statement) {
    if (!ts.isBlock(loop.parent) && !ts.isSourceFile(loop.parent)) return false;
    const { statements } = loop.parent;
    const next = statements[statements.indexOf(loop) + 1];
    if (!next) return false;
    if (ts.isReturnStatement(next)) return !!next.expression;
    return /^(?:await )?expect\(/.test(next.getText()) || TestTimes.#has(next, ts.isThrowStatement);
  }

  static #isComparison(node: ts.Node) {
    return ts.isBinaryExpression(node) && TestTimes.#comparisons.has(node.operatorToken.kind);
  }

  static #isClock(node: ts.Node) {
    return TestTimes.#calls(node, TestTimes.#clocks);
  }

  static #calls(node: ts.Node, name: RegExp) {
    return ts.isCallExpression(node) && name.test(node.expression.getText());
  }

  static #has(node: ts.Node, isIt: (node: ts.Node) => boolean): boolean {
    return isIt(node) || !!forEachChild(node, (child) => TestTimes.#has(child, isIt) || undefined);
  }
}
