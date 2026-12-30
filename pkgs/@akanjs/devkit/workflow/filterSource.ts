import { statementsIn } from "../util/moduleRecord";
import { ts } from "../util/typescript";
import { ensureBaseTypeImport } from "./fieldType";
import {
  factoryArrowOf,
  findClassDeclaration,
  firstHeritageCall,
  firstObjectReturnedByArrow,
  propertyName,
  sourceFileFor,
} from "./sourceAst";
import { ensureNamedImport, ensureNamespaceImport } from "./sourceImports";

interface FilterArg {
  name: string;
  type: string;
  typeRef: string;
  optional: boolean;
}

export interface SliceOverFilter {
  args: { name: string; link: string; passed: string }[];
  withImports: (signalContent: string) => string;
}

export class FilterSource {
  /** How a slice calls the query of the same key that the document's filter declares; null where it declares none. */
  static sliceOver(documentContent: string, filterClassName: string, key: string): SliceOverFilter | null {
    const source = sourceFileFor("document.ts", documentContent);
    const args = FilterSource.#argsOf(source, filterClassName, key);
    if (!args) return null;
    return {
      args: args.map(({ name, type, optional }) => {
        const isList = type.startsWith("[");
        return {
          name,
          link: `.${optional || isList ? "search" : "param"}(${JSON.stringify(name)}, ${type})`,
          passed: isList && !optional ? `${name} ?? []` : name,
        };
      }),
      withImports: (content) =>
        args.reduce((next, { typeRef }) => FilterSource.#withImportOf(next, source, typeRef), content),
    };
  }

  static #argsOf(source: ts.SourceFile, filterClassName: string, key: string): FilterArg[] | null {
    const node = findClassDeclaration(source, filterClassName);
    const call = node ? firstHeritageCall(node) : null;
    const arrow = call ? factoryArrowOf(call) : null;
    const declared = arrow ? firstObjectReturnedByArrow(arrow) : null;
    const queries = declared?.properties.find((property) => propertyName(property) === "query");
    const query =
      queries && ts.isPropertyAssignment(queries) && ts.isObjectLiteralExpression(queries.initializer)
        ? queries.initializer.properties.find((property) => propertyName(property) === key)
        : undefined;
    if (!query || !ts.isPropertyAssignment(query)) return key === "any" ? [] : null;
    const args: FilterArg[] = [];
    let link: ts.Expression = query.initializer;
    while (ts.isCallExpression(link) && ts.isPropertyAccessExpression(link.expression)) {
      const method = link.expression.name.text;
      const [name, type] = link.arguments;
      if ((method === "arg" || method === "opt") && name && type && ts.isStringLiteralLike(name)) {
        const text = type.getText(source);
        const typeRef = /[A-Za-z_$][\w$]*/.exec(text)?.[0] ?? "";
        args.unshift({ name: name.text, type: text, typeRef, optional: method === "opt" });
      }
      link = link.expression.expression;
    }
    return args;
  }

  static #withImportOf(content: string, document: ts.SourceFile, typeRef: string) {
    for (const { kind, isType, specifier, namespace, names } of statementsIn(document)) {
      if (kind !== "import" || isType || specifier === "akanjs/base") continue;
      if (namespace === typeRef) return ensureNamespaceImport(content, specifier, typeRef);
      if (names?.some(({ local, isType: isTypeName }) => local === typeRef && !isTypeName))
        return ensureNamedImport(content, specifier, typeRef);
    }
    return ensureBaseTypeImport(content, typeRef);
  }
}
