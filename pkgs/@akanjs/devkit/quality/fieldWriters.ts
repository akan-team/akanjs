import { capitalize } from "akanjs/common";
import { forEachChild, ts } from "../util/typescript";
import { DocumentChanges } from "./documentChanges";
import { DocumentModels } from "./documentModels";
import { Expressions } from "./expressions";
import { LoadedDocuments, type PropertyCall } from "./loadedDocuments";
import type { SourceFileInfo } from "./qualityScanner";
import { RefusalTerms } from "./refusalTerms";
import type { SavingClasses } from "./savingClasses";

/** One place that writes a stored field: a step of the document, a `set()`, an update, or the generated `update<Model>`. */
export interface FieldWriter {
  /** `null` where a value the source does not show names the fields. */
  field: string | null;
  /** The texts of literals, `empty` or `filled`, and `null` for one the source does not show. */
  values: (string | null)[];
  file: string;
  method: string | null;
  /** The model it surely writes, where the source says which. */
  model: string | null;
}

interface FileWrites {
  writers: FieldWriter[];
  callers: Map<string, Set<string>>;
}

/** Says who writes the fields of a stored model, and with which values. */
export class FieldWriters {
  static readonly #update = /^(?:update|upsert|pickAndWrite|pickOneAndWrite)/;
  static readonly #facade = /^(?:updateOne|updateMany|updateById|pick|upsert)/;
  readonly #files: SourceFileInfo[];
  readonly #classes: SavingClasses;
  readonly #byModel = new Map<string, SourceFileInfo[]>();
  readonly #byFile = new Map<string, FileWrites>();
  readonly #inputs = new Map<string, Set<string>>();

  constructor(files: SourceFileInfo[], classes: SavingClasses) {
    this.#files = files;
    this.#classes = classes;
  }

