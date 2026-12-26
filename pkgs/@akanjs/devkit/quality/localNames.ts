import { forEachChild, ts } from "../util/typescript";
import type { ValuePath } from "./documentChanges";
import { Expressions } from "./expressions";

/** Where a name of the code got its value, `null` for one that has more than one. */
interface Origin {
  from: ts.Expression | null;
  /** Whether it is all of it, not a key taken out of it. */
  isWhole: boolean;
}

/** What the names of a method stand for: a value its caller gave, or the expression they got theirs from. */
export class LocalNames {
  static readonly #asks = new Set(["some", "every", "includes", "isSame"]);
  readonly #values = new Map<string, ValuePath>();
  readonly #origins = new Map<string, Origin>();

  constructor(scope: ts.Node) {
    const visit = (node: ts.Node) => {
      if (ts.isParameter(node) && node.parent === scope && ts.isFunctionLike(scope))
        this.#nameValues(node.name, `${scope.parameters.indexOf(node)}`);
      else if (ts.isVariableDeclaration(node) || ts.isParameter(node)) this.#nameValues(node.name, null);
      if (ts.isVariableDeclaration(node)) {
        const isKept = !!(node.parent.flags & ts.NodeFlags.Const) && !!node.initializer;
        this.#nameOrigins(node.name, { from: isKept ? (node.initializer ?? null) : null, isWhole: true });
      }
      forEachChild(node, visit);
    };
    visit(scope);
  }

  originOf(name: string) {
    return this.#origins.get(name);
  }

  /** The condition a name holds the answer of. */
  conditionOf(name: string) {
    const origin = this.#origins.get(name);
    if (!origin?.from || !origin.isWhole) return undefined;
    const node = Expressions.unwrap(origin.from);
    const isCondition =
      (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) ||
      (ts.isBinaryExpression(node) && !Expressions.isAssignment(node)) ||
      (ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        LocalNames.#asks.has(node.expression.name.text));
    return isCondition ? node : undefined;
  }

  //* `image ?? undefined` writes the value the caller gave, or that there is none, which is what it said.
  callersValue(expression: ts.Expression) {
    const node = Expressions.unwrap(expression);
    const isOrNothing =
      ts.isBinaryExpression(node) &&
      Expressions.isEither(node) &&
      node.operatorToken.kind !== ts.SyntaxKind.AmpersandAmpersandToken &&
      Expressions.literalOf(node.right) === Expressions.empty;
    return this.valueOf(isOrNothing ? node.left : node);
  }

  //* A literal is no value here: `status === "paid"` before `status = "paid"` keeps a step from being taken twice.
  valueOf(expression: ts.Expression): ValuePath | null {
    const node = Expressions.unwrap(expression);
    if (ts.isIdentifier(node)) return this.#values.get(node.text) ?? null;
    const holder = ts.isPropertyAccessExpression(node) ? this.valueOf(node.expression) : null;
    return holder && ts.isPropertyAccessExpression(node) ? `${holder}.${node.name.text}` : null;
  }

  #nameValues(name: ts.BindingName, value: ValuePath | null) {
    if (ts.isIdentifier(name)) {
      if (!this.#values.has(name.text)) this.#values.set(name.text, value ?? name.text);
      return;
    }
    for (const element of name.elements) {
      if (!ts.isBindingElement(element)) continue;
      const key = element.propertyName ?? element.name;
      const isKeyed = ts.isObjectBindingPattern(name) && !element.dotDotDotToken && ts.isIdentifier(key);
      this.#nameValues(element.name, value !== null && isKeyed ? `${value}.${key.text}` : null);
    }
  }

  #nameOrigins(name: ts.BindingName, origin: Origin) {
    if (!ts.isIdentifier(name)) {
      for (const element of name.elements)
        if (ts.isBindingElement(element)) this.#nameOrigins(element.name, { ...origin, isWhole: false });
    } else if (!this.#origins.has(name.text)) this.#origins.set(name.text, origin);
  }
}
