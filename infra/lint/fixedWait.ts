import path from "node:path";
import type { AstNode, FunctionNode } from "@akanjs/devkit/lint/plugin/estree";
import {
  childrenOf,
  defineRule,
  isDotAccess,
  isFunctionNode,
  isNamed,
  type SourceCode,
} from "@akanjs/devkit/lint/plugin/ruleKit";

type WaitHelper = (args: AstNode[]) => number | null;
type Helpers = Map<string, WaitHelper>;

const longestShortMs = 50;
const root = path.resolve(import.meta.dir, "../..");

const absenceMatchers = new Set(["toBeNull", "toBeUndefined", "toBeFalse", "toBeFalsy", "toBeEmpty", "toBeNil"]);
const valueMatchers = new Set(["toBe", "toEqual", "toStrictEqual", "toHaveLength", "toHaveBeenCalledTimes"]);

export const unwrapAwait = (node: AstNode | null | undefined): AstNode | null => {
  const wrapped = node as unknown as { type: string; argument: AstNode } | null | undefined;
  return wrapped?.type === "AwaitExpression" ? wrapped.argument : (node ?? null);
};

const numberOf = (node: AstNode | undefined) =>
  node?.type === "Literal" && typeof node.value === "number" ? node.value : null;

/** The expression a function ends in, where that is all it does. */
const onlyExpressionOf = ({ body }: FunctionNode): AstNode | null => {
  if (body.type !== "BlockStatement") return unwrapAwait(body);
  const [statement, ...rest] = body.body;
  if (rest.length || !statement) return null;
  if (statement.type === "ReturnStatement") return unwrapAwait(statement.argument);
  return statement.type === "ExpressionStatement" ? unwrapAwait(statement.expression) : null;
};

/** The milliseconds a `Bun.sleep`, or a promise that only sets a timer, is given. */
const timerArgumentOf = (node: AstNode | null): AstNode | undefined => {
  if (node?.type === "CallExpression")
    return isDotAccess(node.callee, "Bun", "sleep") || isNamed(node.callee, "sleep") ? node.arguments[0] : undefined;
  if (node?.type !== "NewExpression" || !isNamed(node.callee, "Promise")) return undefined;
  const [executor] = node.arguments;
  const timer = executor && isFunctionNode(executor) ? onlyExpressionOf(executor) : null;
  return timer?.type === "CallExpression" && isNamed(timer.callee, "setTimeout") ? timer.arguments[1] : undefined;
};

const helperOf = (node: FunctionNode): WaitHelper | null => {
  const wait = timerArgumentOf(onlyExpressionOf(node));
  if (!wait) return null;
  const fixed = numberOf(wait);
  if (fixed !== null) return () => fixed;
  if (wait.type !== "Identifier") return null;
  const index = node.params.findIndex((param) =>
    isNamed(param.type === "AssignmentPattern" ? param.left : param, wait.name),
  );
  const param = node.params[index];
  if (!param) return null;
  const byDefault = param.type === "AssignmentPattern" ? numberOf(param.right) : null;
  return (args) => (args[index] ? numberOf(args[index]) : byDefault);
};

const walk = (node: AstNode, sourceCode: SourceCode, visit: (node: AstNode) => void) => {
  visit(node);
  for (const child of childrenOf(node, sourceCode)) walk(child, sourceCode, visit);
};

const helpersOf = (program: AstNode, sourceCode: SourceCode): Helpers => {
  const helpers: Helpers = new Map();
  walk(program, sourceCode, (node) => {
    const [name, declared] =
      node.type === "VariableDeclarator"
        ? [node.id, node.init]
        : node.type === "FunctionDeclaration"
          ? [node.id, node]
          : [null, null];
    if (name?.type !== "Identifier" || !declared || !isFunctionNode(declared)) return;
    const helper = helperOf(declared);
    if (helper) helpers.set(name.name, helper);
  });
  return helpers;
};

const isShortWait = (statement: AstNode, helpers: Helpers) => {
  if (statement.type !== "ExpressionStatement") return false;
  const waited = unwrapAwait(statement.expression);
  if (!waited || waited === statement.expression) return false;
  const helper =
    waited.type === "CallExpression" && waited.callee.type === "Identifier"
      ? helpers.get(waited.callee.name)
      : undefined;
  const ms = helper && waited.type === "CallExpression" ? helper(waited.arguments) : numberOf(timerArgumentOf(waited));
  return ms !== null && ms > 0 && ms <= longestShortMs;
};

const isNothing = (node: AstNode | undefined) => {
  if (!node) return false;
  if (node.type === "Literal") return !node.value;
  if (node.type === "ArrayExpression") return node.elements.length === 0;
  return node.type === "ObjectExpression" ? node.properties.length === 0 : isNamed(node, "undefined");
};

//? That nothing happened within a wait is a fair thing to expect after one: a slower machine cannot turn it red.
const expectsSomething = (statement: AstNode | undefined) => {
  if (statement?.type !== "ExpressionStatement") return false;
  const matcher = unwrapAwait(statement.expression);
  if (matcher?.type !== "CallExpression" || matcher.callee.type !== "MemberExpression") return false;
  const names: string[] = [];
  let link: AstNode = matcher.callee;
  while (link.type === "MemberExpression") {
    if (link.property.type === "Identifier") names.unshift(link.property.name);
    link = link.object;
  }
  if (link.type !== "CallExpression" || !isNamed(link.callee, "expect") || names.includes("not")) return false;
  const name = names.at(-1) ?? "";
  return !absenceMatchers.has(name) && !(valueMatchers.has(name) && isNothing(matcher.arguments[0]));
};

const statementListsOf = (node: AstNode): AstNode[][] => {
  if (node.type === "SwitchCase") return [node.consequent];
  return node.type === "BlockStatement" || node.type === "Program" ? [node.body] : [];
};

export const fixedWaitsOf = (program: AstNode, sourceCode: SourceCode) => {
  const helpers = helpersOf(program, sourceCode);
  const found: AstNode[] = [];
  walk(program, sourceCode, (node) => {
    for (const statements of statementListsOf(node))
      for (const [index, statement] of statements.entries())
        if (expectsSomething(statements[index + 1]) && isShortWait(statement, helpers)) found.push(statement);
  });
  return found;
};

/** `recorded` is what each file holds from before the rule, of which the total only shrinks (`recordFixedWaits.ts`). */
export const noFixedWaitBeforeExpect = (recorded: Record<string, number | undefined>) =>
  defineRule(
    "error",
    {
      wait: "A test waits a fixed moment here and then expects something to have happened. A busy runner is slower than that, and a timer on Windows ticks every 15.6 ms. Wait for the thing itself: `await until(() => …)` of `akanjs/test/until`, or a promise the code under test settles. This file holds more of these than infra/lint/fixedWaits.json records for it. Where a move or a split brought them here, run `bun infra/lint/recordFixedWaits.ts`, which writes the record anew as long as its total does not grow, and commit the result.",
      stale:
        "infra/lint/fixedWaits.json records more fixed waits for this file than it still holds. Run `bun infra/lint/recordFixedWaits.ts`, which never raises the total, and commit the result.",
    },
    ({ filename, sourceCode, report }) => ({
      Program: (program) => {
        const waits = fixedWaitsOf(program, sourceCode);
        const allowed = recorded[path.relative(root, filename).replaceAll(path.sep, "/")] ?? 0;
        if (waits.length > allowed) for (const node of waits) report({ node, messageId: "wait" });
        else if (waits.length < allowed) report({ node: program, messageId: "stale" });
      },
    }),
  );
