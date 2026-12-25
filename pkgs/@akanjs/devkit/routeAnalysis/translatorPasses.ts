import { forEachChild, getModifiers, ts } from "../util/typescript";
import type { RuntimeLexicalScope } from "./runtimeLexicalScope";
import { climbCasts, inlineFunction, uncast } from "./runtimeSyntax";

//* Where a file hands its translator to another file's function: `titleOf(l, app)`, `<Row l={l} />`.
export interface TranslatorPass {
  line: number;
  text: string;
  /** The name the function is exported under, behind its class or object: `titleOf`, `AppItem.listOf`. */
  to: string;
  /** The argument it is, `0`, or `0.l` for one held in an object under that name. */
  at: string;
}

//? The places of each exported function that take a translator, or for `Live = { titleOf }` the function it names.
export type TranslatorTakers = Record<string, { at: string[] } | { same: string }>;

const property = "l";
const ownModule = /^(?:\.|@(?:apps|libs)\/)/;
const dependencyHooks = new Set([
  "useCallback",
  "useEffect",
  "useImperativeHandle",
  "useInsertionEffect",
  "useLayoutEffect",
  "useMemo",
]);

type Taker = ts.FunctionLikeDeclaration;

const lineOf = (sourceFile: ts.SourceFile, node: ts.Node) =>
  sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;

export class TranslatorPasses {
  /** The private field a class holds its translator in: `this.#l = l`. */
  static readonly kept = `#${property}`;
  readonly #sourceFile: ts.SourceFile;
  readonly #scope: RuntimeLexicalScope;
  readonly #isTranslator: (name: ts.Identifier) => boolean;
  readonly passed: TranslatorPass[] = [];

  constructor(sourceFile: ts.SourceFile, scope: RuntimeLexicalScope, isTranslator: (name: ts.Identifier) => boolean) {
    this.#sourceFile = sourceFile;
    this.#scope = scope;
    this.#isTranslator = isTranslator;
  }

  //? `false` where nothing says the receiver names it as a translator, so the keys it shows there are not read.
  follows(translator: ts.Expression): boolean {
    const { current, parent } = climbCasts(translator);
    if (TranslatorPasses.#isDependency(current, parent) || TranslatorPasses.#isKept(current, parent)) return true;
    const held = TranslatorPasses.#holderOf(current, parent);
    const holder = held?.current ?? current;
    const outer = held?.parent ?? parent;
    if (ts.isJsxExpression(outer) && ts.isJsxAttribute(outer.parent)) {
      if (outer.parent.name.getText(this.#sourceFile) !== property) return false;
      return this.#isTakenBy(outer.parent.parent.parent.tagName, `0.${property}`, translator);
    }
    if (!(ts.isCallExpression(outer) || ts.isNewExpression(outer))) return false;
    const index = outer.arguments?.indexOf(holder as ts.Expression) ?? -1;
    if (index < 0 || outer.arguments?.slice(0, index).some(ts.isSpreadElement)) return false;
    return this.#isTakenBy(uncast(outer.expression), held ? `${index}.${property}` : `${index}`, translator);
  }

  //? React compares what a dependency list holds and reads nothing from it.
  static #isDependency(node: ts.Node, parent: ts.Node): boolean {
    if (!ts.isArrayLiteralExpression(parent) || !ts.isCallExpression(parent.parent)) return false;
    const { expression, arguments: given } = parent.parent;
    const hook = ts.isPropertyAccessExpression(expression) ? expression.name.text : expression.getText();
    return !!node && given.length > 1 && given.at(-1) === parent && dependencyHooks.has(hook);
  }

  //? Only its own class reads a private field back, and there by the name taken for the translator.
  static #isKept(node: ts.Node, parent: ts.Node): boolean {
    if (!ts.isBinaryExpression(parent) || parent.operatorToken.kind !== ts.SyntaxKind.EqualsToken) return false;
    const { left } = parent;
    const isField = ts.isPropertyAccessExpression(left) && left.name.text === TranslatorPasses.kept;
    return isField && (node === left || node === parent.right);
  }

  static isKeptIn(node: ts.Node, isTranslator: (value: ts.Expression) => boolean): boolean {
    if (ts.isBinaryExpression(node) && TranslatorPasses.#isKept(node.left, node)) return isTranslator(node.right);
    return !!forEachChild(node, (child) => TranslatorPasses.isKeptIn(child, isTranslator));
  }

  static #holderOf(node: ts.Node, parent: ts.Node) {
    const isNamed =
      (ts.isShorthandPropertyAssignment(parent) && parent.name.text === property) ||
      (ts.isPropertyAssignment(parent) &&
        parent.initializer === node &&
        ts.isIdentifier(parent.name) &&
        parent.name.text === property);
    if (!isNamed) return null;
    //? A later spread could put another value under the name; an object holding one is still read by that name.
    return climbCasts(parent.parent as ts.ObjectLiteralExpression);
  }

  #isTakenBy(callee: ts.Node, at: string, translator: ts.Expression): boolean {
    const local = this.#localOf(callee);
    if (local) return this.#placesOf(local).includes(at);
    const to = this.#importedName(callee);
    if (!to) return false;
    this.passed.push({
      line: lineOf(this.#sourceFile, translator),
      text: `${translator.getText(this.#sourceFile)} is handed to ${callee.getText(this.#sourceFile)}`,
      to,
      at,
    });
    return true;
  }

  #localOf(callee: ts.Node): Taker | null {
    if (ts.isIdentifier(callee)) return TranslatorPasses.#functionOf(this.#scope.resolve(callee)?.parent);
    if (!ts.isPropertyAccessExpression(callee)) return null;
    const { expression, name } = callee;
    if (expression.kind === ts.SyntaxKind.ThisKeyword) {
      const owner = ts.findAncestor(callee, ts.isClassLike);
      return owner ? TranslatorPasses.#memberOf(owner, name.text) : null;
    }
    const declared = ts.isIdentifier(expression) ? this.#scope.resolve(expression)?.parent : undefined;
    return declared ? TranslatorPasses.#memberOf(declared, name.text) : null;
  }

