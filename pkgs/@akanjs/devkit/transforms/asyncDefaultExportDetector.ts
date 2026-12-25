import fs from "node:fs";
import path from "node:path";
import { loadTypescript, type TypeScript } from "../util/loadTypescript";
import type { ts } from "../util/typescript";

export class AsyncDefaultExportDetector {
  static async detect(moduleAbsPath: string): Promise<boolean> {
    try {
      const typescript = await loadTypescript();
      const source = fs.readFileSync(path.resolve(moduleAbsPath), "utf8");
      const { TS, TSX } = typescript.ts.ScriptKind;
      const sourceFile = typescript.parseSource(moduleAbsPath, source, /\.[tj]sx$/.test(moduleAbsPath) ? TSX : TS);
      return new AsyncDefaultExportDetector(typescript).detectInSourceFile(sourceFile);
    } catch {
      return false;
    }
  }

  #typescript: TypeScript;

  constructor(typescript: TypeScript) {
    this.#typescript = typescript;
  }

  detectInSourceFile(sourceFile: ts.SourceFile): boolean {
    const { ts } = this.#typescript;
    const asyncBindings = new Map<string, boolean>();
    let defaultIdentifier: string | null = null;

    for (const statement of sourceFile.statements) {
      if (ts.isFunctionDeclaration(statement)) {
        if (this.#hasModifier(statement, ts.SyntaxKind.DefaultKeyword)) {
          return this.#hasModifier(statement, ts.SyntaxKind.AsyncKeyword);
        }
        if (statement.name) {
          asyncBindings.set(statement.name.text, this.#hasModifier(statement, ts.SyntaxKind.AsyncKeyword));
        }
        continue;
      }

      if (ts.isVariableStatement(statement)) {
        for (const declaration of statement.declarationList.declarations) {
          if (!ts.isIdentifier(declaration.name)) continue;
          asyncBindings.set(declaration.name.text, this.#isAsyncFunctionExpression(declaration.initializer));
        }
        continue;
      }

      if (ts.isExportAssignment(statement)) {
        if (this.#isAsyncFunctionExpression(statement.expression)) return true;
        // `export default layout()….render(fn)`: the loader unfolds the chain into an async adapter whatever `fn` is.
        if (ts.isCallExpression(statement.expression)) return true;
        if (ts.isIdentifier(statement.expression)) defaultIdentifier = statement.expression.text;
        continue;
      }

      if (ts.isExportDeclaration(statement) && statement.exportClause && ts.isNamedExports(statement.exportClause)) {
        for (const specifier of statement.exportClause.elements) {
          if (specifier.name.text !== "default") continue;
          defaultIdentifier = specifier.propertyName?.text ?? specifier.name.text;
        }
      }
    }

    return defaultIdentifier ? asyncBindings.get(defaultIdentifier) === true : false;
  }

  #hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
    const { ts, getModifiers } = this.#typescript;
    return ts.canHaveModifiers(node) && (getModifiers(node)?.some((modifier) => modifier.kind === kind) ?? false);
  }

  #isAsyncFunctionExpression(node?: ts.Expression): boolean {
    const { ts } = this.#typescript;
    return Boolean(
      node &&
      (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) &&
      this.#hasModifier(node, ts.SyntaxKind.AsyncKeyword),
    );
  }
}
