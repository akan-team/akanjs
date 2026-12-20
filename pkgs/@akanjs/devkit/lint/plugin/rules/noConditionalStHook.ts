import type { AstNode, CallExpression, FunctionNode, MemberExpression, NewExpression } from "../estree";
import { defineRule, findNode, isFunctionNode, isNamed, memberKeyOf, type SourceCode } from "../ruleKit";

const isMember = (node: AstNode): node is MemberExpression => node.type === "MemberExpression";

const isCall = (node: AstNode): node is CallExpression | NewExpression =>
  node.type === "CallExpression" || node.type === "NewExpression";

const isStHookCallee = (callee: AstNode) => {
  if (!isMember(callee)) return false;
  const head = callee.object;
  if (isNamed(head, "st")) return ["sel", "ref"].includes(memberKeyOf(callee) ?? "");
  if (!isMember(head) || memberKeyOf(head) !== "use") return false;
  if (isNamed(head.object, "st")) return true;
  const slice = head.object;
  return (
    isMember(slice) &&
    isMember(slice.object) &&
    isNamed(slice.object.object, "st") &&
    memberKeyOf(slice.object) === "slice"
  );
};

const builderOfLastStep: Record<string, string | undefined> = {
  exec: "tool",
  card: "tool",
  init: "useState",
  value: "expose",
};

const builderRootOf = (chain: AstNode): string | null => {
  for (let cursor: AstNode | null = chain; cursor; ) {
    if (cursor.type === "CallExpression") {
      if (isMember(cursor.callee) && isNamed(cursor.callee.object, "st")) return memberKeyOf(cursor.callee);
      cursor = cursor.callee;
    } else if (isMember(cursor)) cursor = cursor.object;
    else return null;
  }
  return null;
};

const isStHookCall = (call: CallExpression) => {
  if (isStHookCallee(call.callee)) return true;
  if (!isMember(call.callee)) return false;
  const builder = builderOfLastStep[memberKeyOf(call.callee) ?? ""];
  return builder !== undefined && builderRootOf(call.callee.object) === builder;
};

// An IIFE runs where it stands, so the position around it still decides whether its hooks run.
const isBoundary = (node: AstNode): node is FunctionNode =>
  isFunctionNode(node) && !(node.parent?.type === "CallExpression" && node.parent.callee === node);

const nearestBoundary = (node: AstNode) => {
  for (let cursor = node.parent; cursor; cursor = cursor.parent) if (isBoundary(cursor)) return cursor;
  return null;
};

const skipsItsChild = (parent: AstNode, child: AstNode, sourceCode: SourceCode) => {
  switch (parent.type) {
    case "LogicalExpression":
      return parent.right === child;
    case "AssignmentExpression":
      return ["||=", "&&=", "??="].includes(parent.operator) && parent.right === child;
    case "ConditionalExpression":
    case "IfStatement":
      return parent.consequent === child || parent.alternate === child;
    case "ForStatement":
      return parent.init !== child;
    case "ForOfStatement":
    case "ForInStatement":
      return parent.body === child;
    case "SwitchCase":
    case "WhileStatement":
    case "DoWhileStatement":
    case "CatchClause":
      return true;
    case "AssignmentPattern":
      return parent.right === child;
    case "CallExpression":
      if (!parent.arguments.includes(child)) return false;
      // A `?.` ahead of the callee's first `(` or `[` sits on its own chain, so a nullish link skips the arguments.
      return parent.optional || /^[^[(]*\?\./.test(sourceCode.getText(parent.callee));
    default:
      return false;
  }
};

// A component passed to `memo()` / `forwardRef()` at module level is not handed over inside another function.
const isHandedToSlot = (fn: FunctionNode) => {
  for (let child: AstNode = fn, cursor = fn.parent; cursor; child = cursor, cursor = cursor.parent) {
    if (isBoundary(cursor)) return false;
    const isSlot = (isCall(cursor) && cursor.arguments.includes(child)) || cursor.type === "JSXExpressionContainer";
    if (isSlot) return nearestBoundary(cursor) !== null;
  }
  return false;
};

const bindingNameOf = (fn: FunctionNode) => {
  if (fn.type === "FunctionDeclaration") return fn.id?.name ?? null;
  const declarator = fn.parent;
  return declarator?.type === "VariableDeclarator" && declarator.init === fn && declarator.id.type === "Identifier"
    ? declarator.id.name
    : null;
};

const scopeOf = (fn: FunctionNode) => {
  for (let cursor = fn.parent; cursor; cursor = cursor.parent) {
    if (cursor.type === "Program") return cursor;
    if (cursor.type === "BlockStatement" && cursor.parent && isFunctionNode(cursor.parent)) return cursor;
  }
  return null;
};

const isPassedByName = (scope: AstNode, name: string, sourceCode: SourceCode) =>
  findNode(scope, sourceCode, (node) => {
    const isHandover =
      (isCall(node) && node.arguments.some((argument) => isNamed(argument, name))) ||
      (node.type === "JSXExpressionContainer" && isNamed(node.expression, name));
    return isHandover && nearestBoundary(node) !== null;
  }) !== null;

export const noConditionalStHook = defineRule(
  "error",
  {
    conditional:
      "This st hook does not run on every render — it sits behind a condition, in a loop, or in a nested function. React matches hooks by call order, so the hooks after it shift by one slot and a later one reads another hook's state; production React does not check, and the screen crashes somewhere else. Read each st.use.* into its own const at the top of the component, then combine the values: const uploading = st.use.xUploading(); const formUploading = st.use.xFormUploading(); const busy = uploading || !!formUploading.voice. For a list, move the hook into a child component rendered per item.",
  },
  (context) => {
    const { sourceCode } = context;
    const isSkippable = (call: CallExpression) => {
      for (
        let child: AstNode = call, cursor = call.parent;
        cursor && !isBoundary(cursor);
        child = cursor, cursor = cursor.parent
      )
        if (skipsItsChild(cursor, child, sourceCode)) return true;
      const fn = nearestBoundary(call);
      if (!fn) return false;
      if (isHandedToSlot(fn)) return true;
      // A PascalCase name is a component, which React renders rather than calls.
      const name = bindingNameOf(fn);
      if (!name || !/^[a-z_$][\w$]*$/.test(name)) return false;
      const scope = scopeOf(fn);
      return scope !== null && isPassedByName(scope, name, sourceCode);
    };
    return {
      CallExpression: (call) => {
        if (isStHookCall(call) && isSkippable(call)) context.report({ node: call, messageId: "conditional" });
      },
    };
  },
);
