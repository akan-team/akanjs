import { capitalize, modelNames } from "akanjs/common";
import { queryNames } from "akanjs/common/akanNames.ts";
import { ts } from "../util/typescript";
import { DocumentChanges } from "./documentChanges";
import type { DocumentModels } from "./documentModels";
import { WritePath } from "./writePath";

/** A stored document, or a list of them, by the one call that read it. */
export interface LoadedDocument {
  model: string;
  load: ts.CallExpression;
  isList: boolean;
}

export type PropertyCall = ts.CallExpression & { expression: ts.PropertyAccessExpression };

/** Which expressions of one service or model class are a document a generated read answered. */
export class LoadedDocuments {
  static readonly #stored = new Set(["findById", "pickById", "findOne", "pickOne"]);
  static readonly #ofList = new Set(["filter", "slice", "toSorted", "toReversed"]);
  static readonly #oneOf = new Set(["find", "findLast", "at"]);
  static readonly #settles = new Set(["then", "catch", "finally"]);
  readonly #models: DocumentModels;
  readonly #owner: string;
  readonly #ownModel: string | null;
  readonly #declared: ReadonlySet<string>;
  readonly #found = new Map<ts.Node, LoadedDocument | null>();

  constructor(models: DocumentModels, owner: string, ownModel: string | null, cls: ts.ClassDeclaration) {
    this.#models = models;
    this.#owner = owner;
    this.#ownModel = ownModel;
    this.#declared = new Set(cls.members.flatMap(({ name }) => (name && ts.isIdentifier(name) ? [name.text] : [])));
  }

