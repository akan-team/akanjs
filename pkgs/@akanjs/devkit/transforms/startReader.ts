import { ts } from "../util/typescript";

/** A name something uses as it starts: `Card` is `{ name: "Card", path: [] }`, `Memo.Unit.Card` has the path `["Unit", "Card"]`. */
export interface StartUse {
  name: string;
  path: string[];
}

export interface StartOpen {
  specifier: string;
  /** The exports drawn of it. */
  names: string[];
}

/** What a piece of code draws or calls as it starts, and what it opens with `import()` then. */
export interface StartRun {
  uses: StartUse[];
  opens: StartOpen[];
}

type FunctionNode = ts.FunctionLikeDeclaration & { body?: ts.ConciseBody };

const runsItsCallback = new Set([
  "queueMicrotask",
  "requestAnimationFrame",
  "requestIdleCallback",
  "setInterval",
  "setTimeout",
  "startTransition",
  "useEffect",
  "useInsertionEffect",
  "useLayoutEffect",
  "useMemo",
  "useState",
]);
const runsItsCallbackAsMethod = new Set([
  "filter",
  "finally",
  "flatMap",
  "forEach",
  "from",
  "map",
  "reduce",
  "then",
  ...runsItsCallback,
]);
const keepsItsCallback = new Set(["useCallback", "useEffectEvent"]);
const startOperators = new Set([
  ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.QuestionQuestionToken,
]);

/**
 * Reads what code does as it starts, before anybody acts: what a component draws, the hooks it calls and what its
 * effects do. What stands under a condition is left out, and so is a function that is only handed on, as a handler is.
 */
export class StartReader {
  readonly #uses = new Map<string, StartUse>();
  readonly #opens = new Map<string, StartOpen>();
  readonly #locals = new Map<string, ts.Expression | FunctionNode>();
  readonly #entered = new Set<ts.Node>();

  static body(node: FunctionNode | ts.Statement | ts.Expression): StartRun {
    const reader = new StartReader();
    if (StartReader.isFunction(node)) reader.#enter(node);
    else reader.#visit(node);
    return reader.#run();
  }

  /** The value a name is declared with, once the name is drawn or called. */
  static value(expression: ts.Expression): StartRun {
    const reader = new StartReader();
    reader.#use(expression);
    return reader.#run();
  }

  static classBody(node: ts.ClassLikeDeclaration): StartRun {
    const reader = new StartReader();
    for (const member of node.members) {
      if (ts.isConstructorDeclaration(member)) reader.#enter(member);
      else if (ts.isPropertyDeclaration(member) && !ts.isFunctionLike(member.initializer)) {
        if (member.initializer) reader.#visit(member.initializer);
      } else if (ts.isMethodDeclaration(member) && /^(?:render|componentDidMount)$/.test(member.name.getText()))
        reader.#enter(member);
    }
    return reader.#run();
  }

  static isFunction(node: ts.Node | undefined): node is FunctionNode {
    return !!node && ts.isFunctionLike(node) && "body" in node;
  }

  static bare(expression: ts.Expression): ts.Expression {
    let bare = expression;
    while (
      ts.isParenthesizedExpression(bare) ||
      ts.isAsExpression(bare) ||
      ts.isSatisfiesExpression(bare) ||
      ts.isNonNullExpression(bare) ||
      ts.isAwaitExpression(bare)
    )
      bare = bare.expression;
    return bare;
  }

  /** `Memo.Unit.Card`, or null for anything but names joined by dots. */
  static nameOf(expression: ts.Node): StartUse | null {
    if (ts.isIdentifier(expression)) return { name: expression.text, path: [] };
    if (!ts.isPropertyAccessExpression(expression)) return null;
    const base = StartReader.nameOf(expression.expression);
    return base && { name: base.name, path: [...base.path, expression.name.text] };
  }

