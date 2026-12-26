import { forEachChild, ts } from "../util/typescript";

export interface FieldChanges {
  reads: Set<string>;
  /** Read by a condition that ends in a refusal. */
  checks: Set<string>;
  /** `*` is among them where a value it cannot read names the fields. */
  writes: Set<string>;
  /** Written with a value made from the one it had. */
  remakes: Set<string>;
  calls: Set<string>;
}

interface FieldPlace {
  field: string;
  /** `whole` is the field, `part` a key of its object and `element` an entry of its list. */
  at: "whole" | "part" | "element";
}

/** A `copy` holds the field's value as it was, a `made` one a value built out of it. */
type FieldAlias = FieldPlace & { is: "field" | "copy" | "made" };

/** What code does to the document `isDocument` recognises: `this` in its own method, a loaded one in a service. */
export class DocumentChanges {
  static readonly #inPlace = new Set(["push", "pop", "shift", "unshift", "splice", "sort", "reverse", "fill"]);
  static readonly #picks = new Set(["find", "findLast", "at"]);
  static readonly #perElement = new Set(["forEach", "map", "flatMap"]);
  static readonly #keeps = new Set([
    ts.SyntaxKind.QuestionQuestionEqualsToken,
    ts.SyntaxKind.BarBarEqualsToken,
    ts.SyntaxKind.AmpersandAmpersandEqualsToken,
  ]);
  static readonly #either = new Set([
    ts.SyntaxKind.QuestionQuestionToken,
    ts.SyntaxKind.BarBarToken,
    ts.SyntaxKind.AmpersandAmpersandToken,
  ]);
  readonly #isDocument: (node: ts.Expression) => boolean;
  readonly #aliases = new Map<string, FieldAlias>();

  constructor(scope: ts.Node, isDocument: (node: ts.Expression) => boolean) {
    this.#isDocument = isDocument;
    this.#collectAliases(scope);
  }

  static unwrap(node: ts.Expression): ts.Expression {
    return ts.isParenthesizedExpression(node) ||
      ts.isAwaitExpression(node) ||
      ts.isNonNullExpression(node) ||
      ts.isAsExpression(node) ||
      ts.isSatisfiesExpression(node)
      ? DocumentChanges.unwrap(node.expression)
      : node;
  }

  static isAssignment(node: ts.Node): node is ts.BinaryExpression {
    if (!ts.isBinaryExpression(node)) return false;
    const { kind } = node.operatorToken;
    return kind >= ts.SyntaxKind.FirstAssignment && kind <= ts.SyntaxKind.LastAssignment;
  }

  static isInPlace(method: string) {
    return DocumentChanges.#inPlace.has(method);
  }

  in(node: ts.Node): FieldChanges {
    const changes: FieldChanges = {
      reads: new Set(),
      checks: new Set(),
      writes: new Set(),
      remakes: new Set(),
      calls: new Set(),
    };
    const conditions: ts.Expression[] = [];
    const given = new Set<string>();
    const visit = (child: ts.Node) => {
      this.#read(child, changes, given);
      if (ts.isIfStatement(child))
        if ([child.thenStatement, child.elseStatement].some((branch) => branch && DocumentChanges.#refuses(branch)))
          conditions.push(child.expression);
      forEachChild(child, visit);
    };
    visit(node);
    for (const condition of conditions)
      for (const field of this.#fieldsIn(condition, (read) => !this.#isAlreadySo(read, given)))
        changes.checks.add(field);
    return changes;
  }

  //* `if (this.name === name) throw` before `this.name = name` asks whether there is anything to do.
  #isAlreadySo(read: ts.Expression, given: ReadonlySet<string>) {
    const { parent } = read;
    if (!ts.isBinaryExpression(parent)) return false;
    const isEqual = [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken].includes(
      parent.operatorToken.kind,
    );
    const other = parent.left === read ? parent.right : parent.left;
    return isEqual && ts.isIdentifier(other) && given.has(`${this.#fieldRead(read)} ${other.text}`);
  }

  #read(node: ts.Node, changes: FieldChanges, given: Set<string>) {
    if (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) {
      const isStep = [ts.SyntaxKind.PlusPlusToken, ts.SyntaxKind.MinusMinusToken].includes(node.operator);
      const place = isStep ? this.#placeOf(node.operand) : null;
      if (place) DocumentChanges.#remake(changes, place.field);
    } else if (DocumentChanges.isAssignment(node)) this.#readAssignment(node, changes, given);
    else if (ts.isCallExpression(node)) this.#readCall(node, changes, given);
    if (!ts.isExpression(node)) return;
    const read = this.#fieldRead(node);
    if (read) changes.reads.add(read);
  }

  static #remake(changes: FieldChanges, field: string) {
    changes.writes.add(field);
    changes.remakes.add(field);
  }

  #readAssignment({ left, operatorToken, right }: ts.BinaryExpression, changes: FieldChanges, given: Set<string>) {
    const place = this.#placeOf(left);
    if (!place) return;
    const { field, at } = place;
    changes.writes.add(field);
    if (ts.isIdentifier(right)) given.add(`${field} ${right.text}`);
    if (DocumentChanges.#keeps.has(operatorToken.kind)) return;
    const isPlain = operatorToken.kind === ts.SyntaxKind.EqualsToken;
    if (!isPlain || at === "element" || this.#isMadeFrom(right, field)) changes.remakes.add(field);
  }

  #readCall(call: ts.CallExpression, changes: FieldChanges, given: Set<string>) {
    if (!ts.isPropertyAccessExpression(call.expression)) return;
    const { expression: receiver, name } = call.expression;
    if (!this.#isDocument(receiver)) {
      const place = DocumentChanges.#inPlace.has(name.text) ? this.#placeOf(receiver) : null;
      if (place) DocumentChanges.#remake(changes, place.field);
      return;
    }
    if (name.text !== "set") {
      changes.calls.add(name.text);
      return;
    }
    const [values] = call.arguments;
    if (!values || !ts.isObjectLiteralExpression(values)) {
      changes.writes.add("*");
      return;
    }
    for (const property of values.properties) {
      if (!property.name || !(ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))) {
        changes.writes.add("*");
        continue;
      }
      const field = property.name.text;
      changes.writes.add(field);
      const value = ts.isPropertyAssignment(property)
        ? property.initializer
        : ts.isShorthandPropertyAssignment(property)
          ? property.name
          : null;
      if (value && ts.isIdentifier(value)) given.add(`${field} ${value.text}`);
      if (value && this.#isMadeFrom(value, field)) changes.remakes.add(field);
    }
  }

  //* A service answers `null` or `false` for what is not allowed; a bare `return` or the document says there is no need.
  static #refuses(branch: ts.Statement): boolean {
    const last = ts.isBlock(branch) ? branch.statements.at(-1) : branch;
    if (!last) return false;
    if (ts.isThrowStatement(last)) return true;
    const answer = ts.isReturnStatement(last) ? last.expression?.kind : undefined;
    return answer === ts.SyntaxKind.NullKeyword || answer === ts.SyntaxKind.FalseKeyword;
  }

  #collectAliases(scope: ts.Node) {
    const visit = (node: ts.Node) => {
      if (ts.isVariableDeclaration(node) && node.initializer) this.#aliasDeclared(node.name, node.initializer);
      else if (ts.isForOfStatement(node) && ts.isVariableDeclarationList(node.initializer))
        this.#aliasElement(node.initializer.declarations[0]?.name, node.expression);
      else if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        DocumentChanges.#perElement.has(node.expression.name.text)
      ) {
        const [callback] = node.arguments;
        if (callback && (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)))
          this.#aliasElement(callback.parameters[0]?.name, node.expression.expression);
      }
      forEachChild(node, visit);
    };
    visit(scope);
  }

  #aliasElement(name: ts.BindingName | undefined, list: ts.Expression) {
    const place = this.#placeOf(list);
    if (place && name && ts.isIdentifier(name))
      this.#aliases.set(name.text, { field: place.field, at: "element", is: "field" });
  }

  #aliasDeclared(name: ts.BindingName, initializer: ts.Expression) {
    if (ts.isObjectBindingPattern(name)) {
      if (this.#isDocument(initializer))
        for (const { name: local, propertyName } of name.elements)
          if (ts.isIdentifier(local))
            this.#aliases.set(local.text, {
              field: propertyName && ts.isIdentifier(propertyName) ? propertyName.text : local.text,
              at: "whole",
              is: "field",
            });
      return;
    }
    if (!ts.isIdentifier(name)) return;
    const place = this.#placeOf(initializer);
    if (place) {
      this.#aliases.set(name.text, { ...place, is: "field" });
      return;
    }
    const [field] = this.#fieldsIn(initializer);
    if (field)
      this.#aliases.set(name.text, { field, at: "whole", is: this.#isMadeFrom(initializer, field) ? "made" : "copy" });
  }

  #placeOf(expression: ts.Expression): FieldPlace | null {
    const node = DocumentChanges.unwrap(expression);
    if (ts.isIdentifier(node)) {
      const alias = this.#aliases.get(node.text);
      return alias?.is === "field" ? { field: alias.field, at: alias.at } : null;
    }
    if (ts.isBinaryExpression(node))
      return node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken ? this.#placeOf(node.left) : null;
    if (ts.isPropertyAccessExpression(node)) {
      if (this.#isDocument(node.expression)) return { field: node.name.text, at: "whole" };
      const inner = this.#placeOf(node.expression);
      return inner && { field: inner.field, at: inner.at === "element" ? "element" : "part" };
    }
    const isPick =
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      DocumentChanges.#picks.has(node.expression.name.text);
    const list = ts.isElementAccessExpression(node) ? node.expression : isPick ? node.expression.expression : null;
    const inner = list && this.#placeOf(list);
    return inner && { field: inner.field, at: "element" };
  }

  #fieldRead(node: ts.Expression) {
    if (ts.isPropertyAccessExpression(node) && this.#isDocument(node.expression)) return node.name.text;
    if (!ts.isIdentifier(node) || DocumentChanges.#isName(node)) return null;
    return this.#aliases.get(node.text)?.field ?? null;
  }

  static #isName(node: ts.Identifier) {
    const { parent } = node;
    return (
      ((ts.isPropertyAccessExpression(parent) || ts.isPropertyAssignment(parent)) && parent.name === node) ||
      ts.isVariableDeclaration(parent) ||
      ts.isParameter(parent) ||
      ts.isBindingElement(parent)
    );
  }

  #fieldsIn(root: ts.Expression, counts: (read: ts.Expression) => boolean = () => true) {
    const fields = new Set<string>();
    const visit = (node: ts.Node) => {
      const field = ts.isExpression(node) ? this.#fieldRead(node) : null;
      if (field && counts(node as ts.Expression)) fields.add(field);
      forEachChild(node, visit);
    };
    visit(root);
    return fields;
  }

  #isMadeFrom(value: ts.Expression, field: string) {
    let isMade = false;
    const visit = (node: ts.Node) => {
      if (isMade) return;
      if (ts.isExpression(node) && this.#fieldRead(node) === field) isMade = !this.#isKept(node, value);
      forEachChild(node, visit);
    };
    visit(value);
    return isMade;
  }

  //? `this.x ?? now` and `isNew ? now : this.x` leave the old value as it is, and a condition only looks at it.
  #isKept(read: ts.Expression, value: ts.Expression) {
    let isWhole = !ts.isIdentifier(read) || this.#aliases.get(read.text)?.is !== "made";
    for (let node: ts.Node = read; node !== value; node = node.parent) {
      const { parent } = node;
      if (ts.isConditionalExpression(parent) && parent.condition === node) return true;
      const isEither =
        ts.isParenthesizedExpression(parent) ||
        ts.isAsExpression(parent) ||
        ts.isNonNullExpression(parent) ||
        ts.isConditionalExpression(parent) ||
        (ts.isBinaryExpression(parent) && DocumentChanges.#either.has(parent.operatorToken.kind));
      if (!isEither) isWhole = false;
    }
    return isWhole;
  }
}
