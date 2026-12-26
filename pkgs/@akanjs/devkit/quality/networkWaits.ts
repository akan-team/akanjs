import { forEachChild, ts } from "../util/typescript";
import { LoadedDocuments, type PropertyCall } from "./loadedDocuments";
import type { CallSite, Method, MethodSite, SavingClasses } from "./savingClasses";

/** Finds the calls a method waits for that leave the server: an adapter's, `fetch`, or a service method that makes one. */
export class NetworkWaits {
  //* What akanjs keeps beside the database answers as fast as a read of it does.
  static readonly #near =
    /^(?:(?:Database|Cache|Queue|Websocket|Compress|Logging|Schedule)AdaptorRole|RateLimit|(?:Endpoint|Page)CacheControl)$/;
  static readonly #sleeps = new Set(["sleep", "Bun.sleep"]);
  //* These run their callback once the method went on.
  static readonly #later = new Set(["afterCommit", "forEach", "setTimeout"]);
  readonly #classes: SavingClasses;
  readonly #waiting = new Map<Method, boolean>();

  constructor(classes: SavingClasses) {
    this.#classes = classes;
  }

  between({ at, method, call: save }: CallSite, since: ts.Node): ts.CallExpression | null {
    const loop = NetworkWaits.#loopOf(save, since);
    let found: ts.CallExpression | null = null;
    const visit = (node: ts.Node) => {
      if (found) return;
      if (ts.isCallExpression(node) && node.getStart() >= since.end) {
        const isBefore = node.end <= save.end || (!!loop && NetworkWaits.#holds(loop, node));
        if (isBefore && this.#leaves(at, node) && NetworkWaits.#isWaitedFor(node, save)) {
          if (loop ? NetworkWaits.#goesOn(node, loop) : NetworkWaits.#goesOn(node, save)) found = node;
        }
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

  #leaves(at: CallSite["at"], call: ts.CallExpression, path: Method[] = []): boolean {
    const callee = call.expression;
    if (ts.isIdentifier(callee)) return callee.text === "fetch" || NetworkWaits.#sleeps.has(callee.text);
    if (!LoadedDocuments.isPropertyCall(call)) return false;
    if (NetworkWaits.#sleeps.has(callee.getText())) return true;
    const field = NetworkWaits.#fieldOf(call);
    const adaptor = field && this.#classes.injectedInto(at, field);
    if (adaptor) return !NetworkWaits.#near.test(adaptor);
    const called = this.#classes.calledBy(at, call);
    return !!called && !path.includes(called.method) && this.#waits(called, path);
  }

  static #fieldOf({ expression: { expression: receiver } }: PropertyCall) {
    let node = receiver;
    while (ts.isPropertyAccessExpression(node) && node.expression.kind !== ts.SyntaxKind.ThisKeyword)
      node = node.expression;
    return ts.isPropertyAccessExpression(node) ? node.name.text : null;
  }

  //? What a called method waits for on one branch alone is left out: most calls of it may never get there.
  #waits({ at, method }: MethodSite, path: Method[]): boolean {
    const known = this.#waiting.get(method);
    if (known !== undefined) return known;
    let isWaiting = false;
    const visit = (node: ts.Node) => {
      if (isWaiting || NetworkWaits.#isOnOneBranch(node)) return;
      if (ts.isCallExpression(node) && this.#leaves(at, node, [...path, method]))
        isWaiting = NetworkWaits.#isWaitedFor(node, method);
      forEachChild(node, visit);
    };
    visit(method);
    if (isWaiting || !path.length) this.#waiting.set(method, isWaiting);
    return isWaiting;
  }

  static #isOnOneBranch(node: ts.Node) {
    const { parent } = node;
    if (ts.isIfStatement(parent) || ts.isConditionalExpression(parent))
      return node !== (ts.isIfStatement(parent) ? parent.expression : parent.condition);
    return ts.isCaseClause(node) || ts.isCatchClause(node);
  }

  /** Whether the code around `goal` goes on only once the call answered; for a whole method, whether its caller does. */
  static #isWaitedFor(call: ts.Node, goal: ts.Node): boolean {
    let node = call;
    for (; ; node = node.parent) {
      const { parent } = node;
      if (!parent || ts.isVoidExpression(parent)) return false;
      if (ts.isAwaitExpression(parent) || (ts.isForOfStatement(parent) && !!parent.awaitModifier)) break;
      const isAnswer = ts.isReturnStatement(parent) || (ts.isArrowFunction(parent) && parent.body === node);
      if (isAnswer && !NetworkWaits.#holds(NetworkWaits.#functionOf(parent), goal)) break;
      if (isAnswer) return ts.isFunctionLike(goal) || ts.isPropertyDeclaration(goal);
      if (ts.isStatement(parent) || ts.isVariableDeclaration(parent) || ts.isFunctionLike(parent)) return false;
    }
    const within = NetworkWaits.#functionOf(node.parent);
    if (NetworkWaits.#holds(within, goal) || within.parent === goal || within === goal) return true;
    const runner = NetworkWaits.#runnerOf(within);
    return !!runner && NetworkWaits.#isWaitedFor(runner, goal);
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
