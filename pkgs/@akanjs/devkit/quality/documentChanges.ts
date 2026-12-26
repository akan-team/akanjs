import { forEachChild, ts } from "../util/typescript";
import { RunOrder } from "./runOrder";

/** One use of a field, or of a method of the document that uses it. */
export interface FieldUse {
  name: string;
  /** The fields that surely have a new value by then, and the methods that surely ran. */
  after: ReadonlySet<string>;
  /** The fields written later, and the methods that run later. */
  before: ReadonlySet<string>;
}

/** A value by its names, a parameter of the method by its position: `data.title` of `(id, data)` is `1.title`. */
export type ValuePath = string;

export interface GivenField {
  field: string;
  value: ValuePath;
}

export interface FieldCheck extends FieldUse {
  /** The value it is compared with. */
  equals: ValuePath | null;
}

export interface DocumentCall extends FieldUse {
  /** What the caller names a value of the called method. */
  valueOf: (value: ValuePath) => ValuePath | null;
}

export interface FieldChanges {
  reads: Set<string>;
  /** Read by a condition that ends in a refusal. */
  checks: FieldCheck[];
  /** `*` is among them where a value it cannot read names the fields. */
  writes: Set<string>;
  /** Written with a value made from the one it had. */
  remakes: FieldUse[];
  /** Written with a value as the code was given it. */
  given: GivenField[];
  calls: DocumentCall[];
}

interface FieldPlace {
  field: string;
  /** `whole` is the field, `part` a key of its object and `element` an entry of its list. */
  at: "whole" | "part" | "element";
  /** Where the code took it from the document. */
  since: ts.Node;
}

