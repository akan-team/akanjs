import type { AstNode, TSTypeReference } from "../estree";
import { defineRule, isFunctionNode, type SourceCode } from "../ruleKit";

const modelType = /^cnst\.[A-Za-z_$][A-Za-z0-9_$]*$/;
const enumValue = /^cnst\.[A-Za-z_$][A-Za-z0-9_$]*\[.value.\]/;
// The framework props types whose model parameter never lands on a prop as data.
const boundaryWrapper = /^(?:(?:Client|Server)(?:Init|View|Edit)|ModelsProps)</;

// Only prop positions: a `*Props` interface or alias, or the parameter of a component declared at module level.
const isPropPosition = (node: TSTypeReference, sourceCode: SourceCode) => {
  let [isParameter, isInFunctionBody, isInCallArguments, isInComponent, isInProps] = [
    false,
    false,
    false,
    false,
    false,
  ];
  for (let child: AstNode = node, cursor = node.parent; cursor; child = cursor, cursor = cursor.parent) {
    const isExempt =
      cursor.type === "TSFunctionType" ||
      (cursor.type === "TSIndexedAccessType" && enumValue.test(sourceCode.getText(cursor))) ||
      (cursor.type === "TSTypeReference" && boundaryWrapper.test(sourceCode.getText(cursor)));
    if (isExempt) return false;
    if (cursor.type === "TSInterfaceDeclaration" || cursor.type === "TSTypeAliasDeclaration")
      isInProps ||= cursor.id.name.includes("Props");
    if (isFunctionNode(cursor)) {
      isParameter ||= cursor.params.includes(child);
      isInFunctionBody ||= cursor.body === child && child.type === "BlockStatement";
    }
    if (cursor.type === "CallExpression" || cursor.type === "NewExpression")
      isInCallArguments ||= cursor.arguments.includes(child);
    if (cursor.type === "VariableDeclarator") isInComponent ||= /^[A-Z]/.test(sourceCode.getText(cursor.id));
    if (cursor.type === "FunctionDeclaration" && cursor.parent?.type !== "ExportDefaultDeclaration")
      isInComponent ||= /^[A-Z]/.test(cursor.id?.name ?? "");
  }
  return isInProps || (isParameter && !isInFunctionBody && !isInCallArguments && isInComponent);
};

export const noModelTypeInUtilZone = defineRule(
  "error",
  {
    modelProp:
      "Util and Zone are client components, so a cnst model type on a prop is a class instance crossing the server boundary. Take an id instead (bannerId: string), or hand server data across as ClientInit / ClientView. An enum union such as cnst.AdminRole['value'] is allowed, and so is a cnst type that stays inside the file — a local annotation or a callback parameter.",
  },
  (context) => ({
    TSTypeReference: (node) => {
      const { sourceCode } = context;
      if (modelType.test(sourceCode.getText(node)) && isPropPosition(node, sourceCode))
        context.report({ node, messageId: "modelProp" });
    },
  }),
);
