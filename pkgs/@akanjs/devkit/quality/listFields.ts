import { capitalize } from "akanjs/common";
import { ts } from "../util/typescript";
import { expressionName, firstObjectReturnedByArrow, heritageCall, propertyName } from "../workflow/sourceAst";
import { DocumentModels } from "./documentModels";
import type { SourceFileInfo } from "./qualityScanner";

interface DeclaredField {
  isList: boolean;
  /** The name of its type, by which a value object is found. */
  type: string | null;
}

interface FieldClass {
  owner: string;
  module: string;
  isScalar: boolean;
  fields: Map<string, DeclaredField>;
}

/** Which fields hold a list, by the constant files of an app or a lib and the libs below it. */
export class ListFields {
  readonly #classes = new Map<string, FieldClass[]>();

  constructor(files: SourceFileInfo[]) {
    for (const { file, sourceFile } of files) {
      const at = DocumentModels.moduleOf(file);
      if (at?.role !== "constant") continue;
      for (const statement of sourceFile.statements) {
        const fields = ts.isClassDeclaration(statement) ? ListFields.#fieldsOf(statement) : null;
        if (!fields || !ts.isClassDeclaration(statement) || !statement.name) continue;
        const known = this.#classes.get(statement.name.text) ?? [];
        const one = { owner: at.owner, module: at.name, isScalar: at.kind === "scalar", fields };
        this.#classes.set(statement.name.text, [...known, one]);
      }
    }
  }

  /** `path` as a filter spells it, with dots down to a list inside an object. */
  isList(model: string, owner: string, path: string): boolean {
    const [name = "", ...rest] = path.split(".");
    const own = [`${capitalize(model)}Input`, `${capitalize(model)}Object`].flatMap((cls) =>
      this.#seenBy(owner, cls).filter(({ module }) => module === model),
    );
    return this.#holdsList(own, owner, name, rest);
  }

  #holdsList(classes: FieldClass[], owner: string, name: string, rest: string[]): boolean {
    const field = classes.flatMap(({ fields }) => fields.get(name) ?? []).at(0);
    const [next, ...further] = rest;
    if (!field || next === undefined) return !!field?.isList;
    if (field.isList || !field.type) return false;
    const inside = this.#seenBy(owner, field.type).filter(({ isScalar }) => isScalar);
    return this.#holdsList(inside, owner, next, further);
  }

  /** An app's own class comes before the one of a lib that it extends. */
  #seenBy(owner: string, name: string) {
    const named = this.#classes.get(name) ?? [];
    return [
      ...named.filter((one) => one.owner === owner),
      ...named.filter((one) => one.owner !== owner && one.owner.startsWith("libs/")),
    ];
  }

  static #fieldsOf(cls: ts.ClassDeclaration): FieldClass["fields"] | null {
    const call = heritageCall(cls);
    if (!call) return null;
    return new Map(
      call.arguments.flatMap((given) =>
        (firstObjectReturnedByArrow(given)?.properties ?? []).flatMap((property) => {
          const name = propertyName(property);
          const field = ts.isPropertyAssignment(property) ? ListFields.#fieldOf(property.initializer) : null;
          return name && field ? [[name, field] as const] : [];
        }),
      ),
    );
  }

  static #fieldOf(declared: ts.Expression): DeclaredField | null {
    if (ts.isAsExpression(declared)) return ListFields.#fieldOf(declared.expression);
    if (!ts.isCallExpression(declared)) return null;
    const { expression } = declared;
    //? A modifier chained onto the builder's call, as in `field([String]).optional()`, is not the builder.
    if (ts.isPropertyAccessExpression(expression) && ts.isCallExpression(expression.expression))
      return ListFields.#fieldOf(expression.expression);
    const [type] = declared.arguments;
    if (!type) return null;
    return ts.isArrayLiteralExpression(type)
      ? { isList: true, type: null }
      : { isList: false, type: expressionName(type) };
  }
}
