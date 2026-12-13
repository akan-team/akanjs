import * as path from "node:path";
import * as ts from "typescript";

import { WithheldDiagnostics } from "./withheldDiagnostics";

export interface ProjectTypecheckResult {
  configPath: string;
  diagnostics: ts.Diagnostic[];
  errors: ts.Diagnostic[];
  warnings: ts.Diagnostic[];
  message: string;
}

export interface TypecheckRecord {
  /** Relative to the workspace root, `/`-separated; `null` for a diagnostic tied to no file. */
  file: string | null;
  line: number;
  col: number;
  code: string;
  severity: "error" | "warning";
  message: string;
}

export class TypeChecker {
  static checkProject(configPath: string, overrides: ts.CompilerOptions = {}): ProjectTypecheckResult {
    const parsedConfig = TypeChecker.parseConfig(configPath);
    const options = { ...parsedConfig.options, ...overrides };
    const host = ts.createIncrementalCompilerHost(options);
    const builderProgram = ts.createIncrementalProgram({
      rootNames: parsedConfig.fileNames,
      options,
      projectReferences: parsedConfig.projectReferences,
      configFileParsingDiagnostics: parsedConfig.errors,
      host,
    });
    const diagnostics = [...TypeChecker.#preEmitDiagnostics(builderProgram), ...builderProgram.emit().diagnostics];
    const errors = diagnostics.filter((diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error);
    const warnings = diagnostics.filter((diagnostic) => diagnostic.category === ts.DiagnosticCategory.Warning);
    return {
      configPath,
      diagnostics,
      errors,
      warnings,
      message: TypeChecker.formatDiagnosticMessages(diagnostics),
    };
  }

  //* getPreEmitDiagnostics on the Program re-checks every file; the builder answers unchanged ones from .tsbuildinfo.
  static #preEmitDiagnostics(builderProgram: ts.BuilderProgram) {
    const { declaration, composite } = builderProgram.getCompilerOptions();
    return ts.sortAndDeduplicateDiagnostics([
      ...builderProgram.getConfigFileParsingDiagnostics(),
      ...builderProgram.getOptionsDiagnostics(),
      ...builderProgram.getSyntacticDiagnostics(),
      ...builderProgram.getGlobalDiagnostics(),
      ...builderProgram.getSemanticDiagnostics(),
      ...(declaration || composite ? builderProgram.getDeclarationDiagnostics() : []),
    ]);
  }

  static parseConfig(configPath: string): ts.ParsedCommandLine {
    const configFile = ts.readConfigFile(configPath, (fileName) => ts.sys.readFile(fileName));
    const configDiagnostics = configFile.error ? [configFile.error] : [];
    if (!configFile.config) {
      const message = TypeChecker.formatDiagnosticMessages(configDiagnostics);
      throw new Error(message || `Error reading tsconfig.json: ${configPath}`);
    }
    const parsedConfig = ts.parseJsonConfigFileContent(
      configFile.config,
      ts.sys,
      path.dirname(configPath),
      undefined,
      configPath,
    );
    if (parsedConfig.errors.length > 0) throw new Error(TypeChecker.formatDiagnosticMessages(parsedConfig.errors));
    return parsedConfig;
  }

  static toRecords(diagnostics: ts.Diagnostic[], root: string): TypecheckRecord[] {
    return diagnostics
      .filter(
        (diagnostic) =>
          diagnostic.category === ts.DiagnosticCategory.Error || diagnostic.category === ts.DiagnosticCategory.Warning,
      )
      .map((diagnostic) => {
        const position =
          diagnostic.file && diagnostic.start !== undefined
            ? diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start)
            : null;
        return {
          file: diagnostic.file ? path.relative(root, diagnostic.file.fileName).split(path.sep).join("/") : null,
          line: position ? position.line + 1 : 0,
          col: position ? position.character + 1 : 0,
          code: `TS${diagnostic.code}`,
          severity: diagnostic.category === ts.DiagnosticCategory.Error ? "error" : "warning",
          message: WithheldDiagnostics.message(diagnostic),
        };
      });
  }

  static formatDiagnosticMessages(diagnostics: ts.Diagnostic[]): string {
    const host: ts.FormatDiagnosticsHost = {
      getCanonicalFileName: (fileName) => fileName,
      getCurrentDirectory: () => process.cwd(),
      getNewLine: () => ts.sys.newLine,
    };
    return diagnostics.map((diagnostic) => WithheldDiagnostics.format(diagnostic, host)).join("");
  }
}
