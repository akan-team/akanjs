import { forEachChild, ts } from "../util/typescript";
import type { WrittenField, WrittenValue } from "./documentChanges";
import type { CheckedField, DocumentModel, RefusedField } from "./documentModels";
import { Expressions } from "./expressions";
import type { FieldWriter, FieldWriters } from "./fieldWriters";
import { type LoadedDocument, LoadedDocuments } from "./loadedDocuments";
import { RefusalTerms } from "./refusalTerms";
import type { CallSite, Method, MethodSite, SavingClasses } from "./savingClasses";

export interface SavedFields extends CallSite {
  document: LoadedDocument;
  model: DocumentModel;
  steps: string[];
  sets: WrittenField[];
  isOwn: (writer: Pick<FieldWriter, "file" | "method">) => boolean;
}

/** Tells the checks another request cannot turn wrong before the save, or whose turning wrong leaves the same row. */
export class SettledChecks {
  static readonly #reads =
    /^(?:get|load|find|pick|list|count|exists?|has|is|can|query|search|assert)(?![a-z])(?!\w*Create)/;
  static readonly #listens = /\.listen(?:Pre|Post)\(|\.(?:pre|post)\(\s*["'](?:save|update)/;
  readonly #writers: FieldWriters;
  readonly #classes: SavingClasses;

  constructor(writers: FieldWriters, classes: SavingClasses) {
    this.#writers = writers;
    this.#classes = classes;
  }

  isSettled({ field, refused, together }: CheckedField, save: SavedFields) {
    if (refused && !this.#mayBecome(save, field, refused)) return true;
    return together.some((one) => (one.isOfList ? SettledChecks.#isUnique(one, save) : this.#isEnd(one, save)));
  }

  #mayBecome(
    { at, document }: SavedFields,
    field: string,
    values: string[],
    isLeftOut?: (writer: FieldWriter) => boolean,
  ) {
    return this.#writers.mayWrite(document.model, at.owner, field, values, isLeftOut);
  }

  /** The value a unique index over its rows lets one of them have: a second one is refused by the database. */
  static #isUnique({ field, values }: RefusedField, { model, sets }: SavedFields) {
    const into = SettledChecks.#valueOf(sets, field);
    return (
      into?.is === "literal" && values.every((value) => value === into.text) && model.isUniqueWhere(field, into.text)
    );
  }

  static #valueOf(sets: WrittenField[], field: string): WrittenValue | null {
    const [first, ...more] = sets.filter((one) => one.field === field).map(({ value }) => value);
    if (!first) return null;
    const isSame = more.every(
      (one) => one.is === first.is && (one.is !== "literal" || first.is !== "literal" || one.text === first.text),
    );
    return isSame ? first : null;
  }

  static #writtenOf({ field, values }: Pick<RefusedField, "field" | "values">, sets: WrittenField[]) {
    const into = SettledChecks.#valueOf(sets, field);
    const isFilling = into?.is === "time" || (into?.is === "literal" && !Expressions.isEmptyLiteral(into.text));
    if (isFilling && values.includes(RefusalTerms.filled)) return RefusalTerms.filled;
    return into?.is === "literal" && values.includes(into.text) ? into.text : null;
  }

  /** Whether the save itself ends what the condition lets happen, so that it was meant to happen once. */
  static isOnce({ field, refused }: CheckedField, { sets }: SavedFields) {
    return !!refused && SettledChecks.#writtenOf({ field, values: refused }, sets) !== null;
  }

  //* Refused is only what it writes itself, so of two at once the later leaves the row as the first left it.
  #isEnd({ field, values }: RefusedField, save: SavedFields) {
    if (!save.sets.every(({ value }) => value.is === "literal" || value.is === "time")) return false;
    const text = SettledChecks.#writtenOf({ field, values }, save.sets);
    if (!text) return false;
    const isFilling = text === RefusalTerms.filled;
    const others = values.filter((value) => value !== text);
    if (others.length && this.#mayBecome(save, field, others)) return false;
    const isAlone = !isFilling && save.sets.every((one) => one.field === field);
    if (!isAlone && this.#mayBecome(save, field, [text], save.isOwn)) return false;
    return !this.#isListenedTo(save) && !this.#goesOn(save, save.document.load);
  }

  #isListenedTo({ at, document }: SavedFields) {
    return this.#writers.sourcesOf(document.model, at.owner).some((content) => SettledChecks.#listens.test(content));
  }

  //* What the code does beside the save, two at once would do twice: a refund, a mail.
  #goesOn({ at, method, document }: MethodSite & Partial<SavedFields>, since: ts.Node, seen: Method[] = []): boolean {
    const isFound = SettledChecks.doesMore(method, { at, document }, since.end);
    if (isFound || seen.includes(method)) return isFound;
    return this.#classes
      .callsOf({ at, method })
      .some((site) => this.#goesOn({ at: site.at, method: site.method }, site.call, [...seen, method]));
  }

  /** Whether the code does anything but read, and change this document. */
  static doesMore(within: ts.Node, { at, document: own }: Pick<MethodSite, "at"> & Partial<SavedFields>, since = 0) {
    const isDone = (node: ts.CallExpression) => {
      const { parent } = node;
      const isRun = ts.isAwaitExpression(parent) || ts.isVoidExpression(parent) || ts.isExpressionStatement(parent);
      if (!LoadedDocuments.isPropertyCall(node)) return isRun && ts.isIdentifier(node.expression);
      const { expression: receiver, name } = node.expression;
      const document = at.documents.of(receiver);
      if (name.text === "save") return !document || document.load !== own?.load;
      if (SettledChecks.#reads.test(name.text) || document || at.documents.of(node)) return false;
      const holder = SettledChecks.#holderOf(receiver);
      return holder === null ? isRun : holder !== "logger";
    };
    let isFound = false;
    const visit = (node: ts.Node) => {
      isFound ||= ts.isCallExpression(node) && node.getStart() >= since && isDone(node);
      if (!isFound) forEachChild(node, visit);
    };
    visit(within);
    return isFound;
  }

  /** The field of `this` a call goes to, `""` for a method of its own, `null` where it goes to neither. */
  static #holderOf(receiver: ts.Expression) {
    let node = Expressions.unwrap(receiver);
    let field = "";
    for (; ts.isPropertyAccessExpression(node); node = Expressions.unwrap(node.expression)) field = node.name.text;
    return node.kind === ts.SyntaxKind.ThisKeyword ? field : null;
  }
}
