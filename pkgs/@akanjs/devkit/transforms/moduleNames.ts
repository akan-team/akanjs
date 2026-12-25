import { ts } from "../util/typescript";

export interface ImportedName {
  specifier: string;
  /** `*` for a namespace import, `default` for a default import. */
  imported: string;
}

/** The names a module takes from others and the ones it gives, as its import and export lists write them. */
export class ModuleNames {
  readonly imports = new Map<string, ImportedName>();
  /** The modules imported for their effect alone. */
  readonly bare: string[] = [];
  /** By exported name, the name it has in the file. */
  readonly exported = new Map<string, string>();
  readonly reexports = new Map<string, ImportedName>();
  /** The modules of each `export *`. */
  readonly stars: string[] = [];
  readonly types = new Set<string>();

  readImport(statement: ts.ImportDeclaration): void {
    if (!ts.isStringLiteral(statement.moduleSpecifier)) return;
    const specifier = statement.moduleSpecifier.text;
    const clause = statement.importClause;
    if (!clause) {
      this.bare.push(specifier);
      return;
    }
    if (clause.phaseModifier === ts.SyntaxKind.TypeKeyword) return;
    if (clause.name) this.imports.set(clause.name.text, { specifier, imported: "default" });
    const bindings = clause.namedBindings;
    if (!bindings) return;
    if (ts.isNamespaceImport(bindings)) {
      this.imports.set(bindings.name.text, { specifier, imported: "*" });
      return;
    }
    for (const element of bindings.elements)
      if (!element.isTypeOnly)
        this.imports.set(element.name.text, { specifier, imported: (element.propertyName ?? element.name).text });
  }

  readExportList(statement: ts.ExportDeclaration): void {
    const from = statement.moduleSpecifier;
    const specifier = from && ts.isStringLiteral(from) ? from.text : null;
    const clause = statement.exportClause;
    if (!clause) {
      if (specifier && !statement.isTypeOnly) this.stars.push(specifier);
      return;
    }
    if (ts.isNamespaceExport(clause)) {
      if (statement.isTypeOnly) this.types.add(clause.name.text);
      else if (specifier) this.reexports.set(clause.name.text, { specifier, imported: "*" });
      return;
    }
    for (const element of clause.elements) {
      const exported = element.name.text;
      const local = (element.propertyName ?? element.name).text;
      if (statement.isTypeOnly || element.isTypeOnly) this.types.add(exported);
      else if (specifier) this.reexports.set(exported, { specifier, imported: local });
      else this.exported.set(exported, local);
    }
  }
}
