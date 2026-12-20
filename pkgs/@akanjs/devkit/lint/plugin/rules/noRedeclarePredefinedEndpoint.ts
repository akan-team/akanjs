import type { AstNode, ClassDeclaration, ClassExpression } from "../estree";
import { defineRule, findNode, isNamed } from "../ruleKit";

const generatedPrefixes = /^(?:light|create|update|remove|view|edit|merge)([A-Z][a-zA-Z0-9]*)$/;

export const noRedeclarePredefinedEndpoint = defineRule(
  "error",
  {
    redeclared:
      "This endpoint name collides with an auto-generated CRUD endpoint (<model>, light/create/update/remove/view/edit/merge<Model>). Rename it or move the logic into the service; do not re-declare predefined endpoints.",
  },
  (context) => {
    // The filename carries backslashes on Windows, so a separator here must accept both.
    const model = /[/\\]([a-z][a-zA-Z0-9]*)\.signal\.ts$/.exec(context.filename)?.[1];
    if (!model) return {};
    const check = (node: ClassDeclaration | ClassExpression) => {
      const modelName = /^([A-Z][a-zA-Z0-9]*)Endpoint$/.exec(node.id?.name ?? "")?.[1];
      const { superClass } = node;
      if (!modelName || !superClass) return;
      if (!findNode(superClass, context.sourceCode, (inner) => isNamed(inner, "endpoint"))) return;
      const isGenerated = (key: AstNode) =>
        key.type === "Identifier" && (key.name === model || generatedPrefixes.exec(key.name)?.[1] === modelName);
      findNode(superClass, context.sourceCode, (inner) => {
        const isEntry =
          inner.type === "Property" && !inner.computed && !inner.shorthand && !inner.method && inner.kind === "init";
        if (isEntry && isGenerated(inner.key)) context.report({ node: inner.key, messageId: "redeclared" });
        return false;
      });
    };
    return { ClassDeclaration: check, ClassExpression: check };
  },
);
