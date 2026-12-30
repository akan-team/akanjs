import path from "node:path";
import { lowerlize } from "akanjs/common";
import type { Sys } from "../command";
import { statementsIn } from "../util/moduleRecord";
import { ts } from "../util/typescript";
import { ModuleLayout } from "../workspace/moduleLayout";
import { getSysRoot, moduleComponentName, moduleSourcePaths } from "./modulePaths";
import { sourceFileFor } from "./sourceAst";
import { ensureBaseImport, ensureNamedImport } from "./sourceImports";
import type { WorkflowDiagnostic } from "./types";

const builtInFieldTypes = new Set(["String", "Boolean", "Date"]);
const baseFieldTypes = new Set(["Int", "Float", "ID", "Any"]);
const refusedFieldTypes = new Map<string, string>([
  ...["Binary", "ByteStream", "ImageResult"].map(
    (type) => [type, "which no model stores. Use the File model for a file or an image"] as const,
  ),
  ["Map", "which needs the type of its values. Write `field(Map, { of: Int })` by hand in the Input class"],
]);
const fieldTypeReference = /^\[*([A-Za-z_$][\w$]*)((?:\.[A-Za-z_$][\w$]*)*)\]*$/;

export const ensureBaseTypeImport = (content: string, typeName: string) => {
  const [, name = "", member] = fieldTypeReference.exec(typeName) ?? [];
  if (member || !baseFieldTypes.has(name)) return content;
  return ensureBaseImport(content, name);
};

const valueNamesOf = (content: string) => {
  const names = new Set<string>();
  const source = sourceFileFor("source.ts", content);
  for (const { kind, isType, default: name, namespace, names: listed } of statementsIn(source)) {
    if (kind !== "import" || isType) continue;
    for (const local of [name, namespace]) if (local) names.add(local);
    for (const item of listed ?? []) if (!item.isType) names.add(item.local);
  }
  for (const statement of source.statements) {
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations)
        if (ts.isIdentifier(declaration.name)) names.add(declaration.name.text);
    } else if (
      (ts.isClassDeclaration(statement) || ts.isEnumDeclaration(statement) || ts.isFunctionDeclaration(statement)) &&
      statement.name
    )
      names.add(statement.name.text);
  }
  return names;
};

const modelNamed = (models: string[], typeName: string) =>
  models.find((name) => moduleComponentName(name) === typeName) ??
  models.find((name) => `Light${moduleComponentName(name)}` === typeName);

const libraryHolding = async (sys: Sys, typeName: string) => {
  const libs = (await sys.workspace.getLibs()).filter((lib) => sys.type !== "lib" || lib !== sys.name);
  const modules = await Promise.all(libs.map((lib) => ModuleLayout.modulesOf(sys.workspace.getPath(`libs/${lib}`))));
  return libs.find((_, idx) => {
    const holding = modules[idx].filter(({ kind }) => kind !== "service");
    const models = holding.filter(({ kind }) => kind === "database").map(({ name }) => name);
    return holding.some(({ name }) => moduleComponentName(name) === typeName) || !!modelNamed(models, typeName);
  });
};

const constantReaches = async (sys: Sys, from: string, to: string, seen = new Set<string>()): Promise<boolean> => {
  if (from === to) return true;
  if (seen.has(from) || !(await sys.exists(from))) return false;
  seen.add(from);
  for (const { kind, isType, specifier } of statementsIn(sourceFileFor("source.ts", await sys.readFile(from)))) {
    if (kind !== "import" || isType || !specifier.startsWith(".")) continue;
    const next = path.posix.join(path.posix.dirname(from), `${specifier}.ts`);
    if (await constantReaches(sys, next, to, seen)) return true;
  }
  return false;
};

const byIdOf = (typeName: string, model: string, reason: string) => ({
  diagnostic: {
    severity: "error" as const,
    code: "primitive-field-type-circular",
    input: "type",
    message: `Field type "${typeName}" ${reason}. Hold the id instead: write \`field(ID, { ref: "${lowerlize(model)}" })\` by hand in the Input class.`,
  },
});

