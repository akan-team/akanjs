import type { Identifier } from "../estree";
import { defineRule } from "../ruleKit";

const storages = new Set(["localStorage", "sessionStorage"]);
const globalRoots = new Set(["window", "globalThis", "self"]);

// Only a reference to the global is matched: a field, an object key, a binding or a type of the same name is not one.
const nonReferenceParents = new Set([
  "VariableDeclarator",
  "FunctionDeclaration",
  "FunctionExpression",
  "ArrowFunctionExpression",
  "ClassDeclaration",
  "ClassExpression",
  "ImportSpecifier",
  "ImportDefaultSpecifier",
  "ImportNamespaceSpecifier",
  "ExportSpecifier",
  "AssignmentExpression",
  "AssignmentPattern",
  "ArrayPattern",
  "RestElement",
  "CatchClause",
  "UpdateExpression",
  "LabeledStatement",
  "BreakStatement",
  "ContinueStatement",
]);
const expressionWrappers = new Set([
  "TSAsExpression",
  "TSSatisfiesExpression",
  "TSNonNullExpression",
  "TSTypeAssertion",
]);

const isReference = (node: Identifier) => {
  const { parent } = node;
  if (!parent) return false;
  if (parent.type === "MemberExpression") return parent.computed || parent.object === node;
  if (parent.type === "Property")
    return !parent.shorthand && parent.value === node && parent.parent?.type !== "ObjectPattern";
  const isMemberKey =
    parent.type === "MethodDefinition" || parent.type === "PropertyDefinition" || parent.type === "AccessorProperty";
  if (isMemberKey) return parent.key !== node || parent.computed;
  if (parent.type === "VariableDeclarator") return parent.init === node;
  if (parent.type === "AssignmentExpression" || parent.type === "AssignmentPattern") return parent.right === node;
  if (parent.type.startsWith("TS")) return expressionWrappers.has(parent.type);
  return !nonReferenceParents.has(parent.type);
};

export const noWebStorage = defineRule(
  "error",
  {
    storage:
      "Web Storage bypasses the store akanjs picks per platform (the shell's Preferences in an app) and throws during SSR. Use `storage` from `akanjs/client`, or `secretStorage` for tokens and credentials; a value that may be lost with the tab belongs in component state or the store.",
  },
  (context) => ({
    Identifier: (node) => {
      if (storages.has(node.name) && isReference(node)) context.report({ node, messageId: "storage" });
    },
    MemberExpression: (node) => {
      const isGlobalStorage =
        !node.computed &&
        node.property.type === "Identifier" &&
        storages.has(node.property.name) &&
        node.object.type === "Identifier" &&
        globalRoots.has(node.object.name);
      if (isGlobalStorage) context.report({ node, messageId: "storage" });
    },
  }),
);
