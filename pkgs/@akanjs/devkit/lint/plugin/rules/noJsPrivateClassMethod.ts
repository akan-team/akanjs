import { defineRule } from "../ruleKit";

export const noJsPrivateClassMethod = defineRule(
  "error",
  {
    method:
      "A `#private` method breaks once this class is mixed into another. Use a TypeScript `private` method, `private name()` called as `this.name()`; `akan verify` renames it unless the class already has that name.",
    call: "A call to a `#private` method: call the TypeScript `private` method that replaces it, `this.name()`.",
  },
  (context) => ({
    MethodDefinition: (node) => {
      if (node.kind === "method" && node.key.type === "PrivateIdentifier")
        context.report({ node, messageId: "method" });
    },
    // Matched by its callee, so `this.#cache.get()` on a `#private` field is not a private method call.
    CallExpression: (node) => {
      const isPrivateCall =
        node.callee.type === "MemberExpression" && node.callee.property.type === "PrivateIdentifier";
      if (isPrivateCall) context.report({ node, messageId: "call" });
    },
  }),
);