  mayWrite(
    model: string,
    owner: string,
    field: string,
    values: string[],
    isLeftOut: (writer: FieldWriter) => boolean = () => false,
  ) {
    if (this.inputOf(model, owner).has(field)) return true;
    return this.#filesOf(model, owner).some(({ file, sourceFile }) => {
      const isOwn = DocumentModels.moduleOf(file)?.name === model;
      return this.#writesOf(file, sourceFile).writers.some(
        (writer) =>
          (writer.model === model || (writer.model === null && (isOwn || writer.field === field))) &&
          (writer.field === field || writer.field === null) &&
          !isLeftOut(writer) &&
          values.some((value) => writer.values.some((written) => FieldWriters.#mayBe(written, value))),
      );
    });
  }

  /** The writers of the field that the source shows to write this model, or that stand in its own module. */
  of(model: string, owner: string, field: string) {
    return this.#filesOf(model, owner).flatMap(({ file, sourceFile }) => {
      const isOwn = DocumentModels.moduleOf(file)?.name === model;
      return this.#writesOf(file, sourceFile).writers.filter(
        (writer) => writer.field === field && (writer.model === model || (isOwn && writer.model === null)),
      );
    });
  }

  /** As `<file>#<method>`. */
  callersOf(model: string, owner: string, method: string) {
    return this.#filesOf(model, owner).flatMap(({ file, sourceFile }) =>
      [...(this.#writesOf(file, sourceFile).callers.get(method) ?? [])].map((caller) => `${file}#${caller}`),
    );
  }

  sourcesOf(model: string, owner: string) {
    return this.#filesOf(model, owner).map(({ content }) => content);
  }

  /** The generated `update<Model>` takes these from a form, empty ones too. */
  inputOf(model: string, owner: string) {
    const key = `${owner}\n${model}`;
    const known = this.#inputs.get(key);
    if (known) return known;
    const input = new Set<string>();
    for (const { file, sourceFile } of this.#files) {
      const module = DocumentModels.moduleOf(file);
      if (module?.role !== "constant" || module.name !== model || !FieldWriters.#isSeenBy(owner, file)) continue;
      const name = `${capitalize(model)}Input`;
      const cls = sourceFile.statements.find((one) => ts.isClassDeclaration(one) && one.name?.text === name);
      if (cls) for (const key of FieldWriters.#fieldsDeclared(cls)) input.add(key);
    }
    this.#inputs.set(key, input);
    return input;
  }

  static #fieldsDeclared(cls: ts.Statement) {
    const fields: string[] = [];
    const visit = (node: ts.Node) => {
      const values = ts.isArrowFunction(node) && !ts.isBlock(node.body) ? Expressions.unwrap(node.body) : null;
      if (values && ts.isObjectLiteralExpression(values))
        fields.push(...values.properties.flatMap(({ name }) => (name ? [name.getText()] : [])));
      else if (!ts.isClassElement(node)) forEachChild(node, visit);
    };
    visit(cls);
    return fields;
  }

  static #isSeenBy(owner: string, file: string) {
    return file.startsWith(`${owner}/`) || file.startsWith("libs/");
  }

  #filesOf(model: string, owner: string) {
    const key = `${owner}\n${model}`;
    const known = this.#byModel.get(key);
    if (known) return known;
    const names = [`${model}Service`, `${model}Model`, `db.${capitalize(model)}`];
    const found = this.#files.filter(({ file, content }) => {
      const module = DocumentModels.moduleOf(file);
      if (!module || module.role === "constant" || !FieldWriters.#isSeenBy(owner, file)) return false;
      return module.name === model || names.some((name) => content.includes(name));
    });
    this.#byModel.set(key, found);
    return found;
  }

  static #mayBe(written: string | null, value: string) {
    if (written === null) return true;
    if (value === Expressions.empty) return Expressions.isEmptyLiteral(written);
    if (value === RefusalTerms.filled) return !Expressions.isEmptyLiteral(written);
    return written === value || (written === RefusalTerms.filled && !Expressions.isEmptyLiteral(value));
  }

  #writesOf(file: string, sourceFile: ts.SourceFile): FileWrites {
    const known = this.#byFile.get(file);
    if (known) return known;
    const found: FileWrites = { writers: [], callers: new Map() };
    this.#byFile.set(file, found);
    const module = DocumentModels.moduleOf(file);
    const documents = this.#classes.at(file)?.documents;
    const isOfDocument = module?.role === "document";
    const visit = (node: ts.Node, method: string | null) => {
      const inner = ts.isClassElement(node) && node.name ? node.name.getText(sourceFile) : method;
      const write = (field: string | null, values: (string | null)[], model: string | null) =>
        found.writers.push({ field, values, file, method: inner, model });
      const modelOf = (holder: ts.Expression) =>
        holder.kind === ts.SyntaxKind.ThisKeyword ? (module?.name ?? null) : (documents?.of(holder)?.model ?? null);
      const writeInto = (target: ts.Expression, values: (string | null)[]) => {
        const place = FieldWriters.#placeOf(target);
        if (!place || (place.holder.kind === ts.SyntaxKind.ThisKeyword && !isOfDocument)) return;
        write(place.field, place.isWhole ? values : [RefusalTerms.filled], modelOf(place.holder));
      };
      if (DocumentChanges.isAssignment(node)) {
        const isGiven = [ts.SyntaxKind.EqualsToken, ts.SyntaxKind.QuestionQuestionEqualsToken].includes(
          node.operatorToken.kind,
        );
        writeInto(node.left, isGiven ? FieldWriters.#valuesOf(node.right) : [null]);
      } else if (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) {
        if (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken)
          writeInto(node.operand, [null]);
      } else if (ts.isDeleteExpression(node)) writeInto(node.expression, [Expressions.empty]);
      else if (ts.isPropertyAssignment(node) && node.name.getText(sourceFile) === "update")
        FieldWriters.#fieldsIn(node.initializer, (field, values) => write(field, values, null));
      else if (LoadedDocuments.isPropertyCall(node)) {
        const { text } = node.expression.name;
        if (inner) found.callers.set(text, (found.callers.get(text) ?? new Set()).add(inner));
        if (DocumentChanges.isInPlace(text)) writeInto(node.expression.expression, [RefusalTerms.filled]);
        const given = FieldWriters.#updateOf(node);
        const model = FieldWriters.#updatedBy(node) ?? modelOf(node.expression.expression);
        if (given) FieldWriters.#fieldsIn(given, (field, values) => write(field, values, model));
      }
      forEachChild(node, (child) => visit(child, inner));
    };
    visit(sourceFile, null);
    return found;
  }

  /** The model of `updateOrder(…)`, or of `this.Order.updateOne(…)`. */
  static #updatedBy({ expression: { expression: receiver, name } }: PropertyCall) {
    const isFacade = FieldWriters.#facade.test(name.text);
    if (isFacade && !ts.isPropertyAccessExpression(receiver)) return null;
    const model = isFacade
      ? /^[A-Z]\w*$/.exec(ts.isPropertyAccessExpression(receiver) ? receiver.name.text : "")?.[0]
      : /^update([A-Z]\w*)$/.exec(name.text)?.[1];
    return model ? `${model.charAt(0).toLowerCase()}${model.slice(1)}` : null;
  }

  static #updateOf({ expression: { expression: receiver, name }, arguments: given }: PropertyCall) {
    //* `map.set(key, value)` and `new cnst.Session().set({ … })` write no stored document.
    if (name.text === "set")
      return given.length === 1 && !ts.isNewExpression(Expressions.unwrap(receiver)) ? (given[0] ?? null) : null;
    if (!FieldWriters.#update.test(name.text)) return null;
    return (name.text.startsWith("upsert") ? given[0] : given[1]) ?? null;
  }

  static #placeOf(target: ts.Expression) {
    const whole = Expressions.unwrap(target);
    let innermost: ts.PropertyAccessExpression | null = null;
    for (let node = whole; ; node = Expressions.unwrap(node.expression)) {
      if (ts.isPropertyAccessExpression(node)) innermost = node;
      else if (!ts.isElementAccessExpression(node)) break;
    }
    if (!innermost) return null;
    return {
      field: innermost.name.text,
      holder: Expressions.unwrap(innermost.expression),
      isWhole: innermost === whole,
    };
  }

  static #fieldsIn(given: ts.Expression, write: (field: string | null, values: (string | null)[]) => void) {
    const node = Expressions.unwrap(given);
    if (ts.isArrowFunction(node) && !ts.isBlock(node.body)) FieldWriters.#fieldsIn(node.body, write);
    else if (ts.isConditionalExpression(node)) {
      FieldWriters.#fieldsIn(node.whenTrue, write);
      FieldWriters.#fieldsIn(node.whenFalse, write);
    } else if (ts.isObjectLiteralExpression(node))
      for (const property of node.properties) {
        const field = property.name && !ts.isComputedPropertyName(property.name) ? property.name.getText() : null;
        const value = ts.isPropertyAssignment(property)
          ? property.initializer
          : ts.isShorthandPropertyAssignment(property)
            ? property.name
            : null;
        if (ts.isSpreadAssignment(property)) FieldWriters.#fieldsIn(property.expression, write);
        else write(field?.replace(/^["']|["']$/g, "") ?? null, value ? FieldWriters.#valuesOf(value) : [null]);
      }
    else FieldWriters.#fieldsTyped(node, write);
  }

  static #fieldsTyped(node: ts.Expression, write: (field: string | null, values: (string | null)[]) => void) {
    const type = ts.isIdentifier(node) ? FieldWriters.#typeOf(node) : null;
    if (!type || !ts.isTypeLiteralNode(type)) {
      write(null, [null]);
      return;
    }
    for (const member of type.members)
      if (ts.isPropertySignature(member))
        write(member.name.getText(), [FieldWriters.#isThere(member) ? RefusalTerms.filled : null]);
  }

  static #valuesOf(expression: ts.Expression): (string | null)[] {
    const literal = Expressions.literalOf(expression);
    if (literal !== null) return [literal];
    const node = Expressions.unwrap(expression);
    if (ts.isConditionalExpression(node))
      return [...FieldWriters.#valuesOf(node.whenTrue), ...FieldWriters.#valuesOf(node.whenFalse)];
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) {
      const values = FieldWriters.#valuesOf(node.right);
      return values.some((value) => value === null || Expressions.isEmptyLiteral(value))
        ? [null]
        : [RefusalTerms.filled];
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      if (node.expression.text === "unset") return [Expressions.empty];
      if (node.expression.text === "dayjs") return [RefusalTerms.filled];
    }
    if (ts.isIdentifier(node)) return FieldWriters.#valuesNamed(node);
    const isThere =
      Expressions.isTimeNow(node) ||
      ts.isNewExpression(node) ||
      ts.isObjectLiteralExpression(node) ||
      ts.isArrayLiteralExpression(node) ||
      (ts.isPropertyAccessExpression(node) && node.name.text === "id") ||
      (ts.isTemplateExpression(node) && !!node.head.text);
    return [isThere ? RefusalTerms.filled : null];
  }

  static #valuesNamed(name: ts.Identifier) {
    const declared = FieldWriters.#declarationOf(name);
    if (declared && ts.isVariableDeclaration(declared))
      return declared.initializer ? FieldWriters.#valuesOf(declared.initializer) : [null];
    return [declared && FieldWriters.#isThere(declared) ? RefusalTerms.filled : null];
  }

  //? An optional field is cleared with `undefined`, so a value typed without it is taken for one that is there.
  static #isThere({ type, questionToken }: ts.ParameterDeclaration | ts.PropertySignature) {
    if (!type || questionToken) return false;
    if (type.kind === ts.SyntaxKind.StringKeyword || ts.isArrayTypeNode(type) || ts.isTypeLiteralNode(type))
      return true;
    if (ts.isIndexedAccessTypeNode(type)) return true;
    return ts.isTypeReferenceNode(type) && !type.typeArguments?.length;
  }

  static #typeOf(name: ts.Identifier) {
    const declared = FieldWriters.#declarationOf(name);
    return declared && !ts.isVariableDeclaration(declared) ? (declared.type ?? null) : null;
  }

  static #declarationOf(
    name: ts.Identifier,
  ): ts.ParameterDeclaration | ts.VariableDeclaration | ts.PropertySignature | null {
    for (let node: ts.Node = name; node.parent; node = node.parent) {
      if (ts.isBlock(node))
        for (const statement of node.statements) {
          if (!ts.isVariableStatement(statement)) continue;
          const { declarations, flags } = statement.declarationList;
          const declared = declarations.find((one) => ts.isIdentifier(one.name) && one.name.text === name.text);
          if (declared) return flags & ts.NodeFlags.Const ? declared : null;
        }
      if (!ts.isFunctionLike(node)) continue;
      for (const parameter of node.parameters) {
        if (ts.isIdentifier(parameter.name)) {
          if (parameter.name.text === name.text) return parameter as ts.ParameterDeclaration;
        } else if (parameter.name.elements.some((one) => ts.isBindingElement(one) && one.name.getText() === name.text))
          return FieldWriters.#keyOf(parameter as ts.ParameterDeclaration, name.text);
      }
    }
    return null;
  }

  static #keyOf({ type }: ts.ParameterDeclaration, key: string) {
    if (!type || !ts.isTypeLiteralNode(type)) return null;
    return (
      type.members.find(
        (one): one is ts.PropertySignature => ts.isPropertySignature(one) && one.name.getText() === key,
      ) ?? null
    );
  }
}
