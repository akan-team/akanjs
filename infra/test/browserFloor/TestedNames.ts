import { forEachChild, ts } from "../../../pkgs/@akanjs/devkit/util/typescript";

/** Which names each function asks about before it uses them, so a use behind a feature test can be told from a bare one. */
export class TestedNames {
  static readonly #comparisons = new Set([
    ts.SyntaxKind.EqualsEqualsToken,
    ts.SyntaxKind.EqualsEqualsEqualsToken,
    ts.SyntaxKind.ExclamationEqualsToken,
    ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ]);
  static readonly #choices = new Set([
    ts.SyntaxKind.AmpersandAmpersandToken,
    ts.SyntaxKind.BarBarToken,
    ts.SyntaxKind.QuestionQuestionToken,
  ]);
  static readonly #assignments = new Set([
    ts.SyntaxKind.EqualsToken,
    ts.SyntaxKind.BarBarEqualsToken,
    ts.SyntaxKind.QuestionQuestionEqualsToken,
  ]);
  readonly #byScope = new WeakMap<ts.Node, Set<string>>();

  /** Whether the expression only asks if the thing is there: `typeof x`, `!x`, `x && …`, `x ? … : …`, `x == null`. */
  static isTest(node: ts.Node): boolean {
    const { parent } = node;
    if (ts.isTypeOfExpression(parent)) return true;
    if (ts.isParenthesizedExpression(parent)) return TestedNames.isTest(parent);
    if (ts.isPrefixUnaryExpression(parent)) return parent.operator === ts.SyntaxKind.ExclamationToken;
    if (ts.isIfStatement(parent)) return parent.expression === node;
    if (ts.isConditionalExpression(parent)) return parent.condition === node;
    if (!ts.isBinaryExpression(parent)) return false;
    const operator = parent.operatorToken.kind;
    if (TestedNames.#assignments.has(operator)) return parent.left === node;
    if (TestedNames.#comparisons.has(operator)) return true;
    if (operator === ts.SyntaxKind.CommaToken) return parent.right === node && TestedNames.isTest(parent);
    return TestedNames.#choices.has(operator) && (parent.left === node || TestedNames.isTest(parent));
  }

  static outermostOf(node: ts.Node): ts.Node {
    let outermost: ts.Node = node;
    for (let at: ts.Node = node; !ts.isSourceFile(at); at = at.parent) if (TestedNames.#isScope(at)) outermost = at;
    return outermost;
  }

  isTestedAround(node: ts.Node, name: string) {
    for (let at: ts.Node | undefined = node.parent; at; at = at.parent)
      if (TestedNames.#isScope(at) && this.#testedIn(at).has(name)) return true;
    return false;
  }

  static #isScope(node: ts.Node) {
    return ts.isFunctionLike(node) || ts.isSourceFile(node) || ts.isClassStaticBlockDeclaration(node);
  }

  #testedIn(scope: ts.Node) {
    const known = this.#byScope.get(scope);
    if (known) return known;
    const names = new Set<string>();
    //? One file holds many modules, so at its top only a name filled in counts: a test there says nothing of the others.
    const isFile = ts.isSourceFile(scope);
    const visit = (node: ts.Node) => {
      const name = TestedNames.#askedBy(node, isFile);
      if (name) names.add(name);
      forEachChild(node, (child) => {
        if (!TestedNames.#isScope(child)) visit(child);
      });
    };
    visit(scope);
    this.#byScope.set(scope, names);
    return names;
  }

  static #askedBy(node: ts.Node, isFile: boolean) {
    const isFilledIn = (at: ts.Node) =>
      ts.isBinaryExpression(at.parent) &&
      TestedNames.#assignments.has(at.parent.operatorToken.kind) &&
      at.parent.left === at;
    if (ts.isPropertyAccessExpression(node))
      return (isFile ? isFilledIn(node) : TestedNames.isTest(node)) ? node.name.text : null;
    if (isFile) return null;
    if (ts.isIdentifier(node)) return TestedNames.isTest(node) ? node.text : null;
    const isIn = ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.InKeyword;
    return isIn && ts.isStringLiteralLike(node.left) ? node.left.text : null;
  }
}
