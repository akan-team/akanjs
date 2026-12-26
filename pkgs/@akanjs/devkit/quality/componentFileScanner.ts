import { RESERVED_ROUTE_CONFIG_EXPORTS } from "akanjs/common";
import { getModifiers, ts } from "../util/typescript";
import type { QualityWarning, SourceFileInfo } from "./qualityScanner";
import {
  getLine,
  isExported,
  isFunctionLikeInitializer,
  isPageRouteFile,
  isPascalCaseName,
} from "./sourceDeclarations";
import { fileWarning } from "./ssrScanner";

interface ComponentFileDeclaration {
  name: string;
  kind: "interface" | "type" | "function" | "variable" | "class" | "enum";
  line: number;
  exported: boolean;
  isDefaultExport: boolean;
}

const isComponentDeclarationFile = (file: string) => {
  if (!file.endsWith(".tsx")) return false;
  const segments = file.split("/");
  const [root, , area] = segments;
  if (root !== "apps" && root !== "libs") return false;
  if (area === "lib" || area === "ui") return true;
  return root === "apps" && area === "page";
};

const isDefaultExportStatement = (statement: ts.Statement) => {
  if (ts.isExportAssignment(statement)) return !statement.isExportEquals;
  if (!ts.canHaveModifiers(statement)) return false;
  return !!getModifiers(statement)?.some((modifier) => modifier.kind === ts.SyntaxKind.DefaultKeyword);
};

const getComponentFileDeclarations = (sourceFile: ts.SourceFile): ComponentFileDeclaration[] => {
  const reExportedNames = new Set<string>();
  for (const statement of sourceFile.statements) {
    if (ts.isExportDeclaration(statement) && statement.exportClause && ts.isNamedExports(statement.exportClause)) {
      for (const element of statement.exportClause.elements)
        reExportedNames.add((element.propertyName ?? element.name).text);
    } else if (ts.isExportAssignment(statement) && ts.isIdentifier(statement.expression))
      reExportedNames.add(statement.expression.text);
  }
  const declarations: ComponentFileDeclaration[] = [];
  for (const statement of sourceFile.statements) {
    const isDefaultExport = isDefaultExportStatement(statement);
    const inlineExported = isExported(statement);
    const add = (name: string, kind: ComponentFileDeclaration["kind"], line: number) =>
      declarations.push({ name, kind, line, exported: inlineExported || reExportedNames.has(name), isDefaultExport });
    if (ts.isInterfaceDeclaration(statement)) add(statement.name.text, "interface", getLine(sourceFile, statement));
    else if (ts.isTypeAliasDeclaration(statement)) add(statement.name.text, "type", getLine(sourceFile, statement));
    else if (ts.isEnumDeclaration(statement)) add(statement.name.text, "enum", getLine(sourceFile, statement));
    else if (ts.isFunctionDeclaration(statement) && statement.name)
      add(statement.name.text, "function", getLine(sourceFile, statement));
    else if (ts.isClassDeclaration(statement) && statement.name)
      add(statement.name.text, "class", getLine(sourceFile, statement));
    else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name)) continue;
        const kind = isFunctionLikeInitializer(declaration.initializer) ? "function" : "variable";
        add(declaration.name.text, kind, getLine(sourceFile, declaration));
      }
    }
  }
  return declarations;
};

// `Like.WithDislike = WithDislike` makes both names components, so the local definition and its Props may stay unexported.
const getCompoundComponentNames = (sourceFile: ts.SourceFile): Set<string> => {
  const names = new Set<string>();
  for (const statement of sourceFile.statements) {
    if (!ts.isExpressionStatement(statement)) continue;
    const { expression } = statement;
    if (!ts.isBinaryExpression(expression) || expression.operatorToken.kind !== ts.SyntaxKind.EqualsToken) continue;
    if (!ts.isPropertyAccessExpression(expression.left) || !isPascalCaseName(expression.left.name.text)) continue;
    names.add(expression.left.name.text);
    if (ts.isIdentifier(expression.right) && isPascalCaseName(expression.right.text)) names.add(expression.right.text);
  }
  return names;
};

const isComponentValueKind = (kind: ComponentFileDeclaration["kind"]) => {
  return kind === "variable" || kind === "function" || kind === "class";
};

const isRestrictedInternalKind = (kind: ComponentFileDeclaration["kind"]) => {
  return kind === "interface" || kind === "type" || kind === "function";
};

const isAllowedComponentExport = (declaration: ComponentFileDeclaration, isPage: boolean) => {
  if (isComponentValueKind(declaration.kind) && isPascalCaseName(declaration.name)) return true;
  return isPage && RESERVED_ROUTE_CONFIG_EXPORTS.has(declaration.name);
};

export class ComponentFileScanner {
  scan(sourceFiles: SourceFileInfo[]): QualityWarning[] {
    return sourceFiles.flatMap((sourceFile) => ComponentFileScanner.#scanFile(sourceFile));
  }

  static #scanFile(sourceFile: SourceFileInfo): QualityWarning[] {
    if (!isComponentDeclarationFile(sourceFile.file)) return [];
    const isPage = isPageRouteFile(sourceFile.file);
    const declarations = getComponentFileDeclarations(sourceFile.sourceFile);
    const compoundComponentNames = getCompoundComponentNames(sourceFile.sourceFile);
    const componentNames = declarations
      .filter((declaration) => declaration.exported && isComponentValueKind(declaration.kind))
      .filter((declaration) => isPascalCaseName(declaration.name))
      .map((declaration) => declaration.name);
    const allowedComponentNames = new Set([...componentNames, ...compoundComponentNames]);
    const allowedPropsInterfaces = new Set([...allowedComponentNames].map((name) => `${name}Props`));
    const warnings: QualityWarning[] = [];
    for (const declaration of declarations) {
      if (declaration.isDefaultExport) continue;
      if (declaration.kind === "interface" && allowedPropsInterfaces.has(declaration.name)) continue;
      if (declaration.exported) {
        if (isAllowedComponentExport(declaration, isPage)) continue;
        warnings.push(
          fileWarning(
            "akan.file.component-export",
            "file",
            sourceFile.file,
            `Component file exports ${declaration.kind} "${declaration.name}", which is not a PascalCase component${isPage ? " or reserved route export" : ""}.`,
            declaration.line,
          ),
        );
        continue;
      }
      if (isComponentValueKind(declaration.kind) && compoundComponentNames.has(declaration.name)) continue;
      if (isRestrictedInternalKind(declaration.kind))
        warnings.push(
          fileWarning(
            "akan.file.component-internal-declaration",
            "file",
            sourceFile.file,
            `Component file declares non-exported ${declaration.kind} "${declaration.name}". Only "interface <Component>Props" may stay internal.`,
            declaration.line,
          ),
        );
    }
    return warnings;
  }
}
