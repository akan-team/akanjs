import { capitalize } from "akanjs/common";
import { modulePathOf, moduleRoleFileOf } from "akanjs/common/moduleConvention.ts";
import { forEachChild, ts } from "../util/typescript";
import {
  DocumentChanges,
  type FieldChanges,
  type GivenField,
  type RefusedWhen,
  type ValuePath,
  type WrittenField,
} from "./documentChanges";
import { Expressions } from "./expressions";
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
  /** With which values of its fields alone it answers `true` and `false`. */
  answered: { [answer in "true" | "false"]: ReadonlyMap<string, string[]> };
}

export interface RefusedField {
  field: string;
  /** The only values of the field it refuses. */
  values: string[];
  isOfList: boolean;
}

export interface CheckedField {
  field: string;
  equals: ValuePath | null;
  /** The fields written after the check. */
  writtenAfter: ReadonlySet<string>;
  /** Checked by a method that the code calls, not by itself. */
  isCalled: boolean;
  /** The only values of the field it refuses, `null` where the source does not say. */
  refused: string[] | null;
  /** What else holds where it refuses, the field itself included. */
  together: RefusedField[];
  /** Whether it is asked of the rows of a list, and so of others than the saved one. */
  isOfList: boolean;
}

/** What a piece of code does together with the methods of the document it calls. */
export interface WholeChanges {
  checks: CheckedField[];
  writes: Set<string>;
  remakes: Set<string>;
  given: GivenField[];
  sets: WrittenField[];
}

interface ModelClass {
  model: string;
  owner: string;
  methods: Map<string, DocumentMethod>;
  filterKeys: string[];
  /** What the rows of each unique index have in common: `{ status: "live" }` of one with that `where`. */
  uniqueWhere: Map<string, string>[];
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

  isUniqueWhere(field: string, value: string) {
    return this.#classes.some(({ uniqueWhere }) => uniqueWhere.some((where) => where.get(field) === value));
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

  reachedBy(name: string, seen = new Set<string>()): Set<string> {
    if (!seen.has(name)) for (const call of this.method(name)?.calls ?? []) this.reachedBy(call.name, seen.add(name));
    return seen.add(name);
  }

  changesOf(name: string, callers: readonly string[] = []): WholeChanges {
    const known = this.#changes.get(name);
    if (known) return known;
    const method = this.method(name);
    const changes = method
      ? this.wholeOf(method, [...callers, name])
      : { checks: [], writes: new Set<string>(), remakes: new Set<string>(), given: [], sets: [] };
    if (!callers.length) this.#changes.set(name, changes);
    return changes;
  }

  wholeOf(
    { checks, writes, remakes, given, sets, calls }: FieldChanges,
    callers: readonly string[] = [],
  ): WholeChanges {
    const whole: WholeChanges = {
      checks: checks.flatMap(({ name, after, before, equals, refusedWhen, together }) => {
        const [replaced, writtenAfter] = [this.#fieldsBy("replaced", after), this.#fieldsBy("writes", before)];
        const refused = this.#refusedBy(refusedWhen);
        return [...this.#fieldsBy("reads", [name])]
          .filter((field) => !replaced.has(field))
          .map((field) => ({
            field,
            equals: field === name ? equals : null,
            writtenAfter,
            isCalled: false,
            refused: refused.find((one) => one.field === field)?.values ?? null,
            together: together.flatMap((one) => this.#refusedBy(one)).filter((one) => !replaced.has(one.field)),
            isOfList: refusedWhen.isOfList,
          }));
      }),
      writes: new Set(writes),
      remakes: new Set(remakes.flatMap(({ name, after }) => (this.#fieldsBy("replaced", after).has(name) ? [] : name))),
      given: [...given],
      sets: [...sets],
    };
    for (const { name, after, before, valueOf, writtenBy } of calls) {
      if (callers.includes(name) || !this.method(name)) continue;
      const inner = this.changesOf(name, callers);
      const [replaced, later] = [this.#fieldsBy("replaced", after), this.#fieldsBy("writes", before)];
      for (const check of inner.checks)
        if (!replaced.has(check.field))
          whole.checks.push({
            ...check,
            equals: check.equals && valueOf(check.equals),
            writtenAfter: new Set([...check.writtenAfter, ...later]),
            isCalled: true,
            together: check.together.filter((one) => !replaced.has(one.field)),
          });
      for (const field of inner.writes) whole.writes.add(field);
      for (const field of inner.remakes) if (!replaced.has(field)) whole.remakes.add(field);
      for (const { field, value: innerValue } of inner.given) {
        const value = valueOf(innerValue);
        if (value) whole.given.push({ field, value });
      }
      for (const { field, value } of inner.sets) whole.sets.push({ field, value: writtenBy(value) });
    }
    //* Whoever saves last wins with such a check as without it: `title !== this.title` before `this.title = title`.
    const isWritten = ({ field, equals }: CheckedField) =>
      whole.given.some((one) => one.field === field && one.value === equals);
    return { ...whole, checks: whole.checks.filter((check) => !isWritten(check)) };
  }

  #refusedBy({ name, values, answer, isOfList }: RefusedWhen): RefusedField[] {
    const method = this.method(name);
    if (!method) return values ? [{ field: name, values, isOfList }] : [];
    if (answer === null) return [];
    return [...method.answered[`${answer}`]].map(([field, among]) => ({ field, values: among, isOfList }));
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
    const role = (["document", "service", "constant"] as const).find(
      (one) => module.file === moduleRoleFileOf(module.name, one),
    );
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
      uniqueWhere: DocumentModels.#uniqueWhereIn(sourceFile),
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
        answered: { true: changes.answeredWith(true), false: changes.answeredWith(false) },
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
        const answered = Expressions.unwrap(node.expression);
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

  static #uniqueWhereIn(sourceFile: ts.SourceFile) {
    const found: Map<string, string>[] = [];
    const literalsOf = (node: ts.ObjectLiteralExpression) =>
      new Map(
        node.properties.flatMap((property) => {
          const literal = ts.isPropertyAssignment(property) ? Expressions.literalOf(property.initializer) : null;
          return property.name && literal !== null ? [[property.name.getText(sourceFile), literal]] : [];
        }),
      );
    const visit = (node: ts.Node) => {
      const [, options] = ts.isCallExpression(node) ? node.arguments : [];
      if (options && ts.isObjectLiteralExpression(options) && literalsOf(options).get("unique") === "true") {
        const where = options.properties.find((one) => one.name?.getText(sourceFile) === "where");
        if (where && ts.isPropertyAssignment(where) && ts.isObjectLiteralExpression(where.initializer))
          found.push(literalsOf(where.initializer));
      }
      forEachChild(node, visit);
    };
    visit(sourceFile);
    return found;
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
