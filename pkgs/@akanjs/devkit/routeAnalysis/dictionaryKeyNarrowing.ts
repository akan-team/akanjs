import { forEachChild, ts } from "../util/typescript";
import { DictionaryKeyTypes } from "./dictionaryKeyTypes";
import { RuntimeLexicalScope } from "./runtimeLexicalScope";
import { uncast } from "./runtimeSyntax";

export interface DictionaryKeyNarrowingReader {
  isTable: (expression: ts.Expression, names: boolean) => boolean;
  isWritten: (expression: ts.Expression) => boolean;
  /** Every key that starts so can be shown: `memo.error.`. */
  addHead: (head: string) => void;
  addText: (text: string) => void;
}

const equal = new Set([ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken]);
const unequal = new Set([ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken]);
const anyError = ".error.";
//? `/^memo\.error\./`, or `/^\w+\.error\./` for an error of any module; an alternative (`|`) could let anything in.
const headPattern = /^\^(?:([A-Za-z_$][\w$]*)|\\w[+*]|\[\^?[^\]]+\][+*])\\\.((?:[A-Za-z_$][\w$]*\\\.)*)/;

//* What the condition around a key proves of it: a key read from data is one the file writes where it is compared
//* with them (`keys.includes(key)`, `key === "memo.gone"`) or with their start (`key.startsWith("memo.error.")`).
export class DictionaryKeyNarrowing {
  readonly #sourceFile: ts.SourceFile;
  readonly #scope: RuntimeLexicalScope;
  readonly #reader: DictionaryKeyNarrowingReader;
  #written: Set<ts.Identifier> | null = null;
  //? `a === b` asks whether `b` is written, which would ask the same of `a` again.
  #isReading = false;

  constructor(sourceFile: ts.SourceFile, scope: RuntimeLexicalScope, reader: DictionaryKeyNarrowingReader) {
    this.#sourceFile = sourceFile;
    this.#scope = scope;
    this.#reader = reader;
  }

  follows(expression: ts.Expression): boolean {
    const key = uncast(expression);
    if (this.#isReading || !this.#isSteady(key)) return false;
    this.#isReading = true;
    try {
      for (let child: ts.Node = expression; child.parent; child = child.parent)
        if (this.#provenBy(child.parent, child, key)) return true;
      return false;
    } finally {
      this.#isReading = false;
    }
  }

  #provenBy(parent: ts.Node, child: ts.Node, key: ts.Expression): boolean {
    if (ts.isConditionalExpression(parent) && child !== parent.condition)
      return this.#proves(parent.condition, child === parent.whenTrue, key);
    if (ts.isBinaryExpression(parent) && child === parent.right) {
      const operator = parent.operatorToken.kind;
      if (operator === ts.SyntaxKind.AmpersandAmpersandToken) return this.#proves(parent.left, true, key);
      return operator === ts.SyntaxKind.BarBarToken && this.#proves(parent.left, false, key);
    }
    if (ts.isIfStatement(parent) && child !== parent.expression)
      return this.#proves(parent.expression, child === parent.thenStatement, key);
    if (!ts.isBlock(parent) && !ts.isSourceFile(parent)) return false;
    const before = parent.statements.slice(0, parent.statements.indexOf(child as ts.Statement));
    return before.some(
      (statement) =>
        ts.isIfStatement(statement) &&
        !statement.elseStatement &&
        DictionaryKeyNarrowing.#leaves(statement.thenStatement) &&
        this.#proves(statement.expression, false, key),
    );
  }

  static #leaves(statement: ts.Statement): boolean {
    const last = ts.isBlock(statement) ? statement.statements.at(-1) : statement;
    if (!last) return false;
    return ts.isReturnStatement(last) || ts.isThrowStatement(last) || ts.isBreakOrContinueStatement(last);
  }

