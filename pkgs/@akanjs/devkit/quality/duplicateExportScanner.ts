import { createHash } from "node:crypto";
import { moduleRoleOf } from "akanjs/common";
import { ts } from "../util/typescript";
import type { QualityWarning, SourceFileInfo } from "./qualityScanner";
import {
  getLine,
  isEnumClassStatement,
  isExported,
  isFunctionLikeInitializer,
  isPageRouteFile,
  isUiComponentFile,
  sysSegments,
} from "./sourceDeclarations";

interface ExportedFunctionLike {
  name: string;
  kind: "class" | "function" | "function-variable";
  file: string;
  line: number;
  bodyFingerprint?: string;
  duplicateNameExempt: boolean;
}

const isConventionDuplicateNameExempt = (file: string, isEnumClass: boolean) => {
  if (!sysSegments(file)?.includes("lib")) return false;
  const role = moduleRoleOf(file);
  // Model view classes may repeat across modules; enum classes must stay uniquely named.
  if (role === "constant") return !isEnumClass;
  return file.endsWith(".tsx") || (!!role && role !== "dictionary");
};

const getBodyFingerprint = (sourceFile: ts.SourceFile, node: ts.Node | undefined) => {
  if (!node) return undefined;
  const normalizedBody = node.getText(sourceFile).replace(/\s+/g, " ").trim();
  if (normalizedBody.length < 80) return undefined;
  return createHash("sha256").update(normalizedBody).digest("hex");
};

const getExportedFunctionLikes = (sourceFile: SourceFileInfo): ExportedFunctionLike[] => {
  const declarations: ExportedFunctionLike[] = [];
  // UI component names (Card, Button) repeat across apps and libs by design; only the name check is relaxed.
  const nameExempt = isPageRouteFile(sourceFile.file) || isUiComponentFile(sourceFile.file);
  const add = (
    name: string,
    kind: ExportedFunctionLike["kind"],
    node: ts.Node,
    body: ts.Node | undefined,
    isEnumClass = false,
  ) =>
    declarations.push({
      name,
      kind,
      file: sourceFile.file,
      line: getLine(sourceFile.sourceFile, node),
      bodyFingerprint: getBodyFingerprint(sourceFile.sourceFile, body),
      duplicateNameExempt: nameExempt || isConventionDuplicateNameExempt(sourceFile.file, isEnumClass),
    });
  for (const statement of sourceFile.sourceFile.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name && isExported(statement))
      add(statement.name.text, "function", statement, statement.body);
    if (ts.isClassDeclaration(statement) && statement.name && isExported(statement))
      add(statement.name.text, "class", statement, statement, isEnumClassStatement(sourceFile.sourceFile, statement));
    if (ts.isVariableStatement(statement) && isExported(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name) || !isFunctionLikeInitializer(declaration.initializer)) continue;
        add(declaration.name.text, "function-variable", declaration, declaration.initializer);
      }
    }
  }
  return declarations;
};

const groupBy = <T>(items: T[], getKey: (item: T) => string) => {
  const grouped = new Map<string, T[]>();
  for (const item of items) {
    const key = getKey(item);
    grouped.set(key, [...(grouped.get(key) ?? []), item]);
  }
  return grouped;
};

export class DuplicateExportScanner {
  scan(sourceFiles: SourceFileInfo[]): QualityWarning[] {
    const exportedFunctionLikes = sourceFiles.flatMap((sourceFile) => getExportedFunctionLikes(sourceFile));
    const warnings: QualityWarning[] = [];

    const nameCheckedDeclarations = exportedFunctionLikes.filter((declaration) => !declaration.duplicateNameExempt);
    for (const [name, declarations] of groupBy(nameCheckedDeclarations, (declaration) => declaration.name)) {
      if (declarations.length < 2) continue;
      warnings.push({
        rule: "akan.global.duplicate-exported-function-name",
        scope: "global",
        severity: "warning",
        message: `Exported function or class name "${name}" is declared in ${declarations.length} files.`,
        locations: declarations.map(({ file, line }) => ({ file, line })),
      });
    }

    const declarationsWithBody = exportedFunctionLikes.filter((declaration) => declaration.bodyFingerprint);
    for (const [fingerprint, declarations] of groupBy(
      declarationsWithBody,
      (declaration) => declaration.bodyFingerprint ?? "",
    )) {
      const uniqueNames = new Set(declarations.map((declaration) => declaration.name));
      if (declarations.length < 2 || uniqueNames.size < 2 || fingerprint === "") continue;
      warnings.push({
        rule: "akan.global.duplicate-exported-function-body",
        scope: "global",
        severity: "warning",
        message: `Exported functions/classes share the same implementation body: ${declarations
          .map((declaration) => declaration.name)
          .join(", ")}.`,
        locations: declarations.map(({ file, line }) => ({ file, line })),
      });
    }

    return warnings;
  }
}
