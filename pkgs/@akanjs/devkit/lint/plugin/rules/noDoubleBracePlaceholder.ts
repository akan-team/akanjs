import type { AstNode } from "../estree";
import { defineRule, stringTextVisitor } from "../ruleKit";

// Only `.error()` and `.translate()` entries receive data; a `{{` in a label or description is literal text.
const isDataEntryOf = (node: AstNode) => {
  for (let child = node, cursor = node.parent; cursor; child = cursor, cursor = cursor.parent) {
    if (cursor.type !== "CallExpression" || !cursor.arguments.includes(child)) continue;
    const { callee } = cursor;
    const isEntryCall =
      callee.type === "MemberExpression" &&
      !callee.computed &&
      callee.property.type === "Identifier" &&
      (callee.property.name === "error" || callee.property.name === "translate");
    if (isEntryCall) return true;
  }
  return false;
};

export const noDoubleBracePlaceholder = defineRule(
  "error",
  {
    doubleBrace:
      "`{{name}}` is never interpolated: a translation replaces `{name}` only, so the braces reach the reader as typed. Write `{name}`.",
  },
  (context) =>
    stringTextVisitor((node, text) => {
      if (node.parent?.type !== "JSXAttribute" && text.includes("{{") && isDataEntryOf(node))
        context.report({ node, messageId: "doubleBrace" });
    }),
);
