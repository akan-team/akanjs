import path from "node:path";
import { capitalize } from "akanjs/common";
import type { Sys } from "../command";
import { forEachChild, ts } from "../util/typescript";
import {
  factoryArrowOf,
  findClassDeclaration,
  firstHeritageCall,
  firstObjectReturnedByArrow,
  propertyName,
  sourceFileFor,
} from "./sourceAst";

export interface ExtendedGuards {
  entries: [verb: string, guard: string][];
  imports: Record<string, string[]>;
}

const closedGuards: ExtendedGuards = {
  entries: ["root", "get", "cru"].map((verb) => [verb, "None"]),
  imports: { "akanjs/signal": ["None"] },
};

/** What a module that extends the model of a library takes over from the library's own source. */
export class ModuleExtension {
  constructor(
    readonly libs: readonly string[],
    readonly guards: ExtendedGuards,
    readonly states: readonly string[],
    /** The library whose guards could not be taken over, so the module starts with every one of them closed. */
    readonly closedFor: string | null,
  ) {}

  static async read(sys: Sys, name: string, libs: readonly string[]): Promise<ModuleExtension> {
    const sources = await Promise.all(
      libs.map(async (lib) => ({
        lib,
        signal: await ModuleExtension.#sourceOf(sys, lib, name, "signal"),
        store: await ModuleExtension.#sourceOf(sys, lib, name, "store"),
      })),
    );
    //? Of two libraries the server answers with the slice of the later one, which is the one that may extend the other.
    const answering = sources.findLast(({ signal }) => signal);
    const guards = answering?.signal ? ModuleExtension.#guardsOf(answering.signal, answering.lib, name) : null;
    const states = sources.flatMap(({ store }) => (store ? ModuleExtension.#statesOf(store, name) : []));
    return new ModuleExtension(
      libs,
      guards ?? closedGuards,
      [...new Set(states)],
      guards ? null : (answering?.lib ?? ""),
    );
  }

  static async #sourceOf(sys: Sys, lib: string, name: string, role: "signal" | "store") {
    const file = `libs/${lib}/lib/${name}/${name}.${role}.ts`;
    return (await sys.workspace.exists(file)) ? sourceFileFor(file, await sys.workspace.readFile(file)) : null;
  }

  static #callOf(source: ts.SourceFile, className: string) {
    const declared = findClassDeclaration(source, className);
    return declared && firstHeritageCall(declared);
  }

  static #guardsOf(source: ts.SourceFile, lib: string, name: string): ExtendedGuards | null {
    const option = ModuleExtension.#callOf(source, `${capitalize(name)}Slice`)?.arguments[1];
    if (!option || !ts.isObjectLiteralExpression(option)) return null;
    const guards = option.properties.find((property) => propertyName(property) === "guards");
    if (!guards || !ts.isPropertyAssignment(guards) || !ts.isObjectLiteralExpression(guards.initializer)) return null;
    const imported = ModuleExtension.#importsOf(source, lib);
    const imports = new Map<string, Set<string>>();
    const entries: ExtendedGuards["entries"] = [];
    for (const property of guards.initializer.properties) {
      const verb = propertyName(property);
      if (!verb || !ts.isPropertyAssignment(property)) return null;
      for (const local of ModuleExtension.#namesIn(property.initializer)) {
        const from = imported.get(local);
        if (!from) return null;
        imports.set(from.source, (imports.get(from.source) ?? new Set()).add(from.specifier));
      }
      entries.push([verb, ModuleExtension.#textOf(property.initializer, source)]);
    }
    return { entries, imports: Object.fromEntries([...imports].map(([key, names]) => [key, [...names]])) };
  }

  static #textOf(guard: ts.Expression, source: ts.SourceFile): string {
    return ts.isArrayLiteralExpression(guard)
      ? `[${guard.elements.map((element) => element.getText(source)).join(", ")}]`
      : guard.getText(source);
  }

  static #namesIn(guard: ts.Node): string[] {
    if (ts.isIdentifier(guard)) return [guard.text];
    if (ts.isPropertyAccessExpression(guard)) return ModuleExtension.#namesIn(guard.expression);
    if (ts.isPropertyAssignment(guard)) return ModuleExtension.#namesIn(guard.initializer);
    const names: string[] = [];
    forEachChild(guard, (child) => void names.push(...ModuleExtension.#namesIn(child)));
    return names;
  }

  //? Only what the extending module can import as well: the framework, and the `srvkit` of a library.
  static #importsOf(source: ts.SourceFile, lib: string) {
    const imported = new Map<string, { source: string; specifier: string }>();
    for (const statement of source.statements) {
      if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
      const bindings = statement.importClause?.namedBindings;
      if (!bindings || !ts.isNamedImports(bindings)) continue;
      const from = ModuleExtension.#reachableFrom(statement.moduleSpecifier.text, lib);
      if (from)
        for (const { name, propertyName: original } of bindings.elements)
          imported.set(name.text, {
            source: from,
            specifier: original ? `${original.text} as ${name.text}` : name.text,
          });
    }
    return imported;
  }

  static #reachableFrom(specifier: string, lib: string) {
    if (/^(akanjs\/|@libs\/)/.test(specifier)) return specifier;
    const inLib = specifier.startsWith(".") ? path.posix.join(`${lib}/lib/model`, specifier) : "";
    return inLib.startsWith(`${lib}/srvkit`) ? `@libs/${inLib}` : null;
  }

  //? `self: new cnst.User()` of the library is an instance of its own class, without the fields the app adds.
  static #statesOf(source: ts.SourceFile, name: string): string[] {
    const call = ModuleExtension.#callOf(source, `${capitalize(name)}Store`);
    const build = call && factoryArrowOf(call);
    return (
      (build && firstObjectReturnedByArrow(build))?.properties.flatMap((property) => {
        const state = propertyName(property);
        const value = ts.isPropertyAssignment(property) ? property.initializer : null;
        const isModel = value && ts.isNewExpression(value) && !value.arguments?.length;
        return state && isModel && value.expression.getText(source) === `cnst.${capitalize(name)}` ? [state] : [];
      }) ?? []
    );
  }
}
