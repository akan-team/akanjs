import { ts } from "../util/typescript";

export interface DictionaryKeyTypeReader {
  isTable: (expression: ts.Expression, depth: number, names: boolean) => boolean;
  /** A type letting in every key that starts so: `memo.`, `memo.error.`. */
  addHead: (head: string) => void;
}

const groupHead = /^[A-Za-z_$][\w$]*\./;
const maxDepth = 24;

//* Whether a type written in the file lets in only dictionary keys whose module it names, or errors of any module.
export class DictionaryKeyTypes {
  static readonly groupHead = groupHead;
  readonly #sourceFile: ts.SourceFile;
  readonly #reader: DictionaryKeyTypeReader;

  constructor(sourceFile: ts.SourceFile, reader: DictionaryKeyTypeReader) {
    this.#sourceFile = sourceFile;
    this.#reader = reader;
  }

  follows(type: ts.TypeNode, depth: number, asTable: boolean): boolean {
    if (depth > maxDepth) return false;
    const next = (inner: ts.TypeNode) => this.follows(inner, depth + 1, asTable);
    if (ts.isParenthesizedTypeNode(type)) return next(type.type);
    if (ts.isUnionTypeNode(type)) return type.types.every(next);
    if (ts.isLiteralTypeNode(type)) return true;
    if (type.kind === ts.SyntaxKind.UndefinedKeyword || type.kind === ts.SyntaxKind.NullKeyword) return true;
    if (ts.isTemplateLiteralTypeNode(type)) return this.#isKeyTemplate(type);
    if (ts.isArrayTypeNode(type)) return asTable && next(type.elementType);
    if (ts.isTypeOperatorNode(type) && type.operator === ts.SyntaxKind.ReadonlyKeyword) return next(type.type);
    if (ts.isTypeOperatorNode(type) && type.operator === ts.SyntaxKind.KeyOfKeyword)
      return ts.isTypeQueryNode(type.type) && this.#queryIsTable(type.type, depth, true);
    if (ts.isIndexedAccessTypeNode(type)) {
      let object = type.objectType;
      while (ts.isParenthesizedTypeNode(object)) object = object.type;
      return ts.isTypeQueryNode(object) && this.#queryIsTable(object, depth, false);
    }
    if (!ts.isTypeReferenceNode(type) || !ts.isIdentifier(type.typeName)) return false;
    const declared = this.#declarationOf(type.typeName.text);
    return !!declared && ts.isTypeAliasDeclaration(declared) && next(declared.type);
  }

  memberOf(type: ts.TypeNode, name: string, depth: number): ts.TypeNode | null {
    if (depth > maxDepth) return null;
    if (ts.isTypeLiteralNode(type)) return this.#memberIn(type.members, name);
    if (ts.isIntersectionTypeNode(type)) {
      for (const part of type.types) {
        const found = this.memberOf(part, name, depth + 1);
        if (found) return found;
      }
      return null;
    }
    if (!ts.isTypeReferenceNode(type) || !ts.isIdentifier(type.typeName)) return null;
    const declared = this.#declarationOf(type.typeName.text);
    if (declared && ts.isTypeAliasDeclaration(declared)) return this.memberOf(declared.type, name, depth + 1);
    return declared ? this.#memberIn((declared as ts.InterfaceDeclaration).members, name) : null;
  }

  #memberIn(members: ts.NodeArray<ts.TypeElement>, name: string): ts.TypeNode | null {
    for (const member of members)
      if (ts.isPropertySignature(member) && member.name.getText(this.#sourceFile) === name) return member.type ?? null;
    return null;
  }

  //? `${string}.error.${string}` is an error of any module: the page's own are loaded, another's once it is shown.
  #isKeyTemplate(type: ts.TemplateLiteralTypeNode): boolean {
    const { text: head } = type.head;
    if (groupHead.test(head)) {
      this.#reader.addHead(head);
      return true;
    }
    return !head && (type.templateSpans[0]?.literal.text.startsWith(".error.") ?? false);
  }

  #queryIsTable(query: ts.TypeQueryNode, depth: number, names: boolean): boolean {
    const name = query.exprName;
    return ts.isIdentifier(name) && this.#reader.isTable(name, depth + 1, names);
  }

  #declarationOf(name: string): ts.TypeAliasDeclaration | ts.InterfaceDeclaration | undefined {
    return this.#sourceFile.statements.find(
      (statement): statement is ts.TypeAliasDeclaration | ts.InterfaceDeclaration =>
        (ts.isTypeAliasDeclaration(statement) || ts.isInterfaceDeclaration(statement)) && statement.name.text === name,
    );
  }
}
