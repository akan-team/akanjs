import type { AstNode, ReturnStatement } from "../estree";
import { defineRule, isFunctionNode, type SourceCode } from "../ruleKit";

// Not an action: a nested callback's `return`, a getter, a `static` helper, a class-property arrow.
const actionOf = (node: ReturnStatement) => {
  for (let cursor = node.parent; cursor; cursor = cursor.parent) {
    if (!isFunctionNode(cursor)) continue;
    const member = cursor.parent;
    return member?.type === "MethodDefinition" && member.kind === "method" && !member.static ? member : null;
  }
  return null;
};

const isDeclaredInFunction = (node: AstNode) => {
  for (let cursor = node.parent; cursor; cursor = cursor.parent)
    if (isFunctionNode(cursor) && cursor.parent?.type !== "MethodDefinition") return true;
  return false;
};

const isStoreClass = (node: AstNode | undefined, sourceCode: SourceCode) =>
  node?.type === "ClassDeclaration" &&
  !!node.superClass &&
  /^store\(/.test(sourceCode.getText(node.superClass)) &&
  !isDeclaredInFunction(node);

export const noReturnInStoreAction = defineRule(
  "error",
  {
    returned:
      "Store actions dispatch as void — st.do.<action>() never exposes this value. Write the result into state with this.set({ ... }) and drop the returned value; a bare 'return;' guard clause is fine.",
  },
  (context) => ({
    ReturnStatement: (node) => {
      if (!node.argument) return;
      const action = actionOf(node);
      if (action && isStoreClass(action.parent?.parent, context.sourceCode))
        context.report({ node, messageId: "returned" });
    },
  }),
);
