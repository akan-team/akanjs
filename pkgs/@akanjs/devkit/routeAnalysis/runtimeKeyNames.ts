import { ts } from "../util/typescript";
import type { RuntimeLexicalScope } from "./runtimeLexicalScope";
import { staticName, uncast } from "./runtimeSyntax";
import { RuntimeTypeNames } from "./runtimeTypeNames";

const maxDepth = 8;

export class RuntimeKeyNames {
  readonly #lexical: RuntimeLexicalScope;
  readonly types: RuntimeTypeNames;

  constructor(lexical: RuntimeLexicalScope) {
    this.#lexical = lexical;
    this.types = new RuntimeTypeNames(lexical);
  }

  //? An assertion to literal names wins over the value under it: the author states the key behaves as that name.
  namesOf(expression: ts.Expression, depth = 0): string[] | null {
    let value = expression;
    while (ts.isParenthesizedExpression(value) || ts.isNonNullExpression(value)) value = value.expression;
    if (ts.isStringLiteralLike(value) || ts.isNumericLiteral(value)) return [value.text];
    if (ts.isAsExpression(value) || ts.isTypeAssertionExpression(value) || ts.isSatisfiesExpression(value))
      return this.types.literalsOf(value.type) ?? this.namesOf(value.expression, depth);
    if (!ts.isIdentifier(value) || depth >= maxDepth) return null;
    const type = this.types.typeOf(value);
    const stated = type && this.types.literalsOf(type);
    if (stated) return stated;
    const initializer = this.constantOf(value);
    return initializer ? this.namesOf(initializer, depth + 1) : this.#listedNamesOf(value);
  }

  ofProperty(name: ts.PropertyName | ts.BindingName): string[] | null {
    if (ts.isComputedPropertyName(name)) return this.namesOf(name.expression);
    const text = staticName(name);
    return text === null ? null : [text];
  }

  constantOf(identifier: ts.Identifier): ts.Expression | null {
    const declaration = this.#lexical.resolve(identifier)?.parent;
    if (!declaration || !ts.isVariableDeclaration(declaration) || !ts.isIdentifier(declaration.name)) return null;
    const list = declaration.parent;
    const constant = ts.isVariableDeclarationList(list) && !!(list.flags & ts.NodeFlags.Const);
    return constant ? (declaration.initializer ?? null) : null;
  }

  //? `for (const key of ["a", "b"] as const)`: each name the loop's own array writes out.
  #listedNamesOf(identifier: ts.Identifier): string[] | null {
    const list = this.#lexical.resolve(identifier)?.parent.parent;
    if (!list || !ts.isVariableDeclarationList(list) || !(list.flags & ts.NodeFlags.Const)) return null;
    if (!ts.isForOfStatement(list.parent) || list.parent.initializer !== list) return null;
    const listed = uncast(list.parent.expression);
    const constant = ts.isIdentifier(listed) ? this.constantOf(listed) : listed;
    const array = constant && uncast(constant);
    if (!array || !ts.isArrayLiteralExpression(array)) return null;
    const names = array.elements.map((element) => (ts.isStringLiteralLike(element) ? element.text : null));
    return names.every((name): name is string => name !== null) ? names : null;
  }
}
