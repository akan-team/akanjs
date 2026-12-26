import { ts } from "../util/typescript";
import { Expressions } from "./expressions";

/** One condition that holds, or does not, where the code refuses. */
export interface RefusalTerm {
  node: ts.Expression;
  isTrue: boolean;
  /** Whether it is asked of the rows of a list, of which the saved one is one. */
  isOfList: boolean;
}

/** Takes the condition of a refusal apart: `a || b` refuses in two ways, `a && b` in one with two terms. */
export class RefusalTerms {
  /** A field that holds anything, beside `Expressions.empty` and the texts of literals. */
  static readonly filled = "filled";
  static readonly #waysMax = 32;
  /** The condition the code gave a name to, such as `const isPaid = order.status === "paid"`. */
  readonly #named: (name: string) => ts.Expression | undefined;

  constructor(named: (name: string) => ts.Expression | undefined) {
    this.#named = named;
  }

  waysOf(condition: ts.Expression, isTrue: boolean, isOfList = false, seen: ts.Node[] = []): RefusalTerm[][] {
    const node = Expressions.unwrap(condition);
    const inner = (one: ts.Expression, isOne = isTrue, isOfOne = isOfList) =>
      this.waysOf(one, isOne, isOfOne, [...seen, node]);
    if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken)
      return inner(node.operand, !isTrue);
    if (ts.isBinaryExpression(node)) {
      const { kind } = node.operatorToken;
      const isOr = kind === ts.SyntaxKind.BarBarToken;
      if (isOr || kind === ts.SyntaxKind.AmpersandAmpersandToken) {
        const [left, right] = [inner(node.left), inner(node.right)];
        if (isOr === isTrue) return [...left, ...right];
        if (left.length * right.length <= RefusalTerms.#waysMax)
          return left.flatMap((one) => right.map((other) => [...one, ...other]));
      }
    }
    const asked = RefusalTerms.#askedOfEach(node, isTrue);
    if (asked)
      return inner(asked.condition, isTrue, true).map((terms) => [
        { node: asked.list, isTrue: true, isOfList },
        ...terms,
      ]);
    const named = ts.isIdentifier(node) ? this.#named(node.text) : undefined;
    return named && !seen.includes(Expressions.unwrap(named)) ? inner(named) : [[{ node, isTrue, isOfList }]];
  }

  //* `!rows.every(isFree)` is `rows.some(isTaken)`: one row is enough for both.
  static #askedOfEach(node: ts.Expression, isTrue: boolean) {
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return null;
    if (node.expression.name.text !== (isTrue ? "some" : "every")) return null;
    const [callback] = node.arguments;
    return callback && ts.isArrowFunction(callback) && !ts.isBlock(callback.body)
      ? { list: node.expression.expression, condition: callback.body }
      : null;
  }

  /** The only values of the field `read` stands for with which the term is as it is, or `null` where it does not say. */
  static valuesOf({ node, isTrue }: RefusalTerm, read: ts.Expression): string[] | null {
    const asked = Expressions.unwrap(node);
    if (asked === read) return [isTrue ? RefusalTerms.filled : Expressions.empty];
    const isEqual = Expressions.equalityOf(asked);
    if (isEqual !== null && ts.isBinaryExpression(asked)) {
      const [left, right] = [Expressions.unwrap(asked.left), Expressions.unwrap(asked.right)];
      const other = left === read ? right : right === read ? left : null;
      const literal = other && Expressions.literalOf(other);
      if (literal && isEqual === isTrue) return [literal];
      return literal === Expressions.empty ? [RefusalTerms.filled] : null;
    }
    if (!isTrue || !ts.isCallExpression(asked) || !ts.isPropertyAccessExpression(asked.expression)) return null;
    const [given] = asked.arguments;
    const among = Expressions.unwrap(asked.expression.expression);
    if (asked.expression.name.text !== "includes" || !given || Expressions.unwrap(given) !== read) return null;
    if (!ts.isArrayLiteralExpression(among)) return null;
    const literals = among.elements.flatMap((one) => Expressions.literalOf(one) ?? []);
    return literals.length === among.elements.length ? literals : null;
  }
}