  #run(): StartRun {
    return { uses: [...this.#uses.values()], opens: [...this.#opens.values()] };
  }

  #enter(node: FunctionNode): void {
    if (this.#entered.has(node) || !node.body) return;
    this.#entered.add(node);
    if (ts.isBlock(node.body)) this.#block(node.body.statements);
    else this.#visit(node.body);
  }

  //? What follows `if (…) return` hangs on that condition. In a component only `return null` ends it: a skeleton returned
  //? first is what stands there until the rest is drawn.
  #block(statements: readonly ts.Statement[]): void {
    const last = statements.at(-1);
    const draws = !!last && ts.isReturnStatement(last) && StartReader.#isElement(last.expression);
    for (const statement of statements) this.#remember(statement);
    for (const statement of statements) {
      this.#visit(statement);
      if (ts.isReturnStatement(statement) || ts.isThrowStatement(statement)) return;
      if (ts.isIfStatement(statement) && StartReader.#leaves(statement.thenStatement, draws)) return;
    }
  }

  static #isElement(expression: ts.Expression | undefined): boolean {
    const value = expression && StartReader.bare(expression);
    return !!value && (ts.isJsxElement(value) || ts.isJsxSelfClosingElement(value) || ts.isJsxFragment(value));
  }

  static #leaves(statement: ts.Statement, draws: boolean): boolean {
    const last = ts.isBlock(statement) ? statement.statements.at(-1) : statement;
    if (!last) return false;
    if (ts.isThrowStatement(last) || ts.isContinueStatement(last) || ts.isBreakStatement(last)) return true;
    if (!ts.isReturnStatement(last)) return false;
    return !draws || !last.expression || /^(?:null|undefined|false)$/.test(last.expression.getText());
  }

  #remember(statement: ts.Statement): void {
    if (ts.isFunctionDeclaration(statement) && statement.name) this.#locals.set(statement.name.text, statement);
    if (!ts.isVariableStatement(statement)) return;
    for (const { name, initializer } of statement.declarationList.declarations) {
      if (!ts.isIdentifier(name) || !initializer) continue;
      const value = StartReader.bare(initializer);
      if (StartReader.isFunction(value) || StartReader.nameOf(value) || ts.isConditionalExpression(value))
        this.#locals.set(name.text, value);
      else if (ts.isCallExpression(value) && keepsItsCallback.has(StartReader.#calledOf(value))) {
        const [kept] = value.arguments;
        if (StartReader.isFunction(kept)) this.#locals.set(name.text, kept);
      }
    }
  }

  /** What is drawn or called: a name leads on to its declaration, a wrapper such as `memo(…)` to what it wraps. */
  #use(expression: ts.Expression): void {
    const value = StartReader.bare(expression);
    if (StartReader.isFunction(value)) return this.#enter(value);
    const named = StartReader.nameOf(value);
    if (named) return this.#useName(named);
    if (ts.isConditionalExpression(value)) {
      this.#use(value.whenTrue);
      this.#use(value.whenFalse);
    } else if (ts.isCallExpression(value) || ts.isNewExpression(value)) {
      this.#visit(value);
      for (const argument of value.arguments ?? [])
        if (StartReader.isFunction(argument) || StartReader.nameOf(argument) || ts.isCallExpression(argument))
          this.#use(argument);
    } else this.#visit(value);
  }

  #useName(use: StartUse): void {
    const local = this.#locals.get(use.name);
    if (!local) {
      this.#uses.set([use.name, ...use.path].join("."), use);
      return;
    }
    if (StartReader.isFunction(local)) return this.#enter(local);
    if (this.#entered.has(local)) return;
    this.#entered.add(local);
    const named = StartReader.nameOf(local);
    if (named) this.#useName({ name: named.name, path: [...named.path, ...use.path] });
    else this.#use(local);
  }

  #visit(node: ts.Node): void {
    if (ts.isTypeNode(node) || ts.isFunctionLike(node) || ts.isClassLike(node)) return;
    if (ts.isBlock(node)) return this.#block(node.statements);
    if (ts.isIfStatement(node)) return this.#visit(node.expression);
    if (ts.isSwitchStatement(node)) return this.#visit(node.expression);
    if (ts.isConditionalExpression(node)) return this.#visit(node.condition);
    if (ts.isTryStatement(node)) {
      this.#visit(node.tryBlock);
      if (node.finallyBlock) this.#visit(node.finallyBlock);
      return;
    }
    if (ts.isBinaryExpression(node) && startOperators.has(node.operatorToken.kind)) return this.#visit(node.left);
    if (ts.isCallExpression(node)) return this.#call(node);
    if (ts.isJsxOpeningLikeElement(node)) this.#element(node);
    else node.forEachChild((child) => this.#visit(child));
  }

  #element({ tagName, attributes }: ts.JsxOpeningLikeElement): void {
    const named = StartReader.nameOf(tagName);
    if (named && (named.path.length > 0 || /^[A-Z_$]/.test(named.name))) this.#useName(named);
    for (const attribute of attributes.properties) {
      if (ts.isJsxSpreadAttribute(attribute)) {
        this.#visit(attribute.expression);
        continue;
      }
      const value = attribute.initializer;
      if (!value) continue;
      const handed = ts.isJsxExpression(value) ? value.expression : value;
      if (StartReader.isFunction(handed)) {
        if (/^render/.test(attribute.name.getText())) this.#enter(handed);
      } else if (handed) this.#visit(handed);
    }
  }

  static #calledOf({ expression }: ts.CallExpression | ts.NewExpression): string {
    return StartReader.nameOf(expression)?.path.at(-1) ?? StartReader.nameOf(expression)?.name ?? "";
  }

  #call(node: ts.CallExpression): void {
    if (node.expression.kind === ts.SyntaxKind.ImportKeyword) return this.#open(node, ["default"]);
    const callee = StartReader.bare(node.expression);
    if (StartReader.isFunction(callee)) this.#enter(callee);
    const named = StartReader.nameOf(callee);
    if (named) this.#useName(named);
    else if (ts.isPropertyAccessExpression(callee)) this.#visitReceiver(callee, node);
    else if (!StartReader.isFunction(callee)) this.#visit(callee);
    const called = ts.isPropertyAccessExpression(callee) ? callee.name.text : (named?.name ?? "");
    const runs = (ts.isPropertyAccessExpression(callee) ? runsItsCallbackAsMethod : runsItsCallback).has(called);
    for (const argument of node.arguments) {
      const handed = StartReader.bare(argument);
      if (!StartReader.isFunction(handed) && !StartReader.nameOf(handed)) this.#visit(handed);
      else if (runs) this.#use(handed);
    }
  }

  //? `import("./Store").then((m) => m.Init)` draws `Init`, not the file's default export.
  #visitReceiver(callee: ts.PropertyAccessExpression, call: ts.CallExpression): void {
    const receiver = StartReader.bare(callee.expression);
    const [picks] = call.arguments;
    const isOpened = ts.isCallExpression(receiver) && receiver.expression.kind === ts.SyntaxKind.ImportKeyword;
    if (!isOpened || callee.name.text !== "then" || !StartReader.isFunction(picks)) return this.#visit(receiver);
    this.#open(receiver, StartReader.#pickedBy(picks));
  }

  static #pickedBy(picks: FunctionNode): string[] {
    const [taken] = picks.parameters;
    if (!taken || !picks.body) return ["default"];
    if (ts.isObjectBindingPattern(taken.name))
      return taken.name.elements.map(({ propertyName, name }) => (propertyName ?? name).getText());
    const module = taken.name.getText();
    const names = new Set<string>();
    const read = (node: ts.Node): void => {
      if (ts.isPropertyAccessExpression(node) && node.expression.getText() === module) names.add(node.name.text);
      node.forEachChild(read);
    };
    read(picks.body);
    return names.size > 0 ? [...names] : ["default"];
  }

  #open({ arguments: [target] }: ts.CallExpression, names: string[]): void {
    if (!target || !ts.isStringLiteralLike(target)) return;
    const known = this.#opens.getOrInsertComputed(target.text, () => ({ specifier: target.text, names: [] }));
    known.names.push(...names.filter((name) => !known.names.includes(name)));
  }
}
