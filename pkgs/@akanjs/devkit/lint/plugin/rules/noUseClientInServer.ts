import type { Literal } from "../estree";
import { defineRule, isStringExpression } from "../ruleKit";

const isDirectiveOrExpression = (node: Literal) => {
  const { parent } = node;
  if (parent?.type === "ExpressionStatement") return true;
  return parent?.type !== "JSXAttribute" && isStringExpression(node);
};

export const noUseClientInServer = defineRule(
  "error",
  { useClient: "`use client` should not be used at the top of a server file." },
  (context) => ({
    Literal: (node) => {
      if (node.value === "use client" && isDirectiveOrExpression(node))
        context.report({ node, messageId: "useClient" });
    },
  }),
);
