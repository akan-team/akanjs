import type { AstNode } from "../estree";
import { defineRule } from "../ruleKit";

const isLoggerName = (node: AstNode) =>
  (node.type === "Identifier" || node.type === "PrivateIdentifier") &&
  (node.name === "logger" || node.name === "Logger");

// The instance field (`this.logger`, `this.#logger`), a local (`logger`) and the static class (`Logger`), nothing else.
const isLogger = (node: AstNode) =>
  node.type === "MemberExpression"
    ? !node.computed && node.object.type === "ThisExpression" && isLoggerName(node.property)
    : node.type === "Identifier" && isLoggerName(node);

export const noDeprecatedLogLevel = defineRule(
  "error",
  { log: "`Logger` has no `.log()`. Call `.info()` instead." },
  (context) => ({
    CallExpression: (node) => {
      const { callee } = node;
      const isLog =
        callee.type === "MemberExpression" &&
        !callee.computed &&
        callee.property.type === "Identifier" &&
        callee.property.name === "log" &&
        isLogger(callee.object);
      if (isLog) context.report({ node, messageId: "log" });
    },
  }),
);
