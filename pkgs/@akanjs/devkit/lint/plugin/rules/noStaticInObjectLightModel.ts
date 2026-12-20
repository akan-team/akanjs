import type { AstNode, ClassDeclaration } from "../estree";
import { defineRule, isNamed, type SourceCode } from "../ruleKit";

// The Object class is recognised by its name, because its via() shape is the Insight's; the Light class also by its
// `[...] as const` field tuple.
const isObjectOrLightModel = (node: ClassDeclaration, sourceCode: SourceCode) => {
  const mixin = node.superClass;
  if (mixin?.type !== "CallExpression" || !isNamed(mixin.callee, "via")) return false;
  if (node.id && /^(?:Light[A-Za-z0-9_$]*|[A-Za-z0-9_$]*Object)$/.test(node.id.name)) return true;
  const [base, fields] = mixin.arguments;
  return (
    !!base &&
    !!fields &&
    /^[A-Za-z0-9_$.]+$/.test(sourceCode.getText(base)) &&
    sourceCode.getText(fields).startsWith("[")
  );
};

const isStatic = (member: AstNode) => {
  if (member.type === "StaticBlock") return true;
  const isMember =
    member.type === "MethodDefinition" || member.type === "PropertyDefinition" || member.type === "AccessorProperty";
  return isMember && member.static;
};

export const noStaticInObjectLightModel = defineRule(
  "error",
  {
    static:
      "A static on an XObject or LightX class never reaches the full model, because via() mixes in their prototypes only. Declare it on XInput, the full model X, or XInsight instead.",
  },
  (context) => ({
    ClassDeclaration: (node) => {
      if (!isObjectOrLightModel(node, context.sourceCode)) return;
      for (const member of node.body.body) if (isStatic(member)) context.report({ node: member, messageId: "static" });
    },
  }),
);
