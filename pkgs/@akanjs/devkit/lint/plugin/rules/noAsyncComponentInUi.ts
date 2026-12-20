import type { AstNode, Identifier } from "../estree";
import { defineRule, isFunctionNode, type RuleContext } from "../ruleKit";

const isComponentName = (name: string) => /^[A-Z][A-Za-z0-9_$]*$/.test(name);

// An async handler declared inside a synchronous component is not the component's own body.
const isNested = (node: AstNode) => {
  for (let cursor = node.parent; cursor; cursor = cursor.parent) if (isFunctionNode(cursor)) return true;
  return false;
};

const reportComponent = (context: RuleContext, declaration: AstNode, id: Identifier) => {
  if (isComponentName(id.name) && !isNested(declaration)) context.report({ node: id, messageId: "asyncComponent" });
};

export const noAsyncComponentInUi = defineRule(
  "error",
  {
    asyncComponent:
      "An async component belongs in page/. React has no async client component, so a ui/ component that awaits breaks as soon as a client parent renders it, and the route can no longer start the load before the first byte. Await in the page — or hand an unawaited fetch.* to a Zone as an init / view prop — and take the resolved data as a prop.",
  },
  (context) => ({
    VariableDeclarator: (node) => {
      const isAsyncFunction =
        (node.init?.type === "ArrowFunctionExpression" || node.init?.type === "FunctionExpression") && node.init.async;
      if (isAsyncFunction && node.id.type === "Identifier") reportComponent(context, node, node.id);
    },
    FunctionDeclaration: (node) => {
      if (node.async && node.id) reportComponent(context, node, node.id);
    },
  }),
);
