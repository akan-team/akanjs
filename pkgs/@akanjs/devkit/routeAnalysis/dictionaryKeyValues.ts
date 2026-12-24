import { ts } from "../util/typescript";
import { DictionaryConstantKeys, type DictionaryStaticKeys } from "./dictionaryConstantKeys";
import { DictionaryKeyNarrowing } from "./dictionaryKeyNarrowing";
import { DictionaryKeyTypes } from "./dictionaryKeyTypes";
import type { RuntimeLexicalScope } from "./runtimeLexicalScope";
import { inlineFunction, returnsOf, uncast } from "./runtimeSyntax";

export interface DictionaryKeyValueReader {
  addText: (text: string) => void;
  /** Every key that starts so can be shown: `memo.error.`. */
  addHead: (head: string) => void;
  isTranslated: (call: ts.CallExpression) => boolean;
}

const className = /^[A-Z][A-Za-z0-9]*$/;
const tableMethods = new Set(["map", "forEach", "filter", "flatMap", "find", "findLast", "some", "every"]);
const subsetMethods = new Set(["filter", "slice", "sort", "toSorted", "reverse", "toReversed", "concat", "at"]);
const objectReaders = new Set(["keys", "values", "entries"]);
const maxDepth = 24;

//* Whether a value is always a key the file writes: a literal, a template with a literal group, an entry of a table, a
//* typed union, a constant's static, or a value the code around it compared with one.
export class DictionaryKeyValues {
  readonly #scope: RuntimeLexicalScope;
  readonly #reader: DictionaryKeyValueReader;
  readonly #constants: DictionaryConstantKeys;
  readonly #types: DictionaryKeyTypes;
  readonly #narrowing: DictionaryKeyNarrowing;