interface FieldWrite {
  node: ts.Node;
  field: string;
  /** Whether the field has nothing of its old value left, or has it in the new one alone. */
  isWhole: boolean;
  /** Where the old value it is made from was read. */
  from: ts.Node | null;
  value: ts.Expression | null;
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
  static readonly #equals = new Set([
    ts.SyntaxKind.EqualsEqualsToken,
    ts.SyntaxKind.EqualsEqualsEqualsToken,
    ts.SyntaxKind.ExclamationEqualsToken,
    ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ]);
  readonly #scope: ts.Node;
  readonly #isDocument: (node: ts.Expression) => boolean;
  readonly #aliases = new Map<string, FieldAlias>();
  readonly #values = new Map<string, ValuePath>();
  readonly #writes: FieldWrite[] = [];
  readonly #calls: { node: ts.CallExpression; name: ts.MemberName }[] = [];
  readonly #checks: ts.Expression[] = [];
  readonly #returns: ts.ReturnStatement[] = [];

  constructor(scope: ts.Node, isDocument: (node: ts.Expression) => boolean) {
    this.#scope = scope;
    this.#isDocument = isDocument;
    this.#collectAliases(scope);
    this.#collectChanges(scope);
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

  /** What surely has a new value once the whole of it ran, by fields and methods. */
  get replaced() {
    const isDone = ({ node }: { node: ts.Node }) => RunOrder.isDoneBy(node, this.#scope, this.#returns);
    return new Set([
      ...this.#writes.filter((write) => write.isWhole && isDone(write)).map(({ field }) => field),
      ...this.#calls.filter(isDone).map(({ name }) => name.text),
    ]);
  }

  all() {
    return this.#changesOf(() => true);
  }

  /** What this one expression does, not what stands inside it. */
  at(node: ts.Node) {
    return this.#changesOf((one) => one === node);
  }

  #changesOf(isMeant: (node: ts.Node) => boolean): FieldChanges {
    const writes = this.#writes.filter(({ node }) => isMeant(node));
    const reads = isMeant(this.#scope) ? this.#readsIn(this.#scope) : [];
    return {
      reads: new Set(reads.map(({ name }) => name)),
      checks: this.#checks.filter(isMeant).flatMap((condition) =>
        this.#readsIn(condition).map(({ name, node, since }) => ({
          ...this.#useOf(name, since),
          equals: this.#comparedWith(node),
        })),
      ),
      writes: new Set(writes.map(({ field }) => field)),
      remakes: writes.flatMap(({ field, from }) => (from ? this.#useOf(field, from) : [])),
      given: writes.flatMap(({ field, value: written }) => {
        const value = written && this.#valueOf(written);
        return value ? { field, value } : [];
      }),
      calls: this.#calls
        .filter(({ node }) => isMeant(node))
        .map(({ node, name }) => ({
          ...this.#useOf(name.text, name),
          valueOf: (value) => this.#valueGiven(node, value),
        })),
    };
  }

  #useOf(name: string, at: ts.Node): FieldUse {
    //* Once saved, a value can be another request's by the time it is read again.
    const saves = this.#calls.filter(({ node, name: { text } }) => text === "save" && node.end <= at.pos);
    const savedAt = Math.max(0, ...saves.map(({ node }) => node.end));
    const isBefore = ({ node }: { node: ts.Node }) => node.end > savedAt && RunOrder.isBefore(node, at);
    const isLater = ({ node }: { node: ts.Node }) => node.end > at.end;
    return {
      name,
      after: new Set([
        ...this.#writes.filter((write) => write.isWhole && isBefore(write)).map(({ field }) => field),
        ...this.#calls.filter(isBefore).map((call) => call.name.text),
      ]),
      before: new Set([
        ...this.#writes.filter(isLater).map(({ field }) => field),
        ...this.#calls.filter(isLater).map((call) => call.name.text),
      ]),
    };
  }

  #comparedWith(read: ts.Expression) {
    const { parent } = read;
    if (!ts.isBinaryExpression(parent) || !DocumentChanges.#equals.has(parent.operatorToken.kind)) return null;
    return this.#valueOf(parent.left === read ? parent.right : parent.left);
  }

  //* A literal is no value here: `status === "paid"` before `status = "paid"` keeps a step from being taken twice.
  #valueOf(expression: ts.Expression): ValuePath | null {
    const node = DocumentChanges.unwrap(expression);
    if (ts.isIdentifier(node)) return this.#values.get(node.text) ?? null;
    const holder = ts.isPropertyAccessExpression(node) ? this.#valueOf(node.expression) : null;
    return holder && ts.isPropertyAccessExpression(node) ? `${holder}.${node.name.text}` : null;
  }

  #valueGiven(call: ts.CallExpression, value: ValuePath) {
    const [parameter = "", ...keys] = value.split(".");
    let given: ts.Expression | undefined = /^\d+$/.test(parameter) ? call.arguments[Number(parameter)] : undefined;
    while (given && keys.length && ts.isObjectLiteralExpression(given)) {
      const key = keys.shift();
      const property: ts.ObjectLiteralElementLike | undefined = given.properties.find(
        ({ name }) => name && ts.isIdentifier(name) && name.text === key,
      );
      given = property && DocumentChanges.#valueIn(property);
    }
    const found = given && this.#valueOf(given);
    return found ? [found, ...keys].join(".") : null;
  }

  static #valueIn(property: ts.ObjectLiteralElementLike): ts.Expression | undefined {
    if (ts.isPropertyAssignment(property)) return property.initializer;
    return ts.isShorthandPropertyAssignment(property) ? property.name : undefined;
  }

  #collectChanges(scope: ts.Node) {
    const visit = (node: ts.Node, isNested: boolean) => {
      if (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) {
        const isStep = [ts.SyntaxKind.PlusPlusToken, ts.SyntaxKind.MinusMinusToken].includes(node.operator);
        const place = isStep ? this.#placeOf(node.operand) : null;
        if (place) this.#remade(node, place);
      } else if (DocumentChanges.isAssignment(node)) this.#collectAssignment(node);
      else if (ts.isCallExpression(node)) this.#collectCall(node);
      else if (ts.isIfStatement(node)) {
        if ([node.thenStatement, node.elseStatement].some((branch) => branch && DocumentChanges.#refuses(branch)))
          this.#checks.push(node.expression);
      } else if (ts.isReturnStatement(node) && !isNested) this.#returns.push(node);
      forEachChild(node, (child) => visit(child, isNested || (node !== scope && ts.isFunctionLike(node))));
    };
    visit(scope, false);
  }

  #remade(node: ts.Node, { field, at, since }: FieldPlace) {
    this.#writes.push({ node, field, isWhole: at === "whole", from: since, value: null });
  }

  #collectAssignment(node: ts.BinaryExpression) {
    const { left, operatorToken, right } = node;
    const place = this.#placeOf(left);
    if (!place) return;
    const { field, at, since } = place;
    const isKept = DocumentChanges.#keeps.has(operatorToken.kind);
    const isRemade = !isKept && (operatorToken.kind !== ts.SyntaxKind.EqualsToken || at === "element");
    this.#writes.push({
      node,
      field,
      isWhole: at === "whole" && !isKept,
      from: isRemade ? since : isKept ? null : this.#madeFrom(right, field),
      value: at === "whole" ? right : null,
    });
  }

  #collectCall(node: ts.CallExpression) {
    if (!ts.isPropertyAccessExpression(node.expression)) return;
    const { expression: receiver, name } = node.expression;
    if (!this.#isDocument(receiver)) {
      const place = DocumentChanges.#inPlace.has(name.text) ? this.#placeOf(receiver) : null;
      if (place) this.#remade(node, place);
      return;
    }
    if (name.text !== "set") {
      this.#calls.push({ node, name });
      return;
    }
    const [values] = node.arguments;
    for (const property of values && ts.isObjectLiteralExpression(values) ? values.properties : [null]) {
      const key = property?.name;
      const field = key && (ts.isIdentifier(key) || ts.isStringLiteral(key)) ? key.text : "*";
      const value = (property && DocumentChanges.#valueIn(property)) ?? null;
      this.#writes.push({ node, field, isWhole: field !== "*", from: value && this.#madeFrom(value, field), value });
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
      if (ts.isParameter(node) && node.parent === scope && ts.isFunctionLike(scope))
        this.#nameValues(node.name, `${scope.parameters.indexOf(node)}`);
      else if (ts.isVariableDeclaration(node) || ts.isParameter(node)) this.#nameValues(node.name, null);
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

  #aliasElement(name: ts.BindingName | undefined, list: ts.Expression) {
    const place = this.#placeOf(list);
    if (place && name && ts.isIdentifier(name)) this.#aliases.set(name.text, { ...place, at: "element", is: "field" });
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
              since: initializer,
            });
      return;
    }
    if (!ts.isIdentifier(name) || this.#isDocument(initializer)) return;
    const place = this.#placeOf(initializer);
    if (place) {
      this.#aliases.set(name.text, { ...place, is: "field" });
      return;
    }
    const [read] = this.#readsIn(initializer);
    if (!read) return;
    const { name: field, since } = read;
    this.#aliases.set(name.text, {
      field,
      at: "whole",
      since,
      is: this.#madeFrom(initializer, field) ? "made" : "copy",
    });
  }

  #placeOf(expression: ts.Expression): FieldPlace | null {
    const node = DocumentChanges.unwrap(expression);
    if (ts.isIdentifier(node)) {
      const alias = this.#aliases.get(node.text);
      return alias?.is === "field" ? alias : null;
    }
    if (ts.isBinaryExpression(node))
      return node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken ? this.#placeOf(node.left) : null;
    if (ts.isPropertyAccessExpression(node)) {
      if (this.#isDocument(node.expression)) return { field: node.name.text, at: "whole", since: node };
      const inner = this.#placeOf(node.expression);
      return inner && { ...inner, at: inner.at === "element" ? "element" : "part" };
    }
    const isPick =
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      DocumentChanges.#picks.has(node.expression.name.text);
    const list = ts.isElementAccessExpression(node) ? node.expression : isPick ? node.expression.expression : null;
    const inner = list && this.#placeOf(list);
    return inner && { ...inner, at: "element" };
  }

  #fieldRead(node: ts.Expression) {
    if (ts.isPropertyAccessExpression(node) && this.#isDocument(node.expression))
      return { name: node.name.text, node, since: node };
    const alias = ts.isIdentifier(node) && !DocumentChanges.#isName(node) ? this.#aliases.get(node.text) : null;
    return alias ? { name: alias.field, node, since: alias.since } : null;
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

  #readsIn(root: ts.Node) {
    const reads: { name: string; node: ts.Expression; since: ts.Node }[] = [];
    const visit = (node: ts.Node) => {
      const read = ts.isExpression(node) ? this.#fieldRead(node) : null;
      if (read) reads.push(read);
      forEachChild(node, visit);
    };
    visit(root);
    return reads;
  }

  #madeFrom(value: ts.Expression, field: string) {
    return this.#readsIn(value).find(({ name, node }) => name === field && !this.#isKept(node, value))?.since ?? null;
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
