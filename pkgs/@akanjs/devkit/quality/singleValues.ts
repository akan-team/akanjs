import { ts } from "../util/typescript";
import { Expressions } from "./expressions";

const singleTypeNames = new Set(["ID", "String", "Int", "Float", "Number", "Boolean", "Date", "Dayjs"]);
const singleKinds = new Set([ts.SyntaxKind.StringKeyword, ts.SyntaxKind.NumberKeyword, ts.SyntaxKind.BooleanKeyword]);
const noValueKinds = new Set([ts.SyntaxKind.NullKeyword, ts.SyntaxKind.UndefinedKeyword]);

/** Whether an expression is one value and no list, as far as its own file says; `false` where it does not say. */
export class SingleValues {
  static readonly #mostSteps = 5;

  static isOne(expression: ts.Expression, steps = 0): boolean {
    const node = Expressions.unwrap(expression);
    const literal = Expressions.literalOf(node);
    if (literal !== null) return literal !== Expressions.empty;
    if (ts.isTemplateExpression(node)) return true;
    if (ts.isPropertyAccessExpression(node)) return node.name.text === "id";
    if (ts.isConditionalExpression(node))
      return SingleValues.isOne(node.whenTrue, steps) && SingleValues.isOne(node.whenFalse, steps);
    if (!ts.isIdentifier(node) || steps > SingleValues.#mostSteps) return false;
    const declared = SingleValues.#declarationOf(node);
    if (!declared) return false;
    if (declared.type) return SingleValues.#isOneType(declared.type);
    if (ts.isParameter(declared)) return SingleValues.#isArgument(declared);
    return !!declared.initializer && SingleValues.isOne(declared.initializer, steps + 1);
  }

  static #declarationOf({ text, parent }: ts.Identifier) {
    for (let at: ts.Node = parent; !ts.isSourceFile(at); at = at.parent) {
      if (ts.isFunctionLike(at)) {
        const given = at.parameters.find(({ name }) => ts.isIdentifier(name) && name.text === text);
        if (given) return given;
        if (at.parameters.some(({ name }) => !ts.isIdentifier(name) && SingleValues.#binds(name, text))) return null;
      }
      if (!ts.isBlock(at)) continue;
      const found = at.statements
        .flatMap((one) => (ts.isVariableStatement(one) ? [...one.declarationList.declarations] : []))
        .find(({ name }) => (ts.isIdentifier(name) ? name.text === text : SingleValues.#binds(name, text)));
      if (found) return ts.isIdentifier(found.name) && !SingleValues.#isLet(found) ? found : null;
    }
    return null;
  }

  static #isLet({ parent }: ts.VariableDeclaration) {
    return !(parent.flags & ts.NodeFlags.Const);
  }

  static #binds(name: ts.BindingName, text: string): boolean {
    if (ts.isIdentifier(name)) return name.text === text;
    return name.elements.some((one) => ts.isBindingElement(one) && SingleValues.#binds(one.name, text));
  }

  static #isOneType(type: ts.TypeNode): boolean {
    if (ts.isUnionTypeNode(type)) {
      const held = type.types.filter(
        (one) => !noValueKinds.has(ts.isLiteralTypeNode(one) ? one.literal.kind : one.kind),
      );
      return held.length > 0 && held.every((one) => SingleValues.#isOneType(one));
    }
    if (ts.isTypeReferenceNode(type)) return singleTypeNames.has(type.typeName.getText());
    return singleKinds.has(type.kind) || ts.isLiteralTypeNode(type);
  }

  /** `(tag, q) => …` of a filter: the first is what `.arg("tag", String)` declares. */
  static #isArgument(parameter: ts.ParameterDeclaration) {
    const callback = parameter.parent;
    const query = callback.parent;
    if (!ts.isCallExpression(query) || !ts.isPropertyAccessExpression(query.expression)) return false;
    if (query.expression.name.text !== "query") return false;
    const types: (ts.Expression | undefined)[] = [];
    let at: ts.Expression = query.expression.expression;
    while (ts.isCallExpression(at) && ts.isPropertyAccessExpression(at.expression)) {
      if (["arg", "opt"].includes(at.expression.name.text)) types.unshift(at.arguments[1]);
      at = at.expression.expression;
    }
    const type = types[callback.parameters.indexOf(parameter)];
    return !!type && ts.isIdentifier(type) && type.text !== "Any";
  }
}
