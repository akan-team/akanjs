import { ts } from "../util/typescript";
import type { RuntimeLexicalScope } from "./runtimeLexicalScope";
import { staticName, uncast } from "./runtimeSyntax";

const maxDepth = 8;
const sameKeys = new Set(["Partial", "Required", "Readonly", "NonNullable"]);
const objectTypes = new Set(["Partial", "Required", "Readonly", "Pick", "Omit", "Record"]);

type Members = Map<string, ts.TypeNode | null>;
type LocalType = ts.InterfaceDeclaration | ts.TypeAliasDeclaration | ts.TypeParameterDeclaration;

//* The names a type written in the file states. A type taken from another file states none: it is not read.
export class RuntimeTypeNames {
  readonly #lexical: RuntimeLexicalScope;

  constructor(lexical: RuntimeLexicalScope) {
    this.#lexical = lexical;
  }

  typeOf(identifier: ts.Identifier): ts.TypeNode | null {
    const declared = this.#lexical.resolve(identifier);
    return declared && this.#declaredType(declared.parent, maxDepth);
  }

  //? What an object pattern's rest element holds is an object of its own, whatever was taken apart.
  isRest(identifier: ts.Identifier): boolean {
    const declared = this.#lexical.resolve(identifier)?.parent;
    return (
      !!declared &&
      ts.isBindingElement(declared) &&
      !!declared.dotDotDotToken &&
      ts.isObjectBindingPattern(declared.parent)
    );
  }

  literalsOf(type: ts.TypeNode, depth = maxDepth): string[] | null {
    if (depth === 0) return null;
    if (ts.isParenthesizedTypeNode(type)) return this.literalsOf(type.type, depth - 1);
    if (ts.isLiteralTypeNode(type)) return ts.isStringLiteralLike(type.literal) ? [type.literal.text] : null;
    if (ts.isTypeOperatorNode(type) && type.operator === ts.SyntaxKind.KeyOfKeyword) {
      const members = this.membersOf(type.type, depth - 1);
      return members && [...members.keys()];
    }
    if (ts.isUnionTypeNode(type)) {
      const names = type.types.map((member) => this.literalsOf(member, depth - 1));
      return names.every((member): member is string[] => member !== null) ? [...new Set(names.flat())] : null;
    }
    if (ts.isIndexedAccessTypeNode(type)) return this.#elementsOf(type);
    const local = this.#localOf(type);
    if (!local || ts.isInterfaceDeclaration(local)) return null;
    const target = ts.isTypeAliasDeclaration(local) ? local.type : local.constraint;
    return target ? this.literalsOf(target, depth - 1) : null;
  }

  membersOf(type: ts.TypeNode, depth = maxDepth): Members | null {
    if (depth === 0) return null;
    if (ts.isParenthesizedTypeNode(type)) return this.membersOf(type.type, depth - 1);
    if (ts.isTypeLiteralNode(type)) return RuntimeTypeNames.#written(type.members);
    if (ts.isIntersectionTypeNode(type)) {
      const parts = type.types.map((part) => this.membersOf(part, depth - 1));
      return parts.every((part): part is Members => part !== null) ? new Map(parts.flatMap((part) => [...part])) : null;
    }
    const local = this.#localOf(type);
    if (local) {
      if (ts.isInterfaceDeclaration(local))
        return local.heritageClauses?.length ? null : RuntimeTypeNames.#written(local.members);
      const target = ts.isTypeAliasDeclaration(local) ? local.type : local.constraint;
      return target ? this.membersOf(target, depth - 1) : null;
    }
    return this.#builtMembers(type, depth);
  }