  static isPropertyCall(node: ts.Node): node is PropertyCall {
    return ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression);
  }

  modelOf({ model }: LoadedDocument) {
    return this.#models.named(model, this.#owner);
  }

  of(expression: ts.Expression): LoadedDocument | null {
    const node = DocumentChanges.unwrap(expression);
    const known = this.#found.get(node);
    if (known !== undefined) return known;
    this.#found.set(node, null);
    const found = this.#trace(node);
    this.#found.set(node, found);
    return found;
  }

  #trace(node: ts.Expression): LoadedDocument | null {
    if (ts.isIdentifier(node)) return this.#named(node);
    if (ts.isElementAccessExpression(node)) return LoadedDocuments.#one(this.of(node.expression));
    if (ts.isConditionalExpression(node)) {
      const [one, other] = [this.of(node.whenTrue), this.of(node.whenFalse)];
      return one && one.load === other?.load ? one : null;
    }
    if (ts.isBinaryExpression(node)) {
      const { kind } = node.operatorToken;
      const isElse = kind === ts.SyntaxKind.QuestionQuestionToken || kind === ts.SyntaxKind.BarBarToken;
      return isElse ? this.of(node.left) : null;
    }
    if (!LoadedDocuments.isPropertyCall(node)) return null;
    const read = this.#readBy(node);
    if (read) return read;
    const { expression: receiver, name } = node.expression;
    const inner = this.of(receiver);
    if (!inner) return null;
    if (inner.isList)
      return LoadedDocuments.#ofList.has(name.text)
        ? inner
        : LoadedDocuments.#oneOf.has(name.text)
          ? LoadedDocuments.#one(inner)
          : null;
    return this.modelOf(inner)?.isChained(name.text) ? inner : null;
  }

  static #one(list: LoadedDocument | null) {
    return list?.isList ? { ...list, isList: false } : null;
  }

  #readBy(call: PropertyCall): LoadedDocument | null {
    const { expression: receiver, name } = call.expression;
    const model = this.#modelBehind(receiver, name.text);
    const document = model ? this.#models.named(model, this.#owner) : null;
    if (!model || !document) return null;
    const names = modelNames(model);
    if (ts.isPropertyAccessExpression(receiver) && receiver.name.text === capitalize(model)) {
      if (name.text === "find") return { model, load: call, isList: true };
      return LoadedDocuments.#stored.has(name.text) ? { model, load: call, isList: false } : null;
    }
    if (name.text === names.getModel || name.text === names.loadModel) return { model, load: call, isList: false };
    if (name.text === names.loadModelMany) return { model, load: call, isList: true };
    for (const key of document.filterKeys) {
      const { find, pick, list } = queryNames(key);
      if (name.text === find || name.text === pick) return { model, load: call, isList: false };
      if (name.text === list) return { model, load: call, isList: true };
    }
    return null;
  }

  //* A method the class writes itself may read under a lock, so its answer is not taken for a plain read.
  #modelBehind(receiver: ts.Expression, method: string) {
    if (receiver.kind === ts.SyntaxKind.ThisKeyword) return this.#declared.has(method) ? null : this.#ownModel;
    if (!ts.isPropertyAccessExpression(receiver) || receiver.expression.kind !== ts.SyntaxKind.ThisKeyword) return null;
    const field = receiver.name.text;
    if (this.#ownModel && field === capitalize(this.#ownModel)) return this.#ownModel;
    return /^(\w+?)(?:Model|Service)$/.exec(field)?.[1] ?? null;
  }

  #named(name: ts.Identifier): LoadedDocument | null {
    for (let node: ts.Node = name; node.parent; node = node.parent) {
      const { parent } = node;
      if (ts.isMethodDeclaration(parent) || ts.isClassLike(parent)) return null;
      if (ts.isArrowFunction(parent) || ts.isFunctionExpression(parent)) {
        const index = parent.parameters.findIndex((parameter) => LoadedDocuments.#declares(parameter.name, name.text));
        if (index >= 0) return index === 0 ? this.#given(parent) : null;
      }
      if (ts.isForOfStatement(parent) && ts.isVariableDeclarationList(parent.initializer)) {
        const [declared] = parent.initializer.declarations;
        if (declared && LoadedDocuments.#declares(declared.name, name.text))
          return ts.isIdentifier(declared.name) ? LoadedDocuments.#one(this.of(parent.expression)) : null;
      }
      if (!ts.isBlock(parent) && !ts.isCaseClause(parent)) continue;
      for (const statement of parent.statements) {
        if (!ts.isVariableStatement(statement)) continue;
        const { declarations, flags } = statement.declarationList;
        const declared = declarations.find((one) => LoadedDocuments.#declares(one.name, name.text));
        if (declared) return flags & ts.NodeFlags.Const ? this.#declaredAs(declared, name.text) : null;
      }
    }
    return null;
  }

  static #declares(binding: ts.BindingName, name: string): boolean {
    if (ts.isIdentifier(binding)) return binding.text === name;
    return binding.elements.some((one) => ts.isBindingElement(one) && LoadedDocuments.#declares(one.name, name));
  }

  #given(callback: ts.ArrowFunction | ts.FunctionExpression) {
    const { parent } = callback;
    const isEach = WritePath.isPerElementCallback(callback) && LoadedDocuments.isPropertyCall(parent);
    return isEach ? LoadedDocuments.#one(this.of(parent.expression.expression)) : null;
  }

  #declaredAs({ name, initializer }: ts.VariableDeclaration, text: string) {
    if (!initializer || ts.isObjectBindingPattern(name)) return null;
    if (ts.isIdentifier(name)) return this.of(initializer);
    const index = name.elements.findIndex(
      (one) => ts.isBindingElement(one) && LoadedDocuments.#declares(one.name, text),
    );
    const value = DocumentChanges.unwrap(initializer);
    const [given] =
      LoadedDocuments.isPropertyCall(value) && value.expression.name.text === "all" ? value.arguments : [];
    const list = given ?? value;
    if (!ts.isArrayLiteralExpression(list)) return LoadedDocuments.#one(this.of(value));
    const element = list.elements[index];
    return element ? this.of(element) : null;
  }

  /** The functions between a node and its method that something else runs: a lock, a transaction or a queue may hold them. */
  static holdersOf(start: ts.Node, method: ts.Node) {
    const holders: (ts.ArrowFunction | ts.FunctionExpression)[] = [];
    for (let node = start; node !== method && node.parent; node = node.parent) {
      if (!(ts.isArrowFunction(node) || ts.isFunctionExpression(node)) || node.parent === method) continue;
      if (!LoadedDocuments.#runsPlainly(node)) holders.push(node);
    }
    return holders;
  }

  static #runsPlainly(callback: ts.ArrowFunction | ts.FunctionExpression) {
    if (WritePath.isPerElementCallback(callback)) return true;
    let node: ts.Node = callback;
    while (ts.isParenthesizedExpression(node.parent)) node = node.parent;
    const call = node.parent;
    if (!ts.isCallExpression(call)) return false;
    return (
      call.expression === node ||
      (LoadedDocuments.isPropertyCall(call) && LoadedDocuments.#settles.has(call.expression.name.text))
    );
  }
}
