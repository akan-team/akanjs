import { ts } from "../util/typescript";
import type { RuntimeLexicalScope } from "./runtimeLexicalScope";
import { uncast } from "./runtimeSyntax";

//? The keys a constant class's static holds, or for `member()` those a static method can return.
export type DictionaryStaticKeys = (className: string, member: string) => readonly string[] | null;

const className = /^[A-Z][A-Za-z0-9]*$/;
const constantModule = /\.constant(?:\.ts)?$/;
const constantsName = "cnst";

//* The written keys of a constant class's static, which the build reads for the file naming it.
export class DictionaryConstantKeys {
  readonly #scope: RuntimeLexicalScope;
  readonly #staticKeys: DictionaryStaticKeys | undefined;

  constructor(scope: RuntimeLexicalScope, staticKeys: DictionaryStaticKeys | undefined) {
    this.#scope = scope;
    this.#staticKeys = staticKeys;
  }

  ofTable(node: ts.PropertyAccessExpression | ts.ElementAccessExpression): readonly string[] | null {
    if (!ts.isPropertyAccessExpression(node) || !ts.isIdentifier(node.name)) return null;
    return this.#keysOf(node, node.name.text);
  }

  ofCall(call: ts.CallExpression): readonly string[] | null {
    const callee = uncast(call.expression);
    if (!ts.isPropertyAccessExpression(callee) || !ts.isIdentifier(callee.name)) return null;
    return this.#keysOf(callee, `${callee.name.text}()`);
  }

  #keysOf(node: ts.PropertyAccessExpression, member: string): readonly string[] | null {
    const owner = this.#staticKeys ? this.#constantClass(uncast(node.expression)) : null;
    return owner ? (this.#staticKeys?.(owner, member) ?? null) : null;
  }

  //? `cnst.Memo`, `cnst.shared.Memo` through a lib's constants, or `Memo` imported from a constant file.
  #constantClass(node: ts.Expression): string | null {
    if (ts.isIdentifier(node)) {
      const imported = this.#scope.resolve(node)?.parent;
      if (!imported || !ts.isImportSpecifier(imported)) return null;
      const from = imported.parent.parent.parent.moduleSpecifier;
      const constant = ts.isStringLiteral(from) && constantModule.test(from.text);
      return constant ? (imported.propertyName ?? imported.name).text : null;
    }
    if (!ts.isPropertyAccessExpression(node) || !className.test(node.name.text)) return null;
    let root = uncast(node.expression);
    while (ts.isPropertyAccessExpression(root) && !className.test(root.name.text)) root = uncast(root.expression);
    const imported = ts.isIdentifier(root) ? this.#scope.resolve(root)?.parent : undefined;
    if (!imported) return null;
    const source = ts.isNamespaceImport(imported)
      ? imported.name
      : ts.isImportSpecifier(imported)
        ? (imported.propertyName ?? imported.name)
        : null;
    return source?.text === constantsName ? node.name.text : null;
  }
}
