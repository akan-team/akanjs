import { forEachChild, ts } from "../util/typescript";
import { WritePath } from "./writePath";

export interface ServiceLoopCall {
  method: string;
  line: number;
  calls: string[];
}

type NamedMethod = ts.MethodDeclaration & { name: ts.Identifier | ts.PrivateIdentifier };

type PerItem = false | "loop" | "callback";

type InProcess = (service: string, method: string) => boolean;

//? A counted loop (`for (;;)`, `while`) retries or pages through a query, so only a loop over items is per item.
export class ServiceLoopCallScanner {
  static readonly #reachingField = /(?:Service|Model)$/;
  static readonly #generatedQuery =
    /^_*(?:get|load|list|find|pick|exists|count|insight|create|update|remove|search)[A-Z]/;
  //? As the framework's types name events; under another name (`retry({ run: … })`) a call may run it at once.
  static readonly #eventName = /^(?:on[A-Z]\w*|updateProgress|uploadSuccess|uploadFail)$/;

  scan(
    sourceFile: ts.SourceFile,
    answersCaller: (method: string) => boolean,
    inProcess: InProcess = () => false,
  ): ServiceLoopCall[] {
    return sourceFile.statements.filter(ts.isClassDeclaration).flatMap((cls) => {
      const methods = ServiceLoopCallScanner.#namedMethodsOf(cls.members);
      const declared = new Set(methods.map((method) => method.name.text));
      const reaching = ServiceLoopCallScanner.#reachingMethodsOf(methods, declared, inProcess);
      const reaches = (call: ts.CallExpression) => ServiceLoopCallScanner.#reaches(call, declared, reaching, inProcess);
      const ownModel = cls.name?.text.replace(/Service$/, "") ?? "";
      return methods.flatMap((method) => {
        if (!answersCaller(method.name.text)) return [];
        const calls: ts.CallExpression[] = [];
        const visit = (node: ts.Node, perItem: PerItem) => {
          if (ServiceLoopCallScanner.#isEventHandler(node)) return;
          if (
            perItem &&
            ts.isCallExpression(node) &&
            reaches(node) &&
            !(perItem === "callback" && ServiceLoopCallScanner.#isBatchedLoad(node, declared, ownModel))
          )
            calls.push(node);
          if (ts.isForOfStatement(node) || ts.isForInStatement(node)) {
            visit(node.expression, perItem);
            visit(node.statement, "loop");
            return;
          }
          forEachChild(node, (child) =>
            visit(child, perItem === "loop" || !WritePath.isPerElementCallback(child) ? perItem : "callback"),
          );
        };
        visit(method, false);
        const first = calls[0];
        if (!first) return [];
        return [
          {
            method: method.name.text,
            line: sourceFile.getLineAndCharacterOfPosition(first.getStart(sourceFile)).line + 1,
            calls: calls.map((call) => call.expression.getText(sourceFile)),
          },
        ];
      });
    });
  }

  //? A sync method reaching no service, model or query reads memory, so calling it per item is no round trip.
  static inProcessMethodsOf(members: readonly ts.ClassElement[]): Set<string> {
    const methods = ServiceLoopCallScanner.#namedMethodsOf(members);
    const declared = new Set(methods.map((method) => method.name.text));
    const reaching = ServiceLoopCallScanner.#reachingMethodsOf(methods, declared, () => false);
    const inProcess = new Set(
      methods
        .filter((method) => !reaching.has(method.name.text) && ServiceLoopCallScanner.#isSync(method))
        .map((method) => method.name.text),
    );
    let shrank = true;
    while (shrank) {
      shrank = false;
      for (const method of methods)
        if (
          inProcess.has(method.name.text) &&
          ServiceLoopCallScanner.#ownCallsOf(method).some((name) => declared.has(name) && !inProcess.has(name))
        ) {
          inProcess.delete(method.name.text);
          shrank = true;
        }
    }
    return inProcess;
  }

  static #namedMethodsOf(members: readonly ts.ClassElement[]) {
    return members.filter(
      (member): member is NamedMethod =>
        ts.isMethodDeclaration(member) &&
        !!member.body &&
        (ts.isIdentifier(member.name) || ts.isPrivateIdentifier(member.name)),
    );
  }

  static #isSync(method: NamedMethod) {
    if (method.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword)) return false;
    let promised = false;
    const visit = (node: ts.Node) => {
      if (ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName) && /^Promise(Like)?$/.test(node.typeName.text))
        promised = true;
      else forEachChild(node, visit);
    };
    if (method.type) visit(method.type);
    return !promised;
  }

  static #ownCallsOf(method: NamedMethod) {
    const names: string[] = [];
    const visit = (node: ts.Node) => {
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.expression.kind === ts.SyntaxKind.ThisKeyword
      )
        names.push(node.expression.name.text);
      forEachChild(node, visit);
    };
    visit(method);
    return names;
  }

  static #reachingMethodsOf(methods: NamedMethod[], declared: Set<string>, inProcess: InProcess) {
    const reaching = new Set<string>();
    let grew = true;
    while (grew) {
      grew = false;
      for (const method of methods) {
        const name = method.name.text;
        if (reaching.has(name)) continue;
        let found = false;
        const visit = (node: ts.Node) => {
          if (found || ServiceLoopCallScanner.#isEventHandler(node)) return;
          if (ts.isCallExpression(node) && ServiceLoopCallScanner.#reaches(node, declared, reaching, inProcess))
            found = true;
          else forEachChild(node, visit);
        };
        visit(method);
        if (found) {
          reaching.add(name);
          grew = true;
        }
      }
    }
    return reaching;
  }

  static #isEventHandler(node: ts.Node) {
    if (!ts.isArrowFunction(node) && !ts.isFunctionExpression(node) && !ts.isMethodDeclaration(node)) return false;
    const member = ts.isMethodDeclaration(node) ? node : node.parent;
    return (
      (ts.isMethodDeclaration(member) || ts.isPropertyAssignment(member)) &&
      ts.isIdentifier(member.name) &&
      ServiceLoopCallScanner.#eventName.test(member.name.text) &&
      ts.isObjectLiteralExpression(member.parent) &&
      ts.isCallExpression(member.parent.parent)
    );
  }

  //? `get<Model>` / `load<Model>` / `load<Model>Many` go through the model's DataLoader, so the calls a per-element
  //? callback issues in one tick are one query; a `for…of` awaiting each item issues them a tick apart, one by one.
  static #isBatchedLoad(call: ts.CallExpression, declared: Set<string>, ownModel: string) {
    const callee = call.expression;
    if (!ts.isPropertyAccessExpression(callee)) return false;
    const model = ServiceLoopCallScanner.#loadedModelOf(callee, declared, ownModel);
    if (!model) return false;
    const className = `${model.charAt(0).toUpperCase()}${model.slice(1)}`;
    return [`get${className}`, `load${className}`, `load${className}Many`].includes(callee.name.text);
  }

  static #loadedModelOf(callee: ts.PropertyAccessExpression, declared: Set<string>, ownModel: string) {
    const owner = callee.expression;
    if (owner.kind === ts.SyntaxKind.ThisKeyword) return declared.has(callee.name.text) ? null : ownModel;
    if (!ts.isPropertyAccessExpression(owner) || owner.expression.kind !== ts.SyntaxKind.ThisKeyword) return null;
    return owner.name.text.match(/^(\w+)Model$/)?.[1] ?? null;
  }

  static #reaches(call: ts.CallExpression, declared: Set<string>, reaching: Set<string>, inProcess: InProcess) {
    const callee = call.expression;
    if (!ts.isPropertyAccessExpression(callee)) return false;
    const owner = callee.expression;
    if (owner.kind === ts.SyntaxKind.ThisKeyword) {
      const name = callee.name.text;
      return declared.has(name) ? reaching.has(name) : ServiceLoopCallScanner.#generatedQuery.test(name);
    }
    if (
      !ts.isPropertyAccessExpression(owner) ||
      owner.expression.kind !== ts.SyntaxKind.ThisKeyword ||
      !ServiceLoopCallScanner.#reachingField.test(owner.name.text)
    )
      return false;
    const field = owner.name.text;
    return !(field.endsWith("Service") && inProcess(field.slice(0, -"Service".length), callee.name.text));
  }
}