  //? The name another file declares it under; none for a package, whose files are not read.
  #importedName(callee: ts.Node): string | null {
    const root = ts.isPropertyAccessExpression(callee) ? callee.expression : callee;
    const imported = ts.isIdentifier(root) ? this.#scope.resolve(root)?.parent : undefined;
    if (!imported) return null;
    const isNamespace = ts.isNamespaceImport(imported);
    if (!isNamespace && !ts.isImportSpecifier(imported)) return null;
    const { moduleSpecifier } = ts.findAncestor(imported, ts.isImportDeclaration) ?? {};
    if (!moduleSpecifier || !ts.isStringLiteral(moduleSpecifier) || !ownModule.test(moduleSpecifier.text)) return null;
    const member = root === callee ? null : (callee as ts.PropertyAccessExpression).name.text;
    if (isNamespace) return member;
    const own = (imported.propertyName ?? imported.name).text;
    return member ? `${own}.${member}` : own;
  }

  static #functionOf(declaration: ts.Node | undefined): Taker | null {
    if (!declaration) return null;
    if (ts.isFunctionDeclaration(declaration)) return declaration.body ? declaration : null;
    if (ts.isClassLike(declaration))
      return declaration.members.find((member) => ts.isConstructorDeclaration(member) && !!member.body) as Taker | null;
    if (!ts.isVariableDeclaration(declaration) || !declaration.initializer) return null;
    return TranslatorPasses.#functionIn(declaration.initializer);
  }

  //? `memo((props) => …)` and `forwardRef(…)` take what the function in them does.
  static #functionIn(expression: ts.Expression): Taker | null {
    const written = inlineFunction(expression);
    if (written) return written;
    const made = uncast(expression);
    if (!ts.isCallExpression(made) || made.arguments.length > 2) return null;
    const wrapper = ts.isPropertyAccessExpression(made.expression)
      ? made.expression.name.text
      : made.expression.getText();
    const [wrapped] = made.arguments;
    return (wrapper === "memo" || wrapper === "forwardRef") && wrapped ? TranslatorPasses.#functionIn(wrapped) : null;
  }

  static #memberOf(declaration: ts.Node, name: string): Taker | null {
    if (ts.isClassLike(declaration)) {
      for (const member of declaration.members) {
        if (!member.name || TranslatorPasses.#nameOf(member.name) !== name) continue;
        if (ts.isMethodDeclaration(member) && member.body) return member;
        if (ts.isPropertyDeclaration(member) && member.initializer)
          return TranslatorPasses.#functionIn(member.initializer);
      }
      return null;
    }
    if (!ts.isVariableDeclaration(declaration) || !declaration.initializer) return null;
    const object = uncast(declaration.initializer);
    if (!ts.isObjectLiteralExpression(object)) return null;
    for (const held of object.properties) {
      if (!held.name || TranslatorPasses.#nameOf(held.name) !== name) continue;
      if (ts.isMethodDeclaration(held)) return held;
      if (ts.isPropertyAssignment(held)) return TranslatorPasses.#functionIn(held.initializer);
    }
    return null;
  }

  static #nameOf(name: ts.PropertyName): string | null {
    return ts.isIdentifier(name) || ts.isPrivateIdentifier(name) || ts.isStringLiteral(name) ? name.text : null;
  }

  #placesOf(taker: Taker): string[] {
    return taker.parameters.flatMap(({ name, dotDotDotToken }, index) => {
      if (dotDotDotToken) return [];
      if (ts.isIdentifier(name)) return this.#isTranslator(name) ? [`${index}`] : [];
      if (!ts.isObjectBindingPattern(name)) return [];
      const taken = name.elements.find((element) => {
        const key = element.propertyName ?? element.name;
        return !element.dotDotDotToken && ts.isIdentifier(key) && key.text === property;
      });
      return taken && ts.isIdentifier(taken.name) && this.#isTranslator(taken.name) ? [`${index}.${property}`] : [];
    });
  }

  //* The functions the file exports, for the files handing them their translator.
  takers(): TranslatorTakers {
    const takers: TranslatorTakers = {};
    const add = (name: string, taker: Taker | null) => {
      if (taker) takers[name] = { at: this.#placesOf(taker) };
    };
    for (const [exported, declaration] of this.#exported()) {
      add(exported, TranslatorPasses.#functionOf(declaration));
      if (ts.isClassLike(declaration))
        for (const { name } of declaration.members) {
          const member = name && TranslatorPasses.#nameOf(name);
          if (member) add(`${exported}.${member}`, TranslatorPasses.#memberOf(declaration, member));
        }
      const value = ts.isVariableDeclaration(declaration) && declaration.initializer;
      const object = value && uncast(value);
      if (!object || !ts.isObjectLiteralExpression(object)) continue;
      for (const held of object.properties) {
        const member = held.name && TranslatorPasses.#nameOf(held.name);
        if (!member) continue;
        const named = ts.isShorthandPropertyAssignment(held)
          ? held.name
          : ts.isPropertyAssignment(held) && ts.isIdentifier(held.initializer)
            ? held.initializer
            : null;
        const same = named && this.#importedName(named);
        if (same) takers[`${exported}.${member}`] = { same };
        else
          add(`${exported}.${member}`, named ? this.#localOf(named) : TranslatorPasses.#memberOf(declaration, member));
      }
    }
    return takers;
  }

  #exported(): Map<string, ts.Node> {
    const exported = new Map<string, ts.Node>();
    const top = new Map<string, ts.Node>();
    for (const statement of this.#sourceFile.statements) {
      if (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) continue;
      const declared = ts.isVariableStatement(statement) ? statement.declarationList.declarations : [statement];
      const isExported =
        ts.canHaveModifiers(statement) &&
        !!getModifiers(statement)?.some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword);
      for (const declaration of declared) {
        const { name } = declaration as ts.NamedDeclaration;
        if (!name || !ts.isIdentifier(name)) continue;
        top.set(name.text, declaration);
        if (isExported) exported.set(name.text, declaration);
      }
    }
    for (const statement of this.#sourceFile.statements) {
      if (!ts.isExportDeclaration(statement) || statement.moduleSpecifier || !statement.exportClause) continue;
      if (!ts.isNamedExports(statement.exportClause)) continue;
      for (const { name, propertyName } of statement.exportClause.elements) {
        const declaration = top.get((propertyName ?? name).text);
        if (declaration) exported.set(name.text, declaration);
      }
    }
    return exported;
  }
}
