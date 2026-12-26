import { capitalize } from "akanjs/common";
import { modulePathOf, moduleRoleFileOf } from "akanjs/common/moduleConvention.ts";
import { forEachChild, ts } from "../util/typescript";
import { DocumentChanges, type FieldChanges, type GivenField, type ValuePath } from "./documentChanges";
import type { SourceFileInfo } from "./qualityScanner";
import { getLine } from "./sourceDeclarations";

export interface DocumentMethod extends FieldChanges {
  file: string;
  line: number;
  lastLine: number;
  /** What it answers: `this`, or the method of the document whose answer it passes on. */
  answers: string | null;
  isAsync: boolean;
  /** The fields that surely have a new value after it, and the methods it surely ran. */
  replaced: Set<string>;
}

interface CheckedField {
  field: string;
  equals: ValuePath | null;
  /** The fields written after the check. */
  writtenAfter: ReadonlySet<string>;
  /** Checked by a method that the code calls, not by itself. */
  isCalled: boolean;
}

/** What a piece of code does together with the methods of the document it calls. */
export interface WholeChanges {
  checks: CheckedField[];
  writes: Set<string>;
  remakes: Set<string>;
  given: GivenField[];
}

interface ModelClass {
  model: string;
  owner: string;
  methods: Map<string, DocumentMethod>;
  filterKeys: string[];
  extendsLibs: boolean;
}

/** One stored model as its document files write it, a library's class and the app's that extends it together. */
export class DocumentModel {
  readonly #classes: ModelClass[];
  readonly #changes = new Map<string, WholeChanges>();

  constructor(classes: ModelClass[]) {
    this.#classes = classes;
  }

  get filterKeys() {
    return this.#classes.flatMap(({ filterKeys }) => filterKeys);
  }

