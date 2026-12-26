import { forEachChild, ts } from "../util/typescript";
import { Expressions } from "./expressions";
import { LoadedDocuments, type PropertyCall } from "./loadedDocuments";
import { type CallSite, type Method, type MethodSite, SavingClasses } from "./savingClasses";

/** A value on its way to an `await`; `isPromise` where the source shows that it is one. */
interface Passed {
  node: ts.Node;
  isPromise: boolean;
}

const { isAsync } = SavingClasses;

/** Finds the calls a method waits for that leave the server: an adapter's, `fetch`, or a service method that makes one. */
export class NetworkWaits {
  //* What akanjs keeps beside the database answers as fast as a read of it does.
  static readonly #near =
    /^(?:(?:Database|Cache|Queue|Websocket|Compress|Logging|Schedule)AdaptorRole|RateLimit|(?:Endpoint|Page)CacheControl)$/;
  static readonly #sleeps = new Set(["sleep", "Bun.sleep"]);
  //* These run their callback once the method went on.
  static readonly #later = new Set(["afterCommit", "forEach", "setTimeout"]);
  static readonly #ofPromise = new Set(["then", "catch", "finally"]);
  static readonly #perItem = new Set([
    "map",
    "flatMap",
    "filter",
    "find",
    "some",
    "every",
    "reduce",
    "slice",
    "forEach",
  ]);
  readonly #classes: SavingClasses;
  readonly #waiting = new Map<Method, boolean>();
  readonly #targets = new Map<Method, (MethodSite | "network")[]>();

  constructor(classes: SavingClasses) {
    this.#classes = classes;
  }

  between({ at, method, call: save }: CallSite, since: ts.Node): ts.CallExpression | null {
    const loop = NetworkWaits.#loopOf(save, since);
    const isBetween = (place: ts.Node) =>
      place.getStart() >= since.end &&
      (place.end <= save.end || (!!loop && NetworkWaits.#holds(loop, place))) &&
      NetworkWaits.#goesOn(place, loop ?? save);
    let found: ts.CallExpression | null = null;
    const visit = (node: ts.Node) => {
      if (found) return;
      if (ts.isCallExpression(node) && this.#leaves(at, node)) {
        const places = NetworkWaits.#waitedAt(node, save, this.#isPromise(at, node));
        if (places.some(isBetween)) found = node;
      }
      forEachChild(node, visit);
    };
    visit(method);
    return found;
  }

  static #holds(outer: ts.Node, inner: ts.Node) {
    return outer.pos <= inner.pos && inner.end <= outer.end;
  }

  //* Of rows read before a loop, each but the first is saved after what the loop waited for with the ones before it.
  static #loopOf(save: ts.Node, since: ts.Node) {
    for (let node = save.parent; node && !ts.isFunctionLike(node); node = node.parent)
      if (ts.isForOfStatement(node))
        return NetworkWaits.#holds(node.statement, save) && !NetworkWaits.#holds(node.statement, since) ? node : null;
    return null;
  }

  #leaves(at: CallSite["at"], call: ts.CallExpression): boolean {
    const target = this.#targetOf(at, call);
    return target === "network" || (!!target && this.#waits(target));
  }

  /** Whether a call leaves the server, or else the method of a service or a model it runs. */
  #targetOf(at: CallSite["at"], call: ts.CallExpression): MethodSite | "network" | null {
    const callee = call.expression;
    if (ts.isIdentifier(callee))
      return callee.text === "fetch" || NetworkWaits.#sleeps.has(callee.text) ? "network" : null;
    if (!LoadedDocuments.isPropertyCall(call)) return null;
    if (NetworkWaits.#sleeps.has(callee.getText())) return "network";
    const field = NetworkWaits.#fieldOf(call);
    const adaptor = field && this.#classes.injectedInto(at, field);
    if (adaptor) return NetworkWaits.#near.test(adaptor) ? null : "network";
    return this.#classes.calledBy(at, call);
  }

  #isPromise(at: CallSite["at"], call: ts.CallExpression) {
    const field = LoadedDocuments.isPropertyCall(call) ? NetworkWaits.#fieldOf(call) : null;
    const adaptor = field && this.#classes.injectedInto(at, field);
    return !adaptor || this.#classes.isAsyncOf(adaptor, call);
  }

  static #fieldOf({ expression: { expression: receiver } }: PropertyCall) {
    let node = receiver;
    while (ts.isPropertyAccessExpression(node) && node.expression.kind !== ts.SyntaxKind.ThisKeyword)
      node = node.expression;
    return ts.isPropertyAccessExpression(node) ? node.name.text : null;
  }

  #waits(site: MethodSite): boolean {
    const known = this.#waiting.get(site.method);
    if (known !== undefined) return known;
    const reached = new Map([[site.method, site]]);
    let isWaiting = false;
    //? A loop over a Map still comes to what is added during it, so each method is read once, whatever leads to it.
    for (const one of reached.values()) {
      const targets = this.#waitedIn(one);
      isWaiting = targets.includes("network");
      if (isWaiting) break;
      for (const target of targets) if (target !== "network") reached.set(target.method, target);
    }
    this.#waiting.set(site.method, isWaiting);
    return isWaiting;
  }

  //? What a called method waits for on one branch alone is left out: most calls of it may never get there.
  #waitedIn({ at, method }: MethodSite) {
    const known = this.#targets.get(method);
    if (known) return known;
    const targets: (MethodSite | "network")[] = [];
    const visit = (node: ts.Node) => {
      if (NetworkWaits.#isOnOneBranch(node)) return;
      if (ts.isCallExpression(node)) {
        const target = this.#targetOf(at, node);
        if (target && NetworkWaits.#waitedAt(node, method, this.#isPromise(at, node)).length) targets.push(target);
      }
      forEachChild(node, visit);
    };
    visit(method);
    this.#targets.set(method, targets);
    return targets;
  }

  static #isOnOneBranch(node: ts.Node) {
    const { parent } = node;
    if (ts.isIfStatement(parent) || ts.isConditionalExpression(parent))
      return node !== (ts.isIfStatement(parent) ? parent.expression : parent.condition);
    return ts.isCaseClause(node) || ts.isCatchClause(node);
  }

  /** Where the code around `goal` waits for the answer: at the call, or at the name that keeps its promise. */
  static #waitedAt(from: ts.Node, goal: ts.Node, isPromise: boolean): ts.Node[] {
    let passed: Passed | null = { node: from, isPromise };
    for (;;) {
      const { node }: Passed = passed;
      const { parent } = node;
      if (!parent) return [];
      if (ts.isAwaitExpression(parent) || (ts.isForOfStatement(parent) && !!parent.awaitModifier)) break;
      const isAnswer = ts.isReturnStatement(parent) || (ts.isArrowFunction(parent) && parent.body === node);
      const within = NetworkWaits.#functionOf(parent);
      if (isAnswer && !NetworkWaits.#holds(within, goal)) break;
      if (isAnswer) return NetworkWaits.#isWhole(within, goal) && (passed.isPromise || isAsync(within)) ? [from] : [];
      if (ts.isVariableDeclaration(parent))
        return NetworkWaits.#usesOf(parent).flatMap((use) => NetworkWaits.#waitedAt(use, goal, !!passed?.isPromise));
      passed = NetworkWaits.#passedOn(passed);
      if (!passed) return [];
    }
    const within = NetworkWaits.#functionOf(passed.node.parent);
    if (NetworkWaits.#holds(within, goal) || NetworkWaits.#isWhole(within, goal)) return [from];
    const runner = NetworkWaits.#runnerOf(within);
    return runner ? NetworkWaits.#waitedAt(runner, goal, false) : [];
  }

  static #isWhole(within: ts.Node, goal: ts.Node) {
    return within === goal || within.parent === goal;
  }

  //* An argument is not waited for with the call it is given to: `await order.note(this.packs.headOf(id)).save()`.
  static #passedOn({ node, isPromise }: Passed): Passed | null {
    const { parent } = node;
    if (ts.isExpression(parent) && Expressions.unwrap(parent) === Expressions.unwrap(node as ts.Expression))
      return { node: parent, isPromise };
    if (ts.isConditionalExpression(parent)) return parent.condition === node ? null : { node: parent, isPromise };
    if (ts.isBinaryExpression(parent)) return Expressions.isEither(parent) ? { node: parent, isPromise } : null;
    if (ts.isArrayLiteralExpression(parent) || ts.isSpreadElement(parent)) return { node: parent, isPromise: false };
    if (ts.isPropertyAccessExpression(parent) && ts.isCallExpression(parent.parent)) {
      const { text } = parent.name;
      return NetworkWaits.#perItem.has(text)
        ? null
        : { node: parent.parent, isPromise: NetworkWaits.#ofPromise.has(text) };
    }
    if (!ts.isCallExpression(parent) || parent.expression === node) return null;
    const isJoined = parent.expression.getText().startsWith("Promise.");
    return isJoined || isPromise ? { node: parent, isPromise: isJoined } : null;
  }

  static #usesOf({ name }: ts.VariableDeclaration) {
    const uses: ts.Identifier[] = [];
    const visit = (node: ts.Node) => {
      const isKey = ts.isPropertyAccessExpression(node.parent) && node.parent.name === node;
      if (ts.isIdentifier(node) && node.text === name.getText() && node.pos >= name.end && !isKey) uses.push(node);
      forEachChild(node, visit);
    };
    if (ts.isIdentifier(name)) forEachChild(NetworkWaits.#functionOf(name), visit);
    return uses;
  }

  static #functionOf(node: ts.Node) {
    let within = node;
    while (!ts.isFunctionLike(within) && within.parent) within = within.parent;
    return within;
  }

  static #runnerOf(callback: ts.Node) {
    let node = callback;
    while (ts.isParenthesizedExpression(node.parent)) node = node.parent;
    const { parent } = node;
    if (!ts.isCallExpression(parent)) return null;
    const { expression: callee } = parent;
    const name = ts.isPropertyAccessExpression(callee) ? callee.name.text : callee.getText();
    return NetworkWaits.#later.has(name) ? null : parent;
  }

  static #goesOn(call: ts.Node, goal: ts.Node) {
    let node = call;
    for (; node.parent && !NetworkWaits.#holds(node.parent, goal); node = node.parent) {
      if (ts.isReturnStatement(node.parent) || ts.isThrowStatement(node.parent)) return false;
      const isEnd =
        ts.isBlock(node.parent) &&
        !ts.isFunctionLike(node.parent.parent) &&
        NetworkWaits.#isExit(node.parent.statements.at(-1));
      if (isEnd) return false;
    }
    const { parent } = node;
    if (node === goal || NetworkWaits.#holds(node, goal)) return true;
    return !(ts.isIfStatement(parent) || ts.isConditionalExpression(parent)) || !NetworkWaits.#isOnOneBranch(node);
  }

  static #isExit(last: ts.Statement | undefined) {
    return (
      !!last &&
      (ts.isReturnStatement(last) ||
        ts.isThrowStatement(last) ||
        ts.isContinueStatement(last) ||
        ts.isBreakStatement(last))
    );
  }
}
