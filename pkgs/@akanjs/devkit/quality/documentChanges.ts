import { forEachChild, ts } from "../util/typescript";
import { Expressions } from "./expressions";
import { type RefusalTerm, RefusalTerms } from "./refusalTerms";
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

/** With which values of a field, or answer of a method of the document, the code refuses. */
export interface RefusedWhen {
  name: string;
  values: string[] | null;
  /** The answer, where the name is a method's. */
  answer: boolean | null;
  isOfList: boolean;
}

export interface FieldCheck extends FieldUse {
  /** The value it is compared with. */
  equals: ValuePath | null;
  refusedWhen: RefusedWhen;
  /** What all holds where it refuses, itself included. */
  together: RefusedWhen[];
}

/** `given` is made of nothing but what the caller gave; `made` of the document, or of what the code read or waited for. */
export type WrittenValue =
  | { is: "literal"; text: string }
  | { is: "time" }
  | { is: "given"; path: ValuePath | null }
  | { is: "made" };

export interface WrittenField {
  field: string;
  value: WrittenValue;
}

export interface DocumentCall extends FieldUse {
  /** What the caller names a value of the called method. */
  valueOf: (value: ValuePath) => ValuePath | null;
  /** What a value the called method writes is to its caller. */
  writtenBy: (value: WrittenValue) => WrittenValue;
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
  sets: WrittenField[];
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

/** The `branch` runs where the condition is `isTrue`. */
interface Condition {
  node: ts.Expression;
  isTrue: boolean;
  branch: ts.Statement;
}

/** Where a name of the code got its value, `null` for one that has more than one. */
interface Origin {
  from: ts.Expression | null;
  /** Whether it is all of it, not a key taken out of it. */
  isWhole: boolean;
}

/** A `copy` holds the field's value as it was, a `made` one a value built out of it. */
type FieldAlias = FieldPlace & { is: "field" | "copy" | "made" };

/** What code does to the document `isDocument` recognises: `this` in its own method, a loaded one in a service. */
export class DocumentChanges {
  static readonly #inPlace = new Set(["push", "pop", "shift", "unshift", "splice", "sort", "reverse", "fill"]);
  static readonly #picks = new Set(["find", "findLast", "at"]);
  static readonly #perElement = new Set(["forEach", "map", "flatMap"]);
  static readonly #asks = new Set(["some", "every", "includes", "isSame"]);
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
  readonly #scope: ts.Node;
  readonly #path: readonly ts.Node[];
  readonly #isDocument: (node: ts.Expression) => boolean;
  readonly #aliases = new Map<string, FieldAlias>();
  readonly #values = new Map<string, ValuePath>();
  readonly #origins = new Map<string, Origin>();
  readonly #writes: FieldWrite[] = [];
  readonly #calls: { node: ts.CallExpression; name: ts.MemberName }[] = [];
  readonly #checks: Condition[] = [];
  readonly #gates: Condition[] = [];
  readonly #returns: ts.ReturnStatement[] = [];
  readonly #terms = new RefusalTerms((name) => this.#conditionNamed(name));

  /** `path` holds the code that asks for this one, so that helpers which call each other end. */
  constructor(scope: ts.Node, isDocument: (node: ts.Expression) => boolean, path: readonly ts.Node[] = []) {
    this.#scope = scope;
    this.#isDocument = isDocument;
    this.#path = [...path, scope];
    this.#collectAliases(scope);
    this.#collectChanges(scope);
  }

  static isAssignment(node: ts.Node): node is ts.BinaryExpression {
    if (!ts.isBinaryExpression(node)) return false;
    const { kind } = node.operatorToken;
    return kind >= ts.SyntaxKind.FirstAssignment && kind <= ts.SyntaxKind.LastAssignment;
  }

