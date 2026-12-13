import { moduleRoleOf, moduleUiRoleOf } from "akanjs/common";
import ts from "typescript";
import { MaintainabilityLimits } from "./maintainabilityLimits";
import { QualityRules } from "./qualityRules";
import type { QualityWarning, SourceFileInfo } from "./qualityScanner";
import { findPatternLines, getLine, getTopLevelDeclarations, isExported } from "./sourceDeclarations";
import { fileWarning } from "./ssrScanner";

const PLACEHOLDER_EXPORT_NAMES = new Set([
  "aa",
  "dumb",
  "dumb2",
  "someBaseLogic",
  "someCommonLogic",
  "someFrontendLogic",
  "someBackendLogic",
]);

// Mirrors the path scope of `no-bang-comment-in-client.grit` in `biome.base.json`.
const isClientReachableFile = (file: string) => {
  if (/\.(test|spec)\.tsx?$/.test(file)) return false;
  const role = moduleRoleOf(file);
  if (role === "constant" || role === "store" || moduleUiRoleOf(file)) return true;
  const segments = file.split("/");
  if (segments.includes("ui") || segments.includes("webkit")) return /\.tsx?$/.test(file);
  if (segments.includes("common")) return file.endsWith(".ts");
  return segments.includes("page") && file.endsWith(".tsx");
};

// Bun keeps `//!` and `/*!` through minification. GritQL's `file($name, $body)` spans tokens only, so the grit rule
// misses a marker in the file's leading or trailing trivia; the raw text is read here.
const getBangCommentWarnings = (sourceFile: SourceFileInfo): QualityWarning[] => {
  if (!isClientReachableFile(sourceFile.file)) return [];
  // Anchored to line start or to whitespace after code, so a literal like `"https://host//!path"` is not a hit.
  return findPatternLines(sourceFile.content, /(?:^|[^\s/][ \t]+)\/[*/]!/).map((line) =>
    fileWarning(
      "akan.file.bang-comment-in-client",
      "file",
      sourceFile.file,
      "A `//!` or `/*!` marker survives minification and ships to the browser.",
      line,
    ),
  );
};

const getPlaceholderExportWarnings = (sourceFile: SourceFileInfo): QualityWarning[] => {
  if (!sourceFile.file.endsWith("/index.ts") && !sourceFile.file.endsWith("/index.tsx")) return [];
  return getTopLevelDeclarations(sourceFile)
    .filter((declaration) => declaration.exported && PLACEHOLDER_EXPORT_NAMES.has(declaration.name))
    .map((declaration) =>
      fileWarning(
        "akan.file.placeholder-export",
        "file",
        sourceFile.file,
        `Generated or barrel index file should not export placeholder "${declaration.name}".`,
        declaration.line,
      ),
    );
};

const getDictionaryTextWarnings = (sourceFile: SourceFileInfo): QualityWarning[] => {
  if (!sourceFile.file.endsWith(".dictionary.ts")) return [];
  const stalePatterns = [{ pattern: /\b[A-Z][A-Za-z0-9]* description\b/, label: "scaffold description text" }];
  return stalePatterns.flatMap(({ pattern, label }) =>
    findPatternLines(sourceFile.content, pattern).map((line) =>
      fileWarning(
        "akan.file.dictionary-stale-text",
        "file",
        sourceFile.file,
        `Dictionary text appears to contain ${label}.`,
        line,
      ),
    ),
  );
};

const getGlobalMutationWarnings = (sourceFile: SourceFileInfo): QualityWarning[] => {
  const warnings: QualityWarning[] = [];
  for (const statement of sourceFile.sourceFile.statements) {
    const warn = (rule: string, message: string) =>
      warnings.push(fileWarning(rule, "file", sourceFile.file, message, getLine(sourceFile.sourceFile, statement)));
    if (ts.isModuleDeclaration(statement) && statement.name.getText(sourceFile.sourceFile) === "global")
      warn("akan.file.global-declaration", "Global declarations require an explicit low-level integration allowlist.");
    if (ts.isInterfaceDeclaration(statement) && statement.name.text === "Window")
      warn(
        "akan.file.window-augmentation",
        "Window augmentation should be isolated to approved browser integration files.",
      );
    if (
      ts.isExpressionStatement(statement) &&
      statement.expression.getText(sourceFile.sourceFile).includes(".prototype.")
    )
      warn(
        "akan.file.prototype-mutation",
        "Prototype mutation should be avoided or isolated to approved low-level integration files.",
      );
  }
  return warnings;
};

const getExportedClassNames = (sourceFile: ts.SourceFile) => {
  return sourceFile.statements
    .filter((statement): statement is ts.ClassDeclaration => ts.isClassDeclaration(statement))
    .filter((statement) => isExported(statement))
    .map((statement) => statement.name?.text)
    .filter((name): name is string => !!name);
};

export class FileHygieneScanner {
  scan(sourceFiles: SourceFileInfo[]): QualityWarning[] {
    return sourceFiles.flatMap((sourceFile) => FileHygieneScanner.#scanFile(sourceFile));
  }

  static #scanFile(sourceFile: SourceFileInfo): QualityWarning[] {
    const warnings: QualityWarning[] = [];
    const lineCount = MaintainabilityLimits.lineCountOf(sourceFile.content);
    if (lineCount > QualityRules.maxFileLines)
      warnings.push(
        fileWarning(
          "akan.file.max-lines",
          "file",
          sourceFile.file,
          `File has ${lineCount} lines. Keep single files under ${QualityRules.maxFileLines} lines.`,
        ),
      );

    warnings.push(...getBangCommentWarnings(sourceFile));
    warnings.push(...getPlaceholderExportWarnings(sourceFile));
    warnings.push(...getDictionaryTextWarnings(sourceFile));
    warnings.push(...getGlobalMutationWarnings(sourceFile));

    const exportedClassNames = getExportedClassNames(sourceFile.sourceFile);
    if (exportedClassNames.length === 0) return warnings;
    const allowedInterfaceNames = new Set(exportedClassNames.map((name) => `${name}Options`));
    for (const declaration of getTopLevelDeclarations(sourceFile)) {
      if (declaration.kind === "class" && exportedClassNames.includes(declaration.name)) continue;
      if (declaration.kind === "interface" && allowedInterfaceNames.has(declaration.name)) continue;
      //? A shape only this class reads (a vendor response it parses) is erased at build; a sibling file buys nothing.
      if ((declaration.kind === "interface" || declaration.kind === "type") && !declaration.exported) continue;
      warnings.push(
        fileWarning(
          "akan.file.class-export-global-declaration",
          "file",
          sourceFile.file,
          `Class export files should not declare top-level ${declaration.kind} "${declaration.name}". Move helpers to another file and import them.`,
          declaration.line,
        ),
      );
    }
    return warnings;
  }
}
