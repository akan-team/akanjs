import { defineRule } from "../ruleKit";

const frameworkSlots = new Set(["loader", "render", "of"]);

export const nonScalarPropsRestricted = defineRule(
  "error",
  {
    functionProp:
      "Non-scalar props (function expressions) should not be used in server components. Allowed: loader, render, of.",
  },
  (context) => ({
    JSXAttribute: (node) => {
      if (node.value?.type !== "JSXExpressionContainer") return;
      const { expression } = node.value;
      const isFunction = expression.type === "ArrowFunctionExpression" || expression.type === "FunctionExpression";
      const isSlot = node.name.type === "JSXIdentifier" && frameworkSlots.has(node.name.name);
      if (isFunction && !isSlot) context.report({ node: node.name, messageId: "functionProp" });
    },
  }),
);
