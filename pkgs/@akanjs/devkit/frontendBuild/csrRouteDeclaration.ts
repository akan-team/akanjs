import { tryParseRouteModuleKey } from "akanjs/common";
import ts from "typescript";
import type { PageEntry } from "../artifact/implicitRootLayout";
import { type RouteChainStage, RouteSourceValidator } from "../routeAnalysis/routeSourceValidator";

type LiteralValue = string | number | boolean | LiteralObject;
interface LiteralObject {
  [key: string]: LiteralValue;
}

export interface CsrRouteDeclaration {
  args: { kind: "param" | "search" | "breakpoint"; name: string }[];
  pageConfig?: LiteralObject;
  hasGuard?: boolean;
  hasLoading?: boolean;
  hasNotFound?: boolean;
  hasError?: boolean;
}

const argStages = ["param", "search", "breakpoint"] as const;
const sharedStages = [...argStages, "config", "head", "guard", "loading", "render"];
const stagesOf = {
  page: new Set([...sharedStages, "prompt", "app"]),
  layout: new Set([...sharedStages, "notFound", "error"]),
};

//? Imported dynamically, as the validator is: both pull in `typescript`.
//? Null means "load at boot", which is right for any module, so every shape not settled off the source reads as null.
export class CsrRouteDeclarationReader {
  static async readEntry({ key, moduleAbsPath }: PageEntry): Promise<CsrRouteDeclaration | null> {
    const parsed = tryParseRouteModuleKey(key);
    if (!parsed || parsed.kind === "overrides" || parsed.isInternalRootLayout) return null;
    const file = Bun.file(moduleAbsPath);
    if (!(await file.exists())) return null;
    return CsrRouteDeclarationReader.read(await file.text(), moduleAbsPath, parsed.kind);
  }

  static read(source: string, filePath: string, kind: "page" | "layout"): CsrRouteDeclaration | null {
    const sourceFile = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    if (!CsrRouteDeclarationReader.#exportsDefaultAlone(sourceFile)) return null;
    const chain = RouteSourceValidator.inlineChainOf(sourceFile);
    if (!chain || chain.kind !== kind || !CsrRouteDeclarationReader.#imports(sourceFile, kind)) return null;
    const allowed = stagesOf[kind];
    if (chain.stages.some((stage) => !allowed.has(stage.name))) return null;
    const count = (name: string) => chain.stages.filter((stage) => stage.name === name).length;
    //? A second `.guard()` throws as the module is evaluated; a second `.config()` replaces the first.
    if (count("render") === 0 || count("guard") > 1 || count("config") > 1) return null;
    const args = CsrRouteDeclarationReader.#argsOf(chain.stages);
    if (!args) return null;
    let pageConfig: LiteralObject | undefined;
    for (const stage of chain.stages) {
      if (stage.name === "config") {
        const config = stage.args.length === 1 ? CsrRouteDeclarationReader.#literalOf(stage.args[0]) : undefined;
        if (typeof config !== "object") return null;
        pageConfig = config;
      } else if (stage.name === "guard" && !CsrRouteDeclarationReader.#isInlineFunction(stage.args[0])) return null;
      else if (stage.name === "loading" && !CsrRouteDeclarationReader.#isLoading(stage, kind)) return null;
    }
    return {
      args,
      ...(pageConfig ? { pageConfig } : {}),
      ...(count("guard") ? { hasGuard: true } : {}),
      ...(count("loading") ? { hasLoading: true } : {}),
      //? Unlike a guard or a fallback, these two are wrapped whatever they are handed, so the module always has them.
      ...(count("notFound") ? { hasNotFound: true } : {}),
      ...(count("error") ? { hasError: true } : {}),
    };
  }

  static #exportsDefaultAlone(sourceFile: ts.SourceFile) {
    return sourceFile.statements.every((statement) => {
      if (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) return true;
      if (ts.isExportAssignment(statement)) return !statement.isExportEquals;
      if (ts.isExportDeclaration(statement)) {
        const clause = statement.exportClause;
        if (statement.isTypeOnly) return true;
        return !!clause && ts.isNamedExports(clause) && clause.elements.every((element) => element.isTypeOnly);
      }
      const modifiers = ts.canHaveModifiers(statement) ? ts.getModifiers(statement) : undefined;
      return !modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword);
    });
  }

  //? A local `page` is not the builder, and what its chain returns is not known from here.
  static #imports(sourceFile: ts.SourceFile, name: string) {
    return sourceFile.statements.some((statement) => {
      if (!ts.isImportDeclaration(statement) || statement.importClause?.isTypeOnly) return false;
      const bindings = statement.importClause?.namedBindings;
      if (!bindings || !ts.isNamedImports(bindings)) return false;
      return bindings.elements.some(
        (element) => !element.isTypeOnly && !element.propertyName && element.name.text === name,
      );
    });
  }

  //? `.param()`, `.search()` and `.breakpoint()` alone add to `RouteDefinition.args`. A repeated name, `lang`, or an
  //? app sharing an arg's name throws as the module is evaluated.
  static #argsOf(stages: RouteChainStage[]) {
    const args: CsrRouteDeclaration["args"] = [];
    const taken = new Set(["lang"]);
    for (const stage of stages) {
      const kind = argStages.find((name) => name === stage.name) ?? null;
      if (!kind && stage.name !== "app") continue;
      const first = stage.args[0];
      if (!first || !ts.isStringLiteralLike(first) || taken.has(first.text)) return null;
      taken.add(first.text);
      if (kind) args.push({ kind, name: first.text });
    }
    return args;
  }