  /** The fields one of its methods writes, so a value read before may be gone by now. */
  get writtenFields() {
    return new Set(this.#classes.flatMap(({ methods }) => [...methods.values()].flatMap(({ writes }) => [...writes])));
  }

  method(name: string) {
    return this.#classes.flatMap(({ methods }) => methods.get(name) ?? []).at(0) ?? null;
  }

  /** Whether the method answers the document, so that a call can follow on it. */
  isChained(name: string, seen = new Set<string>()): boolean {
    if (name === "set" || name === "save") return true;
    const answers = seen.has(name) ? null : this.method(name)?.answers;
    return answers === "this" || (!!answers && this.isChained(answers, seen.add(name)));
  }

  changesOf(name: string, callers: readonly string[] = []): WholeChanges {
    const known = this.#changes.get(name);
    if (known) return known;
    const method = this.method(name);
    const changes = method
      ? this.wholeOf(method, [...callers, name])
      : { checks: [], writes: new Set<string>(), remakes: new Set<string>(), given: [] };
    if (!callers.length) this.#changes.set(name, changes);
    return changes;
  }

  wholeOf({ checks, writes, remakes, given, calls }: FieldChanges, callers: readonly string[] = []): WholeChanges {
    const whole: WholeChanges = {
      checks: checks.flatMap(({ name, after, before, equals }) => {
        const [replaced, writtenAfter] = [this.#fieldsBy("replaced", after), this.#fieldsBy("writes", before)];
        return [...this.#fieldsBy("reads", [name])]
          .filter((field) => !replaced.has(field))
          .map((field) => ({ field, equals: field === name ? equals : null, writtenAfter, isCalled: false }));
      }),
      writes: new Set(writes),
      remakes: new Set(remakes.flatMap(({ name, after }) => (this.#fieldsBy("replaced", after).has(name) ? [] : name))),
      given: [...given],
    };
    for (const { name, after, before, valueOf } of calls) {
      if (callers.includes(name) || !this.method(name)) continue;
      const inner = this.changesOf(name, callers);
      const [replaced, later] = [this.#fieldsBy("replaced", after), this.#fieldsBy("writes", before)];
      for (const { field, equals, writtenAfter } of inner.checks)
        if (!replaced.has(field))
          whole.checks.push({
            field,
            equals: equals && valueOf(equals),
            writtenAfter: new Set([...writtenAfter, ...later]),
            isCalled: true,
          });
      for (const field of inner.writes) whole.writes.add(field);
      for (const field of inner.remakes) if (!replaced.has(field)) whole.remakes.add(field);
      for (const { field, value: innerValue } of inner.given) {
        const value = valueOf(innerValue);
        if (value) whole.given.push({ field, value });
      }
    }
    //* Whoever saves last wins with such a check as without it: `title !== this.title` before `this.title = title`.
    const isWritten = ({ field, equals }: CheckedField) =>
      whole.given.some((one) => one.field === field && one.value === equals);
    return { ...whole, checks: whole.checks.filter((check) => !isWritten(check)) };
  }

  /** The fields behind names of which some are methods: a condition may ask `isPaid()`, which reads them for it. */
  #fieldsBy(kind: "reads" | "writes" | "replaced", names: Iterable<string>, seen = new Set<string>()): Set<string> {
    const fields = new Set<string>();
    for (const name of names) {
      const method = this.method(name);
      if (!method) fields.add(name);
      if (!method || seen.has(name)) continue;
      seen.add(name);
      const called = kind === "writes" ? method.calls.map((call) => call.name) : [];
      for (const field of this.#fieldsBy(kind, [...method[kind], ...called], seen)) fields.add(field);
    }
    return fields;
  }
}

/** The stored models whose documents are among the files, as an app or a lib sees them. */
export class DocumentModels {
  /** The document files of each model, read once something asks for it. */
  readonly #files = new Map<string, SourceFileInfo[]>();
  readonly #classes = new Map<string, ModelClass[]>();
  readonly #models = new Map<string, DocumentModel | null>();

  constructor(files: SourceFileInfo[]) {
    for (const file of files) {
      const module = DocumentModels.moduleOf(file.file);
      if (module?.kind === "database" && module.role === "document")
        this.#files.set(module.name, [...(this.#files.get(module.name) ?? []), file]);
    }
  }

  static moduleOf(file: string) {
    const module = modulePathOf(file);
    if (!module) return null;
    const role = (["document", "service"] as const).find((one) => module.file === moduleRoleFileOf(module.name, one));
    return role ? { ...module, role } : null;
  }

  named(model: string, owner: string): DocumentModel | null {
    const key = `${owner}\n${model}`;
    const known = this.#models.get(key);
    if (known !== undefined) return known;
    const named = this.#classesOf(model);
    const own = named.find((one) => one.owner === owner);
    const ofLibs = named.filter((one) => one !== own && one.owner.startsWith("libs/"));
    const classes = own ? [own, ...(own.extendsLibs ? ofLibs : [])] : ofLibs;
    const found = classes.length ? new DocumentModel(classes) : null;
    this.#models.set(key, found);
    return found;
  }

  #classesOf(model: string) {
    const known = this.#classes.get(model);
    if (known) return known;
    const classes = (this.#files.get(model) ?? []).flatMap((file) => DocumentModels.#classOf(file) ?? []);
    this.#classes.set(model, classes);
    return classes;
  }

  static #classOf({ file, sourceFile }: SourceFileInfo): ModelClass | null {
    const module = DocumentModels.moduleOf(file);
    if (!module) return null;
    const name = capitalize(module.name);
    const classNamed = (className: string) =>
      sourceFile.statements.find(
        (statement): statement is ts.ClassDeclaration =>
          ts.isClassDeclaration(statement) && statement.name?.text === className,
      );
    const document = classNamed(name);
    if (!document) return null;
    const filter = classNamed(`${name}Filter`);
    return {
      model: module.name,
      owner: module.owner,
      methods: DocumentModels.#methodsOf(document, file, sourceFile),
      filterKeys: filter ? DocumentModels.#filterKeysOf(filter) : [],
      extendsLibs: DocumentModels.#baseOf(document)?.arguments.some((given) => ts.isSpreadElement(given)) ?? false,
    };
  }

  static #baseOf(cls: ts.ClassDeclaration) {
    const extended = cls.heritageClauses?.find(({ token }) => token === ts.SyntaxKind.ExtendsKeyword)?.types[0];
    return extended && ts.isCallExpression(extended.expression) ? extended.expression : null;
  }

  static #methodsOf(cls: ts.ClassDeclaration, file: string, sourceFile: ts.SourceFile) {
    const methods = new Map<string, DocumentMethod>();
    for (const member of cls.members) {
      if (!(ts.isMethodDeclaration(member) || ts.isGetAccessorDeclaration(member)) || !member.body) continue;
      if (member.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.StaticKeyword)) continue;
      const changes = new DocumentChanges(member, (node) => node.kind === ts.SyntaxKind.ThisKeyword);
      methods.set(member.name.getText(sourceFile), {
        ...changes.all(),
        replaced: changes.replaced,
        file,
        line: getLine(sourceFile, member),
        lastLine: sourceFile.getLineAndCharacterOfPosition(member.getEnd()).line + 1,
        answers: DocumentModels.#answerOf(member.body),
        isAsync: !!member.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.AsyncKeyword),
      });
    }
    return methods;
  }

  static #answerOf(body: ts.Block) {
    let answer: string | null = null;
    const visit = (node: ts.Node) => {
      if (ts.isFunctionLike(node)) return;
      if (ts.isReturnStatement(node) && node.expression) {
        const answered = DocumentChanges.unwrap(node.expression);
        if (answered.kind === ts.SyntaxKind.ThisKeyword) answer = "this";
        else if (ts.isCallExpression(answered) && ts.isPropertyAccessExpression(answered.expression)) {
          let receiver = answered.expression.expression;
          while (ts.isCallExpression(receiver) && ts.isPropertyAccessExpression(receiver.expression))
            receiver = receiver.expression.expression;
          if (receiver.kind === ts.SyntaxKind.ThisKeyword) answer ??= answered.expression.name.text;
        }
      }
      forEachChild(node, visit);
    };
    visit(body);
    return answer;
  }

  static #filterKeysOf(cls: ts.ClassDeclaration) {
    const keys: string[] = [];
    const visit = (node: ts.Node) => {
      if (
        ts.isPropertyAssignment(node) &&
        node.name.getText() === "query" &&
        ts.isObjectLiteralExpression(node.initializer)
      ) {
        for (const { name } of node.initializer.properties) if (name && ts.isIdentifier(name)) keys.push(name.text);
      } else forEachChild(node, visit);
    };
    const base = DocumentModels.#baseOf(cls);
    if (base) visit(base);
    return keys;
  }
}
