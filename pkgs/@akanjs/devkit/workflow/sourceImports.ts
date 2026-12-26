import { compareImportNames, compareImportPaths } from "../templates/importOrder";
import { statementsIn } from "../transforms/moduleRecord";
import { lineEndAt, lineStartAt, spliceText } from "../transforms/sourceText";
import { ts } from "../util/typescript";
import { sourceFileFor } from "./sourceAst";

export const importedValuesOf = (source: ts.SourceFile, moduleSpecifier: string) =>
  statementsIn(source)
    .filter(({ kind, isType, specifier }) => kind === "import" && !isType && specifier === moduleSpecifier)
    .flatMap(({ names }) => names ?? [])
    .filter(({ isType }) => !isType)
    .map(({ local }) => local);

export const ensureNamedImport = (content: string, moduleSpecifier: string, name: string) => {
  const source = sourceFileFor("source.ts", content);
  if (importedValuesOf(source, moduleSpecifier).includes(name)) return content;
  const lists = namedImportsOf(source, moduleSpecifier).filter(({ isType }) => !isType);
  const target = lists.find(namesIt(name)) ?? lists[0];
  return target
    ? withImportedName(content, target, name)
    : ensureImportDeclaration(content, moduleSpecifier, `{ ${name} }`);
};

const withImportedName = (content: string, { elements, start, end }: NamedImport, name: string) => {
  const listed = [...elements.filter((element) => element.name !== name), { name, text: name }]
    .sort((a, b) => compareImportNames(a.name, b.name))
    .map(({ text }) => text);
  return spliceText(content, start, end, `{ ${listed.join(", ")} }`);
};

export const ensureImportDeclaration = (content: string, moduleSpecifier: string, clause: string) => {
  const line = `import ${clause} from "${moduleSpecifier}";`;
  const imports = statementsIn(sourceFileFor("source.ts", content)).filter(({ kind }) => kind === "import");
  if (imports.some(({ start, end }) => content.slice(start, end) === line)) return content;
  const isRelative = (specifier: string) => specifier.startsWith(".");
  const peers = imports.filter((entry) => isRelative(entry.specifier) === isRelative(moduleSpecifier));
  const before = peers.find((entry) => compareImportPaths(entry.specifier, moduleSpecifier) > 0);
  if (before) {
    const insertAt = lineStartAt(content, before.start);
    return spliceText(content, insertAt, insertAt, `${line}\n`);
  }
  const after = peers.at(-1) ?? (isRelative(moduleSpecifier) ? imports.at(-1) : undefined);
  if (after) {
    const insertAt = lineEndAt(content, after.end);
    return spliceText(content, insertAt, insertAt, peers.length ? `${line}\n` : `\n${line}\n`);
  }
  const insertAt = imports[0] ? lineStartAt(content, imports[0].start) : 0;
  return spliceText(content, insertAt, insertAt, `${line}\n\n`);
};

export const ensureBaseImport = (content: string, name: string) => ensureNamedImport(content, "akanjs/base", name);

export const ensureNamespaceImport = (
  content: string,
  moduleSpecifier: string,
  name: string,
  { isType = false }: { isType?: boolean } = {},
) =>
  statementsIn(sourceFileFor("source.ts", content)).some(
    ({ kind, namespace }) => kind === "import" && namespace === name,
  )
    ? content
    : ensureImportDeclaration(content, moduleSpecifier, `${isType ? "type " : ""}* as ${name}`);

interface NamedImport {
  isType: boolean;
  elements: { name: string; text: string }[];
  start: number;
  end: number;
}

const namedImportsOf = (source: ts.SourceFile, moduleSpecifier: string): NamedImport[] =>
  source.statements.flatMap((statement) => {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) return [];
    const list = statement.importClause?.namedBindings;
    if (statement.moduleSpecifier.text !== moduleSpecifier || !list || !ts.isNamedImports(list)) return [];
    return [
      {
        isType: statement.importClause?.isTypeOnly ?? false,
        elements: list.elements.map((element) => ({ name: element.name.text, text: element.getText(source) })),
        start: list.getStart(source),
        end: list.getEnd(),
      },
    ];
  });

const namesIt = (name: string) => (list: NamedImport) => list.elements.some((element) => element.name === name);

export const ensureEnumImport = (content: string) => ensureBaseImport(content, "enumOf");

export const ensureConstantTypeImport = (content: string, constantPath: string, typeName: string) => {
  const lists = namedImportsOf(sourceFileFor("source.ts", content), constantPath);
  if (lists.some(namesIt(typeName))) return content;
  const target = lists.find(({ isType }) => isType);
  return target
    ? withImportedName(content, target, typeName)
    : ensureImportDeclaration(content, constantPath, `type { ${typeName} }`);
};
