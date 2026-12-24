import path from "node:path";
import { capitalize, type ModuleRole, moduleRoleOf } from "akanjs/common";
import { ts } from "../util/typescript";
import type { QualityWarning, SourceFileInfo } from "./qualityScanner";
import { getTopLevelDeclarations, isEnumClassStatement, type TopLevelDeclaration } from "./sourceDeclarations";
import { fileWarning } from "./ssrScanner";

type ConventionSuffix = `.${ModuleRole}.ts`;
const conventionSuffixOf = (file: string): ConventionSuffix | null => {
  const role = moduleRoleOf(file);
  return role ? `.${role}.ts` : null;
};

const isExportedConst = (declaration: TopLevelDeclaration) => {
  return (
    declaration.exported &&
    ts.isVariableStatement(declaration.node) &&
    (declaration.node.declarationList.flags & ts.NodeFlags.Const) !== 0
  );
};

const getConventionClassNames = (suffix: ConventionSuffix, model: string) => {
  if (suffix === ".constant.ts") return [`${model}Input`, `${model}Object`, model, `Light${model}`, `${model}Insight`];
  if (suffix === ".document.ts") return [`${model}Filter`, model, `${model}Model`];
  if (suffix === ".service.ts") return [`${model}Service`];
  if (suffix === ".signal.ts") return [`${model}Internal`, `${model}Slice`, `${model}Endpoint`];
  if (suffix === ".store.ts") return [`${model}Store`];
  return [];
};

const isAllowedConventionDeclaration = (
  suffix: ConventionSuffix,
  modelName: string,
  declaration: TopLevelDeclaration,
) => {
  if (suffix === ".dictionary.ts") return isExportedConst(declaration) && declaration.name === "dictionary";
  if (declaration.kind !== "class") return false;
  if (getConventionClassNames(suffix, modelName).includes(declaration.name)) return true;
  return suffix === ".constant.ts" && isEnumClassStatement(declaration.node.getSourceFile(), declaration.node);
};

const getConventionDescription = (suffix: ConventionSuffix, modelName: string) => {
  if (suffix === ".dictionary.ts") return "export const dictionary";
  const names = [
    ...getConventionClassNames(suffix, modelName),
    ...(suffix === ".constant.ts" ? ["enumOf classes"] : []),
  ];
  return names.length > 1 ? `${names.slice(0, -1).join(", ")}, or ${names.at(-1)}` : names[0];
};

export class ConventionFileScanner {
  scan(sourceFiles: SourceFileInfo[]): QualityWarning[] {
    return sourceFiles.flatMap((sourceFile) => ConventionFileScanner.#scanFile(sourceFile));
  }

  static #scanFile(sourceFile: SourceFileInfo): QualityWarning[] {
    const suffix = conventionSuffixOf(sourceFile.file);
    if (!suffix) return [];

    const modelName = capitalize(path.basename(sourceFile.file, suffix));
    return getTopLevelDeclarations(sourceFile)
      .filter((declaration) => !isAllowedConventionDeclaration(suffix, modelName, declaration))
      .map((declaration) =>
        fileWarning(
          `akan.convention${suffix.replace(".ts", "")}`,
          "convention",
          sourceFile.file,
          `${path.basename(sourceFile.file)} should not declare top-level ${declaration.kind} "${declaration.name}". Allowed declarations: ${getConventionDescription(suffix, modelName)}.`,
          declaration.line,
        ),
      );
  }
}
