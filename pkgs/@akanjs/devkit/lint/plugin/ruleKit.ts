import type {
  AstNode,
  Comment,
  FunctionNode,
  ImportDeclaration,
  Literal,
  MemberExpression,
  TemplateElement,
} from "./estree";

export type LintSeverity = "error" | "warn";

export interface SourceCode {
  text: string;
  visitorKeys: Record<string, string[] | undefined>;
  getText(node: AstNode): string;
  getAllComments(): Comment[];
}

export interface RuleContext {
  filename: string;
  sourceCode: SourceCode;
  report(descriptor: { node: AstNode | Comment; messageId: string; data?: Record<string, string> }): void;
}

export type RuleVisitor = { [Type in AstNode["type"]]?: (node: Extract<AstNode, { type: Type }>) => void };

export interface LintRule {
  meta: {
    type: "problem";
    docs: { recommended: LintSeverity };
    schema: [];
    messages: Record<string, string>;
  };
  create(context: RuleContext): RuleVisitor;
}

export const defineRule = (
  recommended: LintSeverity,
  messages: Record<string, string>,
  create: LintRule["create"],
): LintRule => ({ meta: { type: "problem", docs: { recommended }, schema: [], messages }, create });

export const isFunctionNode = (node: AstNode): node is FunctionNode =>
  node.type === "ArrowFunctionExpression" || node.type === "FunctionExpression" || node.type === "FunctionDeclaration";

export const memberKeyOf = (member: MemberExpression): string | null => {
  const { property } = member;
  if (!member.computed) return property.type === "Identifier" ? property.name : null;
  return property.type === "Literal" && typeof property.value === "string" ? property.value : null;
};

export const isNamed = (node: AstNode | null | undefined, name: string) =>
  node?.type === "Identifier" && node.name === name;

export const isDotAccess = (node: AstNode, object: string, name?: string) =>
  node.type === "MemberExpression" &&
  !node.computed &&
  isNamed(node.object, object) &&
  node.property.type === "Identifier" &&
  (name === undefined || node.property.name === name);

const isAstNode = (value: unknown): value is AstNode =>
  typeof value === "object" && value !== null && typeof (value as { type?: unknown }).type === "string";

export const childrenOf = (node: AstNode, sourceCode: SourceCode): AstNode[] => {
  const fields = node as unknown as Record<string, unknown>;
  return (sourceCode.visitorKeys[node.type] ?? []).flatMap((key) => {
    const value = fields[key];
    return Array.isArray(value) ? value.filter(isAstNode) : isAstNode(value) ? [value] : [];
  });
};

export const findNode = (
  root: AstNode,
  sourceCode: SourceCode,
  visit: (node: AstNode) => boolean | undefined,
): AstNode | null => {
  const stack = [root];
  for (let node = stack.pop(); node; node = stack.pop()) {
    if (visit(node)) return node;
    stack.push(...childrenOf(node, sourceCode).reverse());
  }
  return null;
};

const nonExpressionStringParents = new Set([
  "ImportDeclaration",
  "ExportNamedDeclaration",
  "ExportAllDeclaration",
  "ImportSpecifier",
  "ExportSpecifier",
  "ImportAttribute",
  "TSLiteralType",
  "TSModuleDeclaration",
  "TSExternalModuleReference",
  "TSImportType",
  "TSPropertySignature",
  "TSMethodSignature",
  "TSAbstractMethodDefinition",
  "TSAbstractPropertyDefinition",
]);

export const isStringExpression = (node: Literal): boolean => {
  if (typeof node.value !== "string") return false;
  const { parent } = node;
  if (!parent) return true;
  if (nonExpressionStringParents.has(parent.type)) return false;
  if (parent.type === "ExpressionStatement") return parent.directive === undefined;
  if (parent.type === "TSEnumMember") return parent.id !== node;
  const keyed =
    parent.type === "Property" ||
    parent.type === "MethodDefinition" ||
    parent.type === "PropertyDefinition" ||
    parent.type === "AccessorProperty";
  return !keyed || parent.computed || parent.key !== node;
};

export const isTemplateChunk = (node: TemplateElement) => node.parent?.type === "TemplateLiteral";

export const stringTextVisitor = (check: (node: Literal | TemplateElement, text: string) => void): RuleVisitor => ({
  Literal: (node) => {
    if (isStringExpression(node)) check(node, node.raw);
  },
  TemplateElement: (node) => {
    if (isTemplateChunk(node)) check(node, node.value.raw);
  },
});

export const sourceOf = (node: { source: Literal }) => String(node.source.value);

export const isValueImport = (node: ImportDeclaration) => node.importKind !== "type";

export const isTestFile = (filename: string) => /\.(?:test|spec)\.tsx?$/.test(filename);
