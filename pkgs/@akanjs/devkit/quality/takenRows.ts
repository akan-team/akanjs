import { capitalize, modelNames } from "akanjs/common";
import { forEachChild, ts } from "../util/typescript";
import type { DocumentModel } from "./documentModels";
import { Expressions } from "./expressions";
import { LoadedDocuments, type PropertyCall } from "./loadedDocuments";
import type { CallSite, MethodSite, SavingClasses } from "./savingClasses";

/**
 * Finds the rows a method made its own before it read them: by an update that names the value it replaces, as in
 * `updateOne({ id, status: "queued" }, { status: "running" })`, and goes on only where that changed one.
 */
export class TakenRows {
  readonly #classes: SavingClasses;

  constructor(classes: SavingClasses) {
    this.#classes = classes;
  }

  isTaken({ at, method, call: load }: CallSite, model: string) {
    let isTaken = false;
    const visit = (node: ts.Node) => {
      if (isTaken || (node.pos > load.pos && node.end > load.end)) return;
      if (node.end <= load.pos && LoadedDocuments.isPropertyCall(node))
        isTaken =
          this.#changes(at, node, model) ||
          (this.#takes(at, node, model) && TakenRows.#isAnswered(node, load, method)) ||
          this.#refusesIn(at, node, model);
      forEachChild(node, visit);
    };
    visit(method);
    return isTaken;
  }

  #takes(at: MethodSite["at"], call: PropertyCall, model: string) {
    if (TakenRows.#replaces(call, model)) return true;
    const called = this.#classes.calledBy(at, call);
    return !!called && TakenRows.#updatesIn(called, model).length > 0;
  }

  #refusesIn(at: MethodSite["at"], call: PropertyCall, model: string) {
    const called = this.#classes.calledBy(at, call);
    return (
      !!called &&
      TakenRows.#updatesIn(called, model).some((update) =>
        TakenRows.#asksFor(update, called.method).some(({ thenStatement }) => TakenRows.#ends(thenStatement, true)),
      )
    );
  }

  static #updatesIn({ method }: MethodSite, model: string) {
    const updates: PropertyCall[] = [];
    const visit = (node: ts.Node) => {
      if (LoadedDocuments.isPropertyCall(node) && TakenRows.#replaces(node, model)) updates.push(node);
      forEachChild(node, visit);
    };
    visit(method);
    return updates;
  }

  static #replaces(
    { expression: { expression: receiver, name }, arguments: [filter, update] }: PropertyCall,
    model: string,
  ) {
    if (name.text !== "updateOne" || !ts.isPropertyAccessExpression(receiver)) return false;
    if (receiver.name.text !== capitalize(model) || !filter || !update) return false;
    const written = TakenRows.#propertiesOf(update);
    return [...TakenRows.#propertiesOf(filter)].some(([key, value]) => {
      const next = written.get(key);
      return next !== undefined && next !== value;
    });
  }

  static #propertiesOf(expression: ts.Expression) {
    const node = Expressions.unwrap(expression);
    const values = ts.isArrowFunction(node) && !ts.isBlock(node.body) ? Expressions.unwrap(node.body) : node;
    if (!ts.isObjectLiteralExpression(values)) return new Map<string, string>();
    return new Map(
      values.properties.flatMap((property) =>
        ts.isPropertyAssignment(property) ? [[property.name.getText(), property.initializer.getText()]] : [],
      ),
    );
  }

  /** `change<Model>(id, (job) => job.start())`, where `start` refuses a job that has started, throws for the second. */
  #changes(at: MethodSite["at"], { expression: { name }, arguments: [, change] }: PropertyCall, model: string) {
    if (name.text !== modelNames(model).changeModel || !change || !ts.isArrowFunction(change)) return false;
    const document = this.#classes.models.named(model, at.owner);
    let isStep = false;
    const visit = (node: ts.Node) => {
      if (LoadedDocuments.isPropertyCall(node)) isStep ||= TakenRows.isOwnStep(document, node.expression.name.text);
      forEachChild(node, visit);
    };
    visit(change);
    return isStep;
  }

  static isOwnStep(document: DocumentModel | null, method: string) {
    const { checks, writes } = document?.changesOf(method) ?? { checks: [], writes: new Set<string>() };
    return checks.some(({ field, writtenAfter }) => writes.has(field) && writtenAfter.has(field));
  }

  static #isAnswered(taking: PropertyCall, load: ts.Node, method: ts.Node) {
    return TakenRows.#asksFor(taking, method).some(
      ({ thenStatement, end }) =>
        (end <= load.pos && TakenRows.#ends(thenStatement)) ||
        (thenStatement.pos <= load.pos && load.end <= thenStatement.end),
    );
  }

  static #asksFor(taking: PropertyCall, method: ts.Node) {
    let declared: ts.Node = taking;
    while (declared.parent && !ts.isStatement(declared) && !ts.isVariableDeclaration(declared))
      declared = declared.parent;
    const names = ts.isVariableDeclaration(declared) ? TakenRows.#namesIn(declared.name) : [];
    const asks: ts.IfStatement[] = [];
    const visit = (node: ts.Node) => {
      if (ts.isIfStatement(node) && TakenRows.#mentions(node.expression, taking, names)) asks.push(node);
      forEachChild(node, visit);
    };
    visit(method);
    return asks;
  }

  static #namesIn(name: ts.BindingName): string[] {
    if (ts.isIdentifier(name)) return [name.text];
    return name.elements.flatMap((one) => (ts.isBindingElement(one) ? TakenRows.#namesIn(one.name) : []));
  }

  static #mentions(condition: ts.Expression, taking: ts.Node, names: string[]) {
    let isMentioned = false;
    const visit = (node: ts.Node) => {
      isMentioned ||= node === taking || (ts.isIdentifier(node) && names.includes(node.text));
      forEachChild(node, visit);
    };
    visit(condition);
    return isMentioned;
  }

  static #ends(branch: ts.Statement, isThrown = false) {
    const last = ts.isBlock(branch) ? branch.statements.at(-1) : branch;
    if (!last) return false;
    return ts.isThrowStatement(last) || (!isThrown && (ts.isReturnStatement(last) || ts.isContinueStatement(last)));
  }
}
