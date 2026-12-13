import fs from "node:fs";
import path from "node:path";
import type ts from "typescript";
import { loadTypescript, type TypeScript } from "../util/loadTypescript";

export class AsyncDefaultExportDetector {
  static async detect(moduleAbsPath: string): Promise<boolean> {
    try {
      const typescript = await loadTypescript();
      const source = fs.readFileSync(path.resolve(moduleAbsPath), "utf8");
      const sourceFile = typescript.createSourceFile(
        moduleAbsPath,
        source,
        typescript.ScriptTarget.Latest,
        true,
        /\.[tj]sx$/.test(moduleAbsPath) ? typescript.ScriptKind.TSX : typescript.ScriptKind.TS,
      );
      return new AsyncDefaultExportDetector(typescript).detectInSourceFile(sourceFile);
    } catch {
      return false;
    }
  }

  #ts: TypeScript;

  constructor(typescript: TypeScript) {
    this.#ts = typescript;
  }

  detectInSourceFile(sourceFile: ts.SourceFile): boolean {
    const ts = this.#ts;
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
    const ts = this.#ts;
    return ts.canHaveModifiers(node) && (ts.getModifiers(node)?.some((modifier) => modifier.kind === kind) ?? false);
  }

  #isAsyncFunctionExpression(node?: ts.Expression): boolean {
    const ts = this.#ts;
    return Boolean(
      node &&
        (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) &&
        this.#hasModifier(node, ts.SyntaxKind.AsyncKeyword),
    );
  }
}
