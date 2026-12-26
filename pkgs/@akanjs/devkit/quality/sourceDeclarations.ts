import { ts } from "../util/typescript";
import type { SourceFileInfo } from "./qualityScanner";

export interface TopLevelDeclaration {
  name: string;
  kind: string;
  line: number;
  exported: boolean;
  node: ts.Statement;
}

export const isExported = (node: ts.Node) => {
  return !!(ts.getCombinedModifierFlags(node as ts.Declaration) & ts.ModifierFlags.Export);
};

export const isFunctionLikeInitializer = (node: ts.Expression | undefined) => {
  return !!node && (ts.isArrowFunction(node) || ts.isFunctionExpression(node));
};

export const getLine = (sourceFile: ts.SourceFile, node: ts.Node) => {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
};

export const isEnumClassStatement = (sourceFile: ts.SourceFile, statement: ts.Statement) => {
  if (!ts.isClassDeclaration(statement)) return false;
  const heritageClause = statement.heritageClauses?.find((clause) => clause.token === ts.SyntaxKind.ExtendsKeyword);
  const expression = heritageClause?.types[0]?.expression;
  return !!expression && expression.getText(sourceFile).startsWith("enumOf(");
};

const getTopLevelDeclaration = (sourceFile: ts.SourceFile, statement: ts.Statement): TopLevelDeclaration[] => {
  const line = getLine(sourceFile, statement);
  const declared = (name: string, kind: string, at = line) => ({
    name,
    kind,
    line: at,
    exported: isExported(statement),
    node: statement,
  });
  if (ts.isClassDeclaration(statement) && statement.name) return [declared(statement.name.text, "class")];
  if (ts.isFunctionDeclaration(statement) && statement.name) return [declared(statement.name.text, "function")];
  if (ts.isInterfaceDeclaration(statement)) return [declared(statement.name.text, "interface")];
  if (ts.isTypeAliasDeclaration(statement)) return [declared(statement.name.text, "type")];
  if (ts.isEnumDeclaration(statement)) return [declared(statement.name.text, "enum")];
  if (ts.isVariableStatement(statement))
    return statement.declarationList.declarations
      .filter((declaration) => ts.isIdentifier(declaration.name))
      .map((declaration) =>
        declared((declaration.name as ts.Identifier).text, "variable", getLine(sourceFile, declaration)),
      );
  if (ts.isExportDeclaration(statement))
    return [{ name: "export declaration", kind: "export", line, exported: true, node: statement }];
  return [];
};

export const getTopLevelDeclarations = (sourceFile: SourceFileInfo): TopLevelDeclaration[] => {
  return sourceFile.sourceFile.statements.flatMap((statement) =>
    getTopLevelDeclaration(sourceFile.sourceFile, statement),
  );
};

export const findPatternLines = (content: string, pattern: RegExp) => {
  return content.split(/\r?\n/).flatMap((line, index) => (pattern.test(line) ? [index + 1] : []));
};

export const isPascalCaseName = (name: string) => {
  return /^[A-Z]/.test(name) && !/^[A-Z0-9_]+$/.test(name);
};

export const sysSegments = (file: string) => {
  const segments = file.split("/");
  return segments[0] === "apps" || segments[0] === "libs" ? segments : null;
};

export const isPageRouteFile = (file: string) => {
  return sysSegments(file)?.[2] === "page";
};

export const isUiComponentFile = (file: string) => {
  return sysSegments(file)?.[2] === "ui";
};