  constructor(
    sourceFile: ts.SourceFile,
    scope: RuntimeLexicalScope,
    reader: DictionaryKeyValueReader,
    staticKeys: DictionaryStaticKeys | undefined,
  ) {
    this.#scope = scope;
    this.#reader = reader;
    this.#constants = new DictionaryConstantKeys(scope, staticKeys);
    const { addHead, addText } = reader;
    this.#types = new DictionaryKeyTypes(sourceFile, {
      isTable: (expression, depth, names) => this.#isTable(expression, depth, names),
      addHead,
    });
    this.#narrowing = new DictionaryKeyNarrowing(sourceFile, scope, {
      isTable: (expression, names) => this.#isTable(expression, 0, names),
      isWritten: (expression) => this.#follows(expression, 0),
      addHead,
      addText,
    });
  }

  isWritten(expression: ts.Expression): boolean {
    return this.#follows(expression, 0);
  }

  //? The parameter or variable a destructured name comes from.
  static rootOf(node: ts.Node): ts.Node {
    let at: ts.Node = node;
    while (ts.isBindingElement(at) || ts.isObjectBindingPattern(at) || ts.isArrayBindingPattern(at)) at = at.parent;
    return at;
  }

  #follows(expression: ts.Expression, depth: number): boolean {
    if (depth > maxDepth) return false;
    const node = uncast(expression);
    if (ts.isStringLiteralLike(node) || DictionaryKeyValues.#isNoKey(node)) return true;
    return this.#isMade(node, depth) || this.#narrowing.follows(expression);
  }

  #isMade(node: ts.Expression, depth: number): boolean {
    const next = (inner: ts.Expression) => this.#follows(inner, depth + 1);
    if (ts.isTemplateExpression(node)) {
      if (node.head.text.includes(".")) return true;
      const [first] = node.templateSpans;
      return !node.head.text && !!first && first.literal.text.startsWith(".") && next(first.expression);
    }
    if (ts.isConditionalExpression(node)) return next(node.whenTrue) && next(node.whenFalse);
    if (ts.isBinaryExpression(node)) {
      const operator = node.operatorToken.kind;
      if (operator === ts.SyntaxKind.QuestionQuestionToken || operator === ts.SyntaxKind.BarBarToken)
        return next(node.left) && next(node.right);
      if (operator === ts.SyntaxKind.AmpersandAmpersandToken) return next(node.right);
      if (operator !== ts.SyntaxKind.PlusToken) return false;
      const left = uncast(node.left);
      const right = uncast(node.right);
      if (ts.isStringLiteralLike(left)) return left.text.includes(".");
      return next(left) && ts.isStringLiteralLike(right) && right.text.startsWith(".");
    }
    if (ts.isIdentifier(node)) return this.#bindingFollows(node, depth + 1, false);
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node))
      return this.#isTable(node.expression, depth + 1);
    return ts.isCallExpression(node) && this.#addWritten(this.#constants.ofCall(node));
  }

  #addWritten(keys: readonly string[] | null): boolean {
    for (const key of keys ?? []) this.#reader.addText(key);
    return !!keys;
  }

  static #isNoKey(node: ts.Expression): boolean {
    const { kind } = node;
    if (kind === ts.SyntaxKind.NullKeyword || kind === ts.SyntaxKind.FalseKeyword) return true;
    return ts.isIdentifier(node) && node.text === "undefined";
  }

  //? With `names`, the property names are the keys: each one is added to the groups, and a name that is not written fails.
  #isTable(expression: ts.Expression, depth: number, names = false): boolean {
    if (depth > maxDepth) return false;
    const node = uncast(expression);
    const value = (inner: ts.Expression) => this.#isValue(inner, depth + 1);
    if (ts.isArrayLiteralExpression(node))
      return node.elements.every((element) =>
        ts.isSpreadElement(element) ? this.#isTable(element.expression, depth + 1, names) : value(element),
      );
    if (ts.isObjectLiteralExpression(node))
      return node.properties.every((property) => {
        if (names && !this.#addPropertyName(property)) return false;
        if (ts.isPropertyAssignment(property)) return value(property.initializer);
        if (ts.isShorthandPropertyAssignment(property)) return value(property.name);
        if (ts.isSpreadAssignment(property)) return this.#isTable(property.expression, depth + 1, names);
        return ts.isMethodDeclaration(property);
      });
    if (ts.isIdentifier(node)) return this.#bindingFollows(node, depth + 1, true, names);
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node))
      return !names && (this.#addWritten(this.#constants.ofTable(node)) || this.#isTable(node.expression, depth + 1));
    if (!ts.isCallExpression(node)) return false;
    const callee = uncast(node.expression);
    if (!ts.isPropertyAccessExpression(callee)) return false;
    const method = callee.name.text;
    if (ts.isIdentifier(callee.expression) && callee.expression.text === "Object" && objectReaders.has(method))
      return !!node.arguments[0] && this.#isTable(node.arguments[0], depth + 1, method !== "values");
    if (method === "map") return !names && this.#isMapped(node, depth);
    if (!subsetMethods.has(method)) return false;
    const own = this.#isTable(callee.expression, depth + 1, names);
    return own && (method !== "concat" || node.arguments.every((argument) => this.#isTable(argument, depth + 1)));
  }

  #isMapped(call: ts.CallExpression, depth: number): boolean {
    const callback = call.arguments[0] && inlineFunction(call.arguments[0]);
    if (!callback) return false;
    const returned = ts.isBlock(callback.body) ? returnsOf(callback.body) : [callback.body];
    return returned.length > 0 && returned.every((value) => this.#isValue(value, depth + 1));
  }

  #addPropertyName(property: ts.ObjectLiteralElementLike): boolean {
    if (ts.isSpreadAssignment(property)) return true;
    const { name } = property;
    if (ts.isComputedPropertyName(name)) {
      const inner = uncast(name.expression);
      if (!ts.isStringLiteralLike(inner) && !ts.isNumericLiteral(inner)) return false;
      this.#reader.addText(inner.text);
      return true;
    }
    if (ts.isPrivateIdentifier(name)) return false;
    this.#reader.addText(name.text);
    return true;
  }

  //? A value in a table is either text the file writes or something no key is made from (a number, an icon, a handler).
  #isValue(expression: ts.Expression, depth: number): boolean {
    const node = uncast(expression);
    if (
      ts.isNumericLiteral(node) ||
      node.kind === ts.SyntaxKind.TrueKeyword ||
      node.kind === ts.SyntaxKind.FalseKeyword ||
      node.kind === ts.SyntaxKind.NullKeyword ||
      ts.isArrowFunction(node) ||
      ts.isFunctionExpression(node) ||
      ts.isJsxElement(node) ||
      ts.isJsxSelfClosingElement(node) ||
      ts.isJsxFragment(node) ||
      (ts.isIdentifier(node) && (node.text === "undefined" || className.test(node.text))) ||
      (ts.isCallExpression(node) && this.#reader.isTranslated(node))
    )
      return true;
    return this.#follows(node, depth) || this.#isTable(node, depth);
  }

  #bindingFollows(identifier: ts.Identifier, depth: number, asTable: boolean, names = false): boolean {
    const declared = this.#scope.resolve(identifier);
    if (!declared) return false;
    const declaration = declared.parent;
    const root = DictionaryKeyValues.rootOf(declaration);
    if (ts.isParameter(root)) return !names && this.#parameterFollows(root, declaration, depth, asTable);
    if (!ts.isVariableDeclaration(root)) return false;
    const list = root.parent;
    if (ts.isVariableDeclarationList(list) && ts.isForInStatement(list.parent))
      return !asTable && !names && root === declaration && this.#isTable(list.parent.expression, depth + 1, true);
    if (ts.isVariableDeclarationList(list) && ts.isForOfStatement(list.parent))
      return !names && this.#isTable(list.parent.expression, depth + 1);
    if (!names && this.#isTyped(root, declaration, depth, asTable)) return true;
    if (!ts.isVariableDeclarationList(list) || !(list.flags & ts.NodeFlags.Const) || !root.initializer) return false;
    if (root !== declaration) return !names && this.#isTable(root.initializer, depth + 1);
    return asTable ? this.#isTable(root.initializer, depth + 1, names) : this.#follows(root.initializer, depth + 1);
  }

  //? `let key: "memo.gone" | null`, or the state of `useState<"memo.gone" | null>(null)`.
  #isTyped(root: ts.VariableDeclaration, declaration: ts.Node, depth: number, asTable: boolean): boolean {
    if (root === declaration) return !!root.type && this.#types.follows(root.type, depth + 1, asTable);
    const made = root.initializer && uncast(root.initializer);
    if (!made || !ts.isCallExpression(made) || !ts.isArrayBindingPattern(root.name)) return false;
    const { expression, typeArguments } = made;
    const hook = ts.isPropertyAccessExpression(expression) ? expression.name : expression;
    const [state] = typeArguments ?? [];
    if (!state || !ts.isIdentifier(hook) || hook.text !== "useState" || root.name.elements[0] !== declaration)
      return false;
    return this.#types.follows(state, depth + 1, asTable);
  }

  #parameterFollows(parameter: ts.ParameterDeclaration, declaration: ts.Node, depth: number, asTable: boolean) {
    if (parameter.type) {
      const property = ts.isBindingElement(declaration) ? (declaration.propertyName ?? declaration.name) : null;
      if (!property) return this.#types.follows(parameter.type, depth + 1, asTable);
      const member = ts.isIdentifier(property) ? this.#types.memberOf(parameter.type, property.text, depth) : null;
      return !!member && this.#types.follows(member, depth + 1, asTable);
    }
    const callback = parameter.parent;
    const call = callback.parent;
    if (!(ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)) || !ts.isCallExpression(call))
      return false;
    const callee = uncast(call.expression);
    return (
      ts.isPropertyAccessExpression(callee) &&
      tableMethods.has(callee.name.text) &&
      callback.parameters[0] === parameter &&
      this.#isTable(callee.expression, depth + 1)
    );
  }
}
