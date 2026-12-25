import ts from "typescript";

//? TypeScript 7 (#1198) keeps the guards, enums and node types of `ts`; whatever it does another way is a function below.
export { ts };

export const { forEachChild, getDecorators, getModifiers } = ts;

export const parseSource = (fileName: string, text: string, scriptKind?: ts.ScriptKind) =>
  ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, scriptKind);

//? Leaves `node.parent` unset, which spares a second pass over the tree.
export const parseSourceWithoutParents = (fileName: string, text: string, scriptKind?: ts.ScriptKind) =>
  ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, false, scriptKind);

//? `parseDiagnostics` is internal to TypeScript, and the only syntax errors a parse without a program gives.
export const syntaxErrorsOf = (sourceFile: ts.SourceFile): readonly ts.DiagnosticWithLocation[] =>
  (sourceFile as ts.SourceFile & { parseDiagnostics?: readonly ts.DiagnosticWithLocation[] }).parseDiagnostics ?? [];

export const importedFilesOf = (text: string) =>
  ts.preProcessFile(text, true, true).importedFiles.map(({ fileName }) => fileName);

export const createScanner = (skipTrivia: boolean, text?: string) =>
  ts.createScanner(ts.ScriptTarget.Latest, skipTrivia, ts.LanguageVariant.Standard, text);

export const mapChildren = <T extends ts.Node>(node: T, map: (child: ts.Node) => ts.Node): T =>
  ts.visitEachChild(node, map, undefined);

export const createPrinter = ({ omitTrailingSemicolon = false } = {}) => {
  const printer = ts.createPrinter({ removeComments: true, newLine: ts.NewLineKind.LineFeed, omitTrailingSemicolon });
  return {
    printNode: (node: ts.Node, sourceFile: ts.SourceFile) =>
      printer.printNode(ts.EmitHint.Unspecified, node, sourceFile),
    printFile: (sourceFile: ts.SourceFile) => printer.printFile(sourceFile),
  };
};

export const readConfigFile = (configPath: string) => ts.readConfigFile(configPath, ts.sys.readFile);

export const parseConfig = (json: unknown, basePath: string, overrides?: ts.CompilerOptions, configPath?: string) =>
  ts.parseJsonConfigFileContent(json, ts.sys, basePath, overrides, configPath);

export const createCompilerHost = (options: ts.CompilerOptions) => ts.createCompilerHost(options, true);

export const createProgram = (
  rootNames: readonly string[],
  options: ts.CompilerOptions,
  reuse: Pick<ts.CreateProgramOptions, "host" | "oldProgram"> = {},
) => ts.createProgram({ rootNames, options, ...reuse });

export const createIncrementalProgram = (config: ts.ParsedCommandLine, options: ts.CompilerOptions) =>
  ts.createIncrementalProgram({
    rootNames: config.fileNames,
    options,
    projectReferences: config.projectReferences,
    configFileParsingDiagnostics: config.errors,
    host: ts.createIncrementalCompilerHost(options),
  });

export const preEmitDiagnosticsOf = (program: ts.Program) => ts.getPreEmitDiagnostics(program);

export const diagnosticText = ({ messageText }: Pick<ts.Diagnostic, "messageText">, newLine = "\n") =>
  ts.flattenDiagnosticMessageText(messageText, newLine);

export const resolvedFileOf = (specifier: string, fromFile: string, options: ts.CompilerOptions) =>
  ts.resolveModuleName(specifier, fromFile, options, ts.sys).resolvedModule?.resolvedFileName;

export const documentationOf = (symbol: ts.Symbol, checker: ts.TypeChecker) =>
  ts.displayPartsToString(symbol.getDocumentationComment(checker));
