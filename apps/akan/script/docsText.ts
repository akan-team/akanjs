import { ts } from "../../../pkgs/@akanjs/devkit/util/typescript";

export const textOf = (node: ts.Node, sourceFile: ts.SourceFile): string => {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isJsxText(node)) return node.text.replace(/\s+/g, " ");
  if (ts.isJsxExpression(node)) return node.expression ? textOf(node.expression, sourceFile) : "";
  if (ts.isParenthesizedExpression(node)) return textOf(node.expression, sourceFile);
  if (ts.isJsxElement(node) || ts.isJsxFragment(node))
    return node.children.map((child) => textOf(child, sourceFile)).join("");
  return "";
};

export const enOf = (call: ts.CallExpression, sourceFile: ts.SourceFile) => {
  const arg = call.arguments[0];
  if (!arg || !ts.isObjectLiteralExpression(arg)) return null;
  const en = arg.properties.find(
    (prop): prop is ts.PropertyAssignment => ts.isPropertyAssignment(prop) && prop.name.getText(sourceFile) === "en",
  );
  return en ? textOf(en.initializer, sourceFile).trim() : null;
};