  #proves(condition: ts.Expression, holds: boolean, key: ts.Expression): boolean {
    const test = uncast(condition);
    if (ts.isPrefixUnaryExpression(test) && test.operator === ts.SyntaxKind.ExclamationToken)
      return this.#proves(test.operand, !holds, key);
    if (ts.isIdentifier(test)) {
      const held = this.#constantOf(test);
      return !!held && held !== test && this.#proves(held, holds, key);
    }
    if (ts.isBinaryExpression(test)) return this.#comparisonProves(test, holds, key);
    return holds && ts.isCallExpression(test) && this.#callProves(test, key);
  }

  #comparisonProves(test: ts.BinaryExpression, holds: boolean, key: ts.Expression): boolean {
    const operator = test.operatorToken.kind;
    const sides = [test.left, test.right];
    const isAnd = operator === ts.SyntaxKind.AmpersandAmpersandToken;
    if (isAnd || operator === ts.SyntaxKind.BarBarToken) {
      //? Both sides are tried for what they add: a key let in by either has to have both counted.
      const proven = sides.map((side) => this.#proves(side, holds, key));
      return isAnd === holds ? proven.some(Boolean) : proven.every(Boolean);
    }
    if (operator === ts.SyntaxKind.InKeyword)
      return holds && this.#isSame(test.left, key) && this.#reader.isTable(test.right, true);
    if (!(holds ? equal : unequal).has(operator)) return false;
    const other = this.#isSame(test.left, key) ? test.right : this.#isSame(test.right, key) ? test.left : null;
    if (!other || !this.#reader.isWritten(other)) return false;
    const text = uncast(other);
    if (ts.isStringLiteralLike(text)) this.#reader.addText(text.text);
    return true;
  }

  #callProves(call: ts.CallExpression, key: ts.Expression): boolean {
    const callee = uncast(call.expression);
    const [first, second] = call.arguments;
    if (!first || !ts.isPropertyAccessExpression(callee)) return false;
    const method = callee.name.text;
    const owner = uncast(callee.expression);
    if (this.#isSame(owner, key)) return DictionaryKeyNarrowing.#isText(first) && this.#startProves(method, first.text);
    if (method === "hasOwn" && second)
      return ts.isIdentifier(owner) && owner.text === "Object" && this.#isSame(second, key)
        ? this.#reader.isTable(first, true)
        : false;
    if (!this.#isSame(first, key)) return false;
    if (method === "test") return ts.isRegularExpressionLiteral(owner) && this.#patternProves(owner.text);
    if (method === "includes") return this.#reader.isTable(owner, false);
    const members = method === "has" ? this.#membersOf(owner) : null;
    return !!members && this.#reader.isTable(members, false);
  }

  #startProves(method: string, text: string): boolean {
    if (method === "includes") return text === anyError;
    if (method !== "startsWith" || !DictionaryKeyTypes.groupHead.test(text)) return false;
    this.#reader.addHead(text);
    return true;
  }

  #patternProves(literal: string): boolean {
    const end = literal.lastIndexOf("/");
    const source = literal.slice(1, end);
    const [matched, module, rest = ""] = source.match(headPattern) ?? [];
    if (!matched || source.includes("|") || /[im]/.test(literal.slice(end + 1))) return false;
    const head = rest.replaceAll("\\.", ".");
    if (!module && !head.startsWith("error.")) return false;
    if (module) this.#reader.addHead(`${module}.${head}`);
    else this.#reader.addText(anyError);
    return true;
  }

  static #isText(node: ts.Expression): node is ts.StringLiteralLike {
    return ts.isStringLiteralLike(node);
  }

  //? `new Set(["memo.gone", …])`, named or in place.
  #membersOf(owner: ts.Expression): ts.Expression | null {
    const held = ts.isIdentifier(owner) ? this.#constantOf(owner) : owner;
    const made = held && uncast(held);
    if (!made || !ts.isNewExpression(made) || !ts.isIdentifier(made.expression)) return null;
    return made.expression.text === "Set" ? (made.arguments?.[0] ?? null) : null;
  }

  #constantOf(identifier: ts.Identifier): ts.Expression | null {
    const declaration = this.#scope.resolve(identifier)?.parent;
    if (!declaration || !ts.isVariableDeclaration(declaration)) return null;
    const isConst = !!(declaration.parent.flags & ts.NodeFlags.Const);
    return isConst ? (declaration.initializer ?? null) : null;
  }

  #isSame(expression: ts.Expression, key: ts.Expression): boolean {
    const node = uncast(expression);
    if (ts.isIdentifier(node) && ts.isIdentifier(key)) {
      const declared = this.#scope.resolve(node);
      return !!declared && declared === this.#scope.resolve(key);
    }
    if (!ts.isPropertyAccessExpression(node) || !ts.isPropertyAccessExpression(key)) return false;
    return node.name.text === key.name.text && this.#isSame(node.expression, uncast(key.expression));
  }

  //? Something the file never assigns again: what a condition proved of it still holds in a callback made after.
  #isSteady(node: ts.Expression): boolean {
    let root = node;
    while (ts.isPropertyAccessExpression(root)) root = uncast(root.expression);
    if (!ts.isIdentifier(root)) return false;
    const declared = this.#scope.resolve(root);
    if (!declared) return false;
    this.#written ??= this.#assigned();
    return !this.#written.has(declared);
  }

  #assigned(): Set<ts.Identifier> {
    const assigned = new Set<ts.Identifier>();
    const add = (target: ts.Node) => {
      if (ts.isPropertyAccessExpression(target) || ts.isElementAccessExpression(target)) return add(target.expression);
      if (ts.isIdentifier(target)) {
        const declared = RuntimeLexicalScope.isReference(target) ? this.#scope.resolve(target) : null;
        if (declared) assigned.add(declared);
        return;
      }
      forEachChild(target, add);
    };
    const visit = (node: ts.Node) => {
      if (ts.isBinaryExpression(node)) {
        const operator = node.operatorToken.kind;
        if (operator >= ts.SyntaxKind.FirstAssignment && operator <= ts.SyntaxKind.LastAssignment) add(node.left);
      }
      forEachChild(node, visit);
    };
    visit(this.#sourceFile);
    return assigned;
  }
}