export const fieldTypeSource = async (
  sys: Sys,
  module: string,
  typeName: string,
  constantContent: string,
): Promise<{ import?: { name: string; from: string }; model?: string; diagnostic?: WorkflowDiagnostic }> => {
  const reference = fieldTypeReference.exec(typeName);
  if (!reference)
    return {
      diagnostic: {
        severity: "error",
        code: "primitive-field-type-unknown",
        input: "type",
        message: `Field type "${typeName}" is not a type name field() takes. Name one type, such as Address, or a list of one, such as [Address], then plan this again.`,
      },
    };
  const [, name = "", member] = reference;
  const refusal = member ? undefined : refusedFieldTypes.get(name);
  if (refusal)
    return {
      diagnostic: {
        severity: "error",
        code: "primitive-field-type-unsupported",
        input: "type",
        message: `Field type "${typeName}" names ${name}, ${refusal}.`,
      },
    };
  const own = moduleComponentName(module);
  if (!member && [own, `Light${own}`, `${own}Object`, `${own}Input`, `${own}Insight`].includes(name))
    return byIdOf(typeName, own, `is ${own} itself, which its own Input class cannot hold`);
  if (builtInFieldTypes.has(name) || baseFieldTypes.has(name) || valueNamesOf(constantContent).has(name)) return {};
  const [scalars, models] = await Promise.all([sys.getScalarModules(), sys.getDatabaseModules()]);
  const scalar = member ? undefined : scalars.find((scalarName) => moduleComponentName(scalarName) === name);
  if (scalar) return { import: { name, from: `../__scalar/${scalar}/${scalar}.constant` } };
  const model = member ? undefined : modelNamed(models, name);
  const root = getSysRoot(sys);
  const constantPath = `${root}/${moduleSourcePaths(module).constant}`;
  if (model) {
    const target = moduleSourcePaths(model).constant;
    if (await constantReaches(sys, target, moduleSourcePaths(module).constant))
      return byIdOf(
        typeName,
        model,
        `is made of ${own}, so ${constantPath} and ${root}/${target} would import each other`,
      );
    return { import: { name, from: `../${model}/${model}.constant` }, model };
  }
  const typeInLib = member ? member.slice(1) : name;
  const lib = await libraryHolding(sys, typeInLib);
  if (lib)
    return {
      diagnostic: {
        severity: "error",
        code: "primitive-field-type-unknown",
        input: "type",
        message: `Field type "${typeName}" is not imported by ${constantPath}, and libs/${lib} has a ${typeInLib}. Add \`import { cnst as ${lib} } from "@libs/${lib}";\` there, then plan this again with the type ${lib}.${typeInLib}.`,
      },
    };
  const named = (kind: string, names: string[]) =>
    names.length ? `Its ${kind} are ${names.map(moduleComponentName).join(", ")}.` : `It has no ${kind}.`;
  return {
    diagnostic: {
      severity: "error",
      code: "primitive-field-type-unknown",
      input: "type",
      message: [
        `Field type "${typeName}" names ${name}, which is not a built-in or akanjs/base type, not imported by ${constantPath}, and not a scalar or model in ${root}.`,
        named("scalars", scalars),
        named("models", models),
        `Create the scalar with the create-scalar workflow first, or import ${name} into ${constantPath}, then plan this again.`,
      ].join(" "),
    },
  };
};

export const withFieldTypeImport = async (
  sys: Sys,
  module: string,
  { type: typeName, optional }: { type: string; optional: boolean },
  content: string,
  diagnostics: WorkflowDiagnostic[],
) => {
  const withBaseImport = ensureBaseTypeImport(content, typeName);
  const source = await fieldTypeSource(sys, module, typeName, withBaseImport);
  if (source.diagnostic) diagnostics.push(source.diagnostic);
  if (source.model && !optional && !typeName.startsWith("["))
    diagnostics.push({
      severity: "warning",
      code: "primitive-relation-required",
      failureScope: "source-change",
      input: "optional",
      message: `Once the ${moduleComponentName(source.model)} it points at is removed, a required "${typeName}" answers every list that holds it with a 404. Make the field optional, or give it a cascade that removes the two together.`,
    });
  return source.import ? ensureNamedImport(withBaseImport, source.import.from, source.import.name) : withBaseImport;
};