  static #isInlineFunction(node: ts.Expression | undefined) {
    const expression = RouteSourceValidator.unwrapExpression(node);
    return !!expression && (ts.isArrowFunction(expression) || ts.isFunctionExpression(expression));
  }

  //? `atPress` is refused on a layout and for a delay below zero, both as the module is evaluated.
  static #isLoading(stage: RouteChainStage, kind: "page" | "layout") {
    if (!CsrRouteDeclarationReader.#isInlineFunction(stage.args[0]) || stage.args.length > 2) return false;
    if (stage.args.length === 1) return true;
    const option = CsrRouteDeclarationReader.#literalOf(stage.args[1]);
    if (kind !== "page" || typeof option !== "object") return false;
    const atPress: LiteralValue | undefined = option.atPress;
    if (atPress === undefined || typeof atPress === "boolean") return true;
    return typeof atPress === "object" && typeof atPress.delayMs === "number" && atPress.delayMs >= 0;
  }

  //? Undefined for anything that is not a literal through and through. `undefined` and `null` values are among them:
  //? the runtime counts a key set to `undefined` as explicit, and JSON would drop it.
  static #literalOf(node: ts.Expression | undefined): LiteralValue | undefined {
    const expression = RouteSourceValidator.unwrapExpression(node);
    if (!expression) return undefined;
    if (ts.isStringLiteral(expression)) return expression.text;
    if (expression.kind === ts.SyntaxKind.TrueKeyword) return true;
    if (expression.kind === ts.SyntaxKind.FalseKeyword) return false;
    if (ts.isNumericLiteral(expression)) return CsrRouteDeclarationReader.#finite(Number(expression.text));
    if (
      ts.isPrefixUnaryExpression(expression) &&
      expression.operator === ts.SyntaxKind.MinusToken &&
      ts.isNumericLiteral(expression.operand)
    )
      return CsrRouteDeclarationReader.#finite(-Number(expression.operand.text));
    if (!ts.isObjectLiteralExpression(expression)) return undefined;
    const literal: LiteralObject = {};
    for (const property of expression.properties) {
      if (!ts.isPropertyAssignment(property)) return undefined;
      const name = property.name;
      if (!ts.isIdentifier(name) && !ts.isStringLiteral(name)) return undefined;
      const value = CsrRouteDeclarationReader.#literalOf(property.initializer);
      //? `__proto__` in an object literal sets the prototype rather than a key.
      if (value === undefined || name.text === "__proto__") return undefined;
      literal[name.text] = value;
    }
    return literal;
  }

  //? JSON has no Infinity and writes -0 as 0.
  static #finite(value: number) {
    return Number.isFinite(value) && !Object.is(value, -0) ? value : undefined;
  }
}
