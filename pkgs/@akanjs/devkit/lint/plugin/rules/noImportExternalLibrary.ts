import { defineRule, type RuleContext, type RuleVisitor, sourceOf } from "../ruleKit";

export const externalImportVisitor =
  (isAllowed: (source: string) => boolean) =>
  (context: RuleContext): RuleVisitor => ({
    ImportDeclaration: (node) => {
      if (!isAllowed(sourceOf(node))) context.report({ node: node.source, messageId: "external" });
    },
  });

export const internalImport = /^(?:\.|akanjs|@akanjs|@playwright|@apps\/|@libs\/|@pkgs\/|react)/;

export const noImportExternalLibrary = defineRule(
  "error",
  { external: "External libraries should not be imported. Only internal and allowed packages are permitted." },
  externalImportVisitor((source) => internalImport.test(source) || source === "bun:test"),
);