  static isEither({ operatorToken }: ts.BinaryExpression) {
    return DocumentChanges.#either.has(operatorToken.kind);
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

  /** With which values of the fields alone it answers `isTrue`, where all it does is to answer. */
  answeredWith(isTrue: boolean) {
    const { body } = this.#scope as ts.MethodDeclaration;
    const [only, ...more] = body?.statements ?? [];
    if (!only || more.length || !ts.isReturnStatement(only) || !only.expression) return new Map<string, string[]>();
    const [first = new Map<string, string[]>(), ...others] = this.#terms
      .waysOf(only.expression, isTrue)
      .map(
        (terms) =>
          new Map(
            this.#readsOf(terms).flatMap(({ name, refusedWhen: { values } }) => (values ? [[name, values]] : [])),
          ),
      );
    return new Map(
      [...first]
        .filter(([name]) => others.every((way) => way.has(name)))
        .map(([name, values]) => [name, [...values, ...others.flatMap((way) => way.get(name) ?? [])]]),
    );
  }

  all() {
    return this.#changesOf(() => true);
  }

  /** The conditions of the branches `isMeant` picks, each with the values that keep the code out of it. */
  gates(isMeant: (branch: ts.Statement) => boolean): FieldChanges {
    const gates = this.#gates.filter(({ branch }) => isMeant(branch));
    return { ...this.all(), checks: gates.flatMap(({ node, isTrue }) => this.#checksIn(node, !isTrue)) };
  }

  before(node: ts.Node) {
    return this.#changesOf((one) => one.end <= node.getStart());
  }

  after(node: ts.Node) {
    return this.#changesOf((one) => one.getStart() >= node.end);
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
      checks: this.#checks
        .filter(({ node }) => isMeant(node))
        .flatMap(({ node, isTrue }) => this.#checksIn(node, isTrue)),
      writes: new Set(writes.map(({ field }) => field)),
      remakes: writes.flatMap(({ field, from }) => (from ? this.#useOf(field, from) : [])),
      given: writes.flatMap(({ field, value: written }) => {
        const value = written && this.#callersValue(written);
        return value ? { field, value } : [];
      }),
      sets: writes.map(({ field, value }) => ({ field, value: value ? this.#writtenAs(value) : { is: "made" } })),
      calls: this.#calls
        .filter(({ node }) => isMeant(node))
        .map(({ node, name }) => ({
          ...this.#useOf(name.text, name),
          valueOf: (value) => this.#valueGiven(node, value),
          writtenBy: (value) => this.#writtenBy(node, value),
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

  #checksIn(condition: ts.Expression, isTrue: boolean): FieldCheck[] {
    return this.#terms.waysOf(condition, isTrue).flatMap((terms) => {
      const reads = this.#readsOf(terms);
      return reads.map(({ name, node, since, refusedWhen }) => ({
        ...this.#useOf(name, since),
        equals: this.#comparedWith(node),
        refusedWhen,
        together: reads.map((read) => read.refusedWhen),
      }));
    });
  }

  #readsOf(terms: RefusalTerm[]) {
    return terms.flatMap((term) => {
      const asked = Expressions.unwrap(term.node);
      const { isTrue, isOfList } = term;
      return this.#readsIn(term.node).map((read) => {
        const isAnswer = asked === read.node || (ts.isCallExpression(asked) && asked.expression === read.node);
        const refusedWhen: RefusedWhen = {
          name: read.name,
          values: read.isWhole ? RefusalTerms.valuesOf(term, read.node) : null,
          answer: isAnswer ? isTrue : null,
          isOfList,
        };
        return { ...read, refusedWhen };
      });
    });
  }

  #conditionNamed(name: string) {
    const origin = this.#origins.get(name);
    if (!origin?.from || !origin.isWhole) return undefined;
    const node = Expressions.unwrap(origin.from);
    const isCondition =
      (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) ||
      (ts.isBinaryExpression(node) && !DocumentChanges.isAssignment(node)) ||
      (ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        DocumentChanges.#asks.has(node.expression.name.text));
    return isCondition ? node : undefined;
  }

  //* `order.image?.id !== image.id` and `order.at.isSame(at)` ask whether the new value differs, as `!==` does.
  #comparedWith(read: ts.Expression) {
    const keys: string[] = [];
    let node = read;
    for (; ts.isPropertyAccessExpression(node.parent) && node.parent.expression === node; node = node.parent)
      keys.push(node.parent.name.text);
    const { parent } = node;
    if (keys.length === 1 && keys[0] === "isSame" && ts.isCallExpression(parent) && parent.arguments[0])
      return this.#callersValue(parent.arguments[0]);
    if (Expressions.equalityOf(parent) === null || !ts.isBinaryExpression(parent)) return null;
    const value = this.#callersValue(parent.left === node ? parent.right : parent.left);
    const isOfKey = keys.length > 0 && value?.endsWith(`.${keys.join(".")}`);
    if (isOfKey) return value?.slice(0, -keys.join(".").length - 1) ?? null;
    return keys.length === 0 || (keys.length === 1 && keys[0] === "id") ? value : null;
  }

  //* `image ?? undefined` writes the value the caller gave, or that there is none, which is what it said.
  #callersValue(expression: ts.Expression) {
    const node = Expressions.unwrap(expression);
    const isOrNothing =
      ts.isBinaryExpression(node) &&
      DocumentChanges.isEither(node) &&
      node.operatorToken.kind !== ts.SyntaxKind.AmpersandAmpersandToken &&
      Expressions.literalOf(node.right) === Expressions.empty;
    return this.#valueOf(isOrNothing ? node.left : node);
  }

  //* A literal is no value here: `status === "paid"` before `status = "paid"` keeps a step from being taken twice.
  #valueOf(expression: ts.Expression): ValuePath | null {
    const node = Expressions.unwrap(expression);
    if (ts.isIdentifier(node)) return this.#values.get(node.text) ?? null;
    const holder = ts.isPropertyAccessExpression(node) ? this.#valueOf(node.expression) : null;
    return holder && ts.isPropertyAccessExpression(node) ? `${holder}.${node.name.text}` : null;
  }

  #argumentAt(call: ts.CallExpression, value: ValuePath) {
    const [parameter = "", ...keys] = value.split(".");
    let given: ts.Expression | undefined = /^\d+$/.test(parameter) ? call.arguments[Number(parameter)] : undefined;
    while (given && keys.length && ts.isObjectLiteralExpression(given)) {
      const key = keys.shift();
      const property: ts.ObjectLiteralElementLike | undefined = given.properties.find(
        ({ name }) => name && ts.isIdentifier(name) && name.text === key,
      );
      given = property && DocumentChanges.#valueIn(property);
    }
    return { given, keys };
  }

  #valueGiven(call: ts.CallExpression, value: ValuePath) {
    const { given, keys } = this.#argumentAt(call, value);
    const found = given && this.#callersValue(given);
    return found ? [found, ...keys].join(".") : null;
  }

  #writtenBy(call: ts.CallExpression, value: WrittenValue): WrittenValue {
    if (value.is !== "given") return value;
    if (!value.path) {
      const kinds = call.arguments.map((one) => this.#writtenAs(one).is);
      return kinds.includes("given") && !kinds.includes("made") ? value : { is: "made" };
    }
    const { given, keys } = this.#argumentAt(call, value.path);
    const written: WrittenValue = given ? this.#writtenAs(given) : { is: "made" };
    if (!keys.length) return written;
    return written.is === "given" ? { is: "given", path: this.#valueGiven(call, value.path) } : { is: "made" };
  }

  #writtenAs(expression: ts.Expression, seen: ts.Node[] = []): WrittenValue {
    const literal = Expressions.literalOf(expression);
    if (literal !== null) return { is: "literal", text: literal };
    if (Expressions.isTimeNow(expression)) return { is: "time" };
    const path = this.#valueOf(expression);
    if (path && DocumentChanges.#isOfParameter(path)) return { is: "given", path };
    const node = Expressions.unwrap(expression);
    const origin = ts.isIdentifier(node) ? this.#origins.get(node.text) : undefined;
    if (origin?.from && origin.isWhole && !seen.includes(node)) return this.#writtenAs(origin.from, [...seen, node]);
    return this.#isGiven(expression) ? { is: "given", path: null } : { is: "made" };
  }

  static #isOfParameter(path: ValuePath) {
    return /^\d/.test(path);
  }

  #isGiven(expression: ts.Expression, seen: ts.Node[] = []): boolean {
    let isGiven = false;
    let isMade = false;
    const visit = (node: ts.Node) => {
      if (ts.isAwaitExpression(node) || node.kind === ts.SyntaxKind.ThisKeyword) isMade = true;
      else if (ts.isIdentifier(node) && !DocumentChanges.#isName(node)) {
        const path = this.#values.get(node.text);
        const origin = this.#origins.get(node.text);
        if (this.#isDocument(node) || this.#aliases.has(node.text)) isMade = true;
        else if (path && DocumentChanges.#isOfParameter(path)) isGiven = true;
        else if (origin?.from && !seen.includes(origin.from) && this.#isGiven(origin.from, [...seen, origin.from]))
          isGiven = true;
        else if (origin) isMade = true;
      }
      if (!isMade) forEachChild(node, visit);
    };
    visit(expression);
    return isGiven && !isMade;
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
        for (const branch of [node.thenStatement, node.elseStatement])
          if (branch)
            (DocumentChanges.#refuses(branch) ? this.#checks : this.#gates).push({
              node: node.expression,
              isTrue: branch === node.thenStatement,
              branch,
            });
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
    if (values) this.#collectSet(node, values);
  }

  #collectSet(node: ts.CallExpression, given: ts.Expression) {
    const values = Expressions.unwrap(given);
    if (ts.isConditionalExpression(values)) {
      this.#collectSet(node, values.whenTrue);
      this.#collectSet(node, values.whenFalse);
      return;
    }
    const helper = this.#helperIn(values);
    if (helper) {
      for (const { field, isMade } of helper.answeredFields)
        this.#writes.push({ node, field, isWhole: field !== "*", from: isMade ? values : null, value: values });
      return;
    }
    for (const property of ts.isObjectLiteralExpression(values) ? values.properties : [null]) {
      const key = property?.name;
      const field = key && (ts.isIdentifier(key) || ts.isStringLiteral(key)) ? key.text : "*";
      const value = (property && DocumentChanges.#valueIn(property)) ?? null;
      this.#writes.push({ node, field, isWhole: field !== "*", from: value && this.#madeFrom(value, field), value });
    }
  }

  //* `Order.added(this, item)` of the class itself: what it is given as the document is read as the document is here.
  #helperIn(call: ts.Expression) {
    if (!ts.isCallExpression(call) || !ts.isPropertyAccessExpression(call.expression)) return null;
    const index = call.arguments.findIndex((one) => this.#isDocument(one));
    const { expression: receiver, name } = call.expression;
    const cls = ts.findAncestor(this.#scope, ts.isClassLike);
    const isOwn = receiver.kind === ts.SyntaxKind.ThisKeyword || receiver.getText() === cls?.name?.text;
    if (index < 0 || !cls || !isOwn) return null;
    const helper = cls.members.find(
      (one): one is ts.MethodDeclaration => ts.isMethodDeclaration(one) && one.name.getText() === name.text,
    );
    const given = helper?.parameters[index]?.name;
    if (!helper || !given || !ts.isIdentifier(given) || this.#path.includes(helper)) return null;
    return new DocumentChanges(helper, (node) => ts.isIdentifier(node) && node.text === given.text, this.#path);
  }

  /** The fields of the objects it answers, and whether each is made from the document's old value of it. */
  get answeredFields() {
    return this.#returns.flatMap(({ expression }) => {
      const values = expression && Expressions.unwrap(expression);
      if (!values || !ts.isObjectLiteralExpression(values)) return [{ field: "*", isMade: false }];
      return values.properties.map((property) => {
        const field = property.name && ts.isIdentifier(property.name) ? property.name.text : "*";
        const value = DocumentChanges.#valueIn(property);
        return { field, isMade: !!value && !!this.#madeFrom(value, field) };
      });
    });
  }

  isAnswerMadeFrom(field: string) {
    return this.#returns.some(({ expression }) => !!expression && !!this.#madeFrom(expression, field));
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
      if (ts.isVariableDeclaration(node)) {
        const isKept = !!(node.parent.flags & ts.NodeFlags.Const) && !!node.initializer;
        this.#nameOrigins(node.name, { from: isKept ? (node.initializer ?? null) : null, isWhole: true });
      }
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

  #nameOrigins(name: ts.BindingName, origin: Origin) {
    if (!ts.isIdentifier(name)) {
      for (const element of name.elements)
        if (ts.isBindingElement(element)) this.#nameOrigins(element.name, { ...origin, isWhole: false });
    } else if (!this.#origins.has(name.text)) this.#origins.set(name.text, origin);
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
    const node = Expressions.unwrap(expression);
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
      return { name: node.name.text, node, since: node, isWhole: true };
    const alias = ts.isIdentifier(node) && !DocumentChanges.#isName(node) ? this.#aliases.get(node.text) : null;
    if (!alias) return null;
    return { name: alias.field, node, since: alias.since, isWhole: alias.is === "field" && alias.at === "whole" };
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
    const reads: { name: string; node: ts.Expression; since: ts.Node; isWhole: boolean }[] = [];
    const visit = (node: ts.Node) => {
      const read = ts.isExpression(node) ? this.#fieldRead(node) : null;
      if (read) reads.push(read);
      forEachChild(node, visit);
    };
    visit(root);
    return reads;
  }

  #madeFrom(value: ts.Expression, field: string): ts.Node | null {
    const read = this.#readsIn(value).find(({ name, node }) => name === field && !this.#isKept(node, value));
    if (read) return read.since;
    const helper = this.#helperIn(Expressions.unwrap(value));
    return helper?.isAnswerMadeFrom(field) ? value : null;
  }

  //? `this.x ?? now` and `isNew ? now : this.x` leave the old value as it is; `this.x === next ? "" : next` turns it.
  #isKept(read: ts.Expression, value: ts.Expression) {
    let isWhole = !ts.isIdentifier(read) || this.#aliases.get(read.text)?.is !== "made";
    for (let node: ts.Node = read; node !== value; node = node.parent) {
      const { parent } = node;
      if (ts.isConditionalExpression(parent) && parent.condition === node)
        return [parent.whenTrue, parent.whenFalse].some((one) => Expressions.unwrap(one).getText() === read.getText());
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