  //* Never a function: a value of such a type handed to a store's `set` is a patch, not an updater reading the state.
  isObject(type: ts.TypeNode, depth = maxDepth): boolean {
    if (depth === 0) return false;
    if (ts.isParenthesizedTypeNode(type)) return this.isObject(type.type, depth - 1);
    if (ts.isUnionTypeNode(type) || ts.isIntersectionTypeNode(type))
      return type.types.every((member) => this.isObject(member, depth - 1));
    if (ts.isTypeLiteralNode(type)) return !type.members.some(RuntimeTypeNames.#isCalled);
    const local = this.#localOf(type);
    if (local) {
      if (ts.isInterfaceDeclaration(local))
        return !local.heritageClauses?.length && !local.members.some(RuntimeTypeNames.#isCalled);
      const target = ts.isTypeAliasDeclaration(local) ? local.type : local.constraint;
      return !!target && this.isObject(target, depth - 1);
    }
    return objectTypes.has(RuntimeTypeNames.#globalName(type) ?? "");
  }

  #declaredType(declaration: ts.Node, depth: number): ts.TypeNode | null {
    if (depth === 0) return null;
    if (ts.isParameter(declaration) || ts.isVariableDeclaration(declaration)) return declaration.type ?? null;
    if (!ts.isBindingElement(declaration) || declaration.dotDotDotToken) return null;
    if (!ts.isObjectBindingPattern(declaration.parent)) return null;
    const owner = this.#declaredType(declaration.parent.parent, depth - 1);
    const name = staticName((declaration.propertyName ?? declaration.name) as ts.PropertyName);
    return (owner && name !== null && this.membersOf(owner)?.get(name)) || null;
  }

  #builtMembers(type: ts.TypeNode, depth: number): Members | null {
    const name = RuntimeTypeNames.#globalName(type);
    if (!name || !ts.isTypeReferenceNode(type)) return null;
    const [first, second] = type.typeArguments ?? [];
    if (!first) return null;
    if (sameKeys.has(name)) return this.membersOf(first, depth - 1);
    const names =
      second && (name === "Record" ? this.literalsOf(first, depth - 1) : this.literalsOf(second, depth - 1));
    if (!names) return null;
    if (name === "Record") return new Map(names.map((key) => [key, second]));
    const members = this.membersOf(first, depth - 1);
    if (name === "Pick") return new Map(names.map((key) => [key, members?.get(key) ?? null]));
    return name === "Omit" && members ? new Map([...members].filter(([key]) => !names.includes(key))) : null;
  }

  //? `(typeof keys)[number]`, where `keys` is a const array of written names.
  #elementsOf(type: ts.IndexedAccessTypeNode): string[] | null {
    let object = type.objectType;
    while (ts.isParenthesizedTypeNode(object)) object = object.type;
    if (type.indexType.kind !== ts.SyntaxKind.NumberKeyword || !ts.isTypeQueryNode(object)) return null;
    if (!ts.isIdentifier(object.exprName)) return null;
    const declaration = this.#lexical.resolve(object.exprName)?.parent;
    if (!declaration || !ts.isVariableDeclaration(declaration) || !declaration.initializer) return null;
    const array = uncast(declaration.initializer);
    if (!ts.isArrayLiteralExpression(array) || !array.elements.every(ts.isStringLiteralLike)) return null;
    return array.elements.map((element) => (element as ts.StringLiteralLike).text);
  }

  #localOf(type: ts.TypeNode): LocalType | null {
    if (!ts.isTypeReferenceNode(type) || !ts.isIdentifier(type.typeName)) return null;
    const name = type.typeName.text;
    for (let node: ts.Node | undefined = type.parent; node; node = node.parent) {
      const parameters = (node as Partial<ts.SignatureDeclaration>).typeParameters;
      const parameter = parameters?.find((declared) => declared.name.text === name);
      if (parameter) return parameter;
      if (!ts.isSourceFile(node) && !ts.isBlock(node) && !ts.isModuleBlock(node)) continue;
      const [declared, ...merged] = (node.statements as readonly ts.Statement[]).filter(
        (statement): statement is ts.InterfaceDeclaration | ts.TypeAliasDeclaration =>
          (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) &&
          statement.name.text === name,
      );
      if (declared) return merged.length || declared.typeParameters ? null : declared;
    }
    return null;
  }

  static #globalName(type: ts.TypeNode): string | null {
    return ts.isTypeReferenceNode(type) && ts.isIdentifier(type.typeName) ? type.typeName.text : null;
  }

  static #isCalled(member: ts.TypeElement) {
    return ts.isCallSignatureDeclaration(member) || ts.isConstructSignatureDeclaration(member);
  }

  static #written(members: readonly ts.TypeElement[]): Members | null {
    const names: Members = new Map();
    for (const member of members) {
      const name = member.name && staticName(member.name as ts.PropertyName);
      if (!name) return null;
      names.set(name, ts.isPropertySignature(member) ? (member.type ?? null) : null);
    }
    return names;
  }
}
