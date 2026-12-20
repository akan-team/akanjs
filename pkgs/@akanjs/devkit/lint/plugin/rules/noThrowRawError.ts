import type { CallExpression, NewExpression } from "../estree";
import { defineRule, isNamed, type RuleContext, type RuleVisitor } from "../ruleKit";

export const rawErrorVisitor =
  (site: "thrown" | "built") =>
  (context: RuleContext): RuleVisitor => {
    const check = (node: CallExpression | NewExpression) => {
      if (!isNamed(node.callee, "Error")) return;
      const thrown = node.parent?.type === "ThrowStatement" && node.parent.argument === node;
      if (thrown === (site === "thrown")) context.report({ node, messageId: site });
    };
    return { NewExpression: check, CallExpression: check };
  };

export const noThrowRawError = defineRule(
  "error",
  {
    thrown:
      "Do not throw a raw `Error`: it carries no translatable key or status. Throw the typed `Err` (import { Err } from the app/lib dict), e.g. throw new Err('<module>.error.<key>'), and register the key in that module's dictionary `.error({})`.",
  },
  rawErrorVisitor("thrown"),
);
