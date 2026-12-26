import { modelNames } from "akanjs/common";
import { forEachChild, ts } from "../util/typescript";
import { DocumentChanges } from "./documentChanges";
import { type CheckedField, type DocumentModel, DocumentModels } from "./documentModels";
import { Expressions } from "./expressions";
import { FieldWriters } from "./fieldWriters";
import { type LoadedDocument, LoadedDocuments, type PropertyCall } from "./loadedDocuments";
import { NetworkWaits } from "./networkWaits";
import type { QualityWarning, SourceFileInfo } from "./qualityScanner";
import { type CallSite, type Method, type SavingClass, SavingClasses } from "./savingClasses";
import { type SavedFields, SettledChecks } from "./settledChecks";
import { getLine } from "./sourceDeclarations";
import { TakenRows } from "./takenRows";

interface MethodLines {
  file: string;
  line: number;
  lastLine: number;
}

export interface LostWrite {
  warning: QualityWarning;
  /** The methods that lose the write together: the one that saves, and the document's own. */
  methods: MethodLines[];
}

interface Step {
  document: LoadedDocument;
  node: ts.Node;
  /** The method it calls; `null` for a change in place, such as `product.stock += 3`. */
  name: string | null;
  text: string;
}

interface Loss {
  /** What the code does with the old row; a save that only comes late does nothing with it. */
  message?: string;
  lost?: string;
  method?: string;
  /** A field the saving method checks itself. */
  checked?: string;
  /** A field that is checked and not written, so no save compares it unasked. */
  relied?: string;
  /** Set where the check asks other rows than the saved one, with the values it refuses. */
  ofList?: { field: string; refused: string[] | null };
  /** Set where the old value decides whether the method does more, which it then does twice. */
  isTwice?: boolean;
  /** The call that is waited for between the read and the save. */
  wait?: ts.CallExpression | null;
}

interface Save extends CallSite {
  call: PropertyCall;
  document: LoadedDocument;
  steps: Step[];
  /** Where the document was as it is stored: its read, its last save or `refresh()`. */
  since: ts.Node;
  /** The fields that an earlier save of the method wrote. */
  stored: ReadonlySet<string>;
}

/**
 * Names a plain `save()` that can replace what another request saved since its document was read: one after a check of
 * a field, or of a value made from the field's old one, and one after a wait for another machine.
 */
export class LostWriteScanner {
  static readonly rule = "akan.save.lost-write";
  static readonly #lock = /^(?:lock|hold|lease|claim|acquire)|(?:Lock|Hold|Lease|Claim|Mutex)(?![a-z])/;
  static readonly #rowWrite = /^(?:change|update)/;
  static readonly #argumentsMax = 48;
  readonly #classes: SavingClasses;
  readonly #writers: FieldWriters;
  readonly #checks: SettledChecks;
  readonly #waits: NetworkWaits;
  readonly #taken: TakenRows;

  /** `files` hold the documents the scanned ones may load, and the `akan.config.ts` of each app. */
  constructor(files: SourceFileInfo[]) {
    this.#classes = new SavingClasses(files);
    this.#writers = new FieldWriters(files, this.#classes);
    this.#checks = new SettledChecks(this.#writers, this.#classes);
    this.#waits = new NetworkWaits(this.#classes);
    this.#taken = new TakenRows(this.#classes);
  }

  static reads(file: string) {
    return SavingClasses.reads(file);
  }

  /** Whether a change of the file can make a save lose a write; a constant file or an adaptor only answers what it asks. */
  static saves(file: string) {
    const isAsked = SavingClasses.isOfAdaptor(file) || DocumentModels.moduleOf(file)?.role === "constant";
    return SavingClasses.reads(file) && !isAsked;
  }

  scan(files: SourceFileInfo[]): LostWrite[] {
    return files
      .filter(({ content }) => content.includes("save("))
      .flatMap(({ file }) => this.#classes.at(file) ?? [])
      .flatMap((at) => at.methods.flatMap((method) => this.#lostIn(at, method)));
  }

  #lostIn(at: SavingClass, method: Method): LostWrite[] {
    const unsaved = new Map<ts.CallExpression, Step[]>();
    const since = new Map<ts.CallExpression, ts.Node>();
    const stored = new Map<ts.CallExpression, Set<string>>();
    const taken = new Set<ts.CallExpression>();
    return LostWriteScanner.#stepsOf(method, at.documents).flatMap((step) => {
      const { document, node } = step;
      const steps = unsaved.get(document.load) ?? [];
      const isSave = step.name === "save" && LoadedDocuments.isPropertyCall(node);
      if (!isSave && step.name !== "refresh") {
        unsaved.set(document.load, [...steps, step]);
        return [];
      }
      const last = since.get(document.load) ?? document.load;
      unsaved.delete(document.load);
      since.set(document.load, node);
      const model = at.documents.modelOf(document);
      if (!isSave || !model || !steps.length || taken.has(document.load)) return [];
      if (!LostWriteScanner.#isPlain(node)) {
        if (steps.some(({ name }) => name && TakenRows.isOwnStep(model, name))) taken.add(document.load);
        return [];
      }
      const earlier = stored.get(document.load) ?? new Set();
      const save = { at, method, document, steps, call: node, since: last, stored: earlier };
      const here = new DocumentChanges(method, (one) => at.documents.of(one)?.load === document.load);
      const saved = LostWriteScanner.#savedBy(save, model, here);
      stored.set(document.load, new Set([...earlier, ...saved.sets.map(({ field }) => field)]));
      const loss = this.#lossOf(save, saved, here);
      return loss && !this.#isHeld({ at, method, call: document.load }, document.model)
        ? [LostWriteScanner.#told(save, loss)]
        : [];
    });
  }

  /** In the order they run: a call comes after the ones its receiver makes. */
  static #stepsOf(method: Method, documents: LoadedDocuments) {
    const steps: Step[] = [];
    const changeInPlace = (node: ts.Node, target: ts.Expression) => {
      let field = "";
      for (let part = Expressions.unwrap(target); ; part = Expressions.unwrap(part.expression)) {
        const document = field ? documents.of(part) : null;
        if (document && !document.isList) {
          steps.push({ document, node, name: null, text: `set({ ${field}: … })` });
          return;
        }
        if (ts.isPropertyAccessExpression(part)) field = part.name.text;
        else if (!ts.isElementAccessExpression(part)) return;
      }
    };
    const visit = (node: ts.Node) => {
      forEachChild(node, visit);
      if (LoadedDocuments.isPropertyCall(node)) {
        const { expression: receiver, name } = node.expression;
        const document = documents.of(receiver);
        if (document && !document.isList && LostWriteScanner.#isStep(node, name.text, documents.modelOf(document)))
          steps.push({ document, node, name: name.text, text: LostWriteScanner.#callText(node) });
        else if (DocumentChanges.isInPlace(name.text)) changeInPlace(node, receiver);
      } else if (DocumentChanges.isAssignment(node)) changeInPlace(node, node.left);
      else if (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) changeInPlace(node, node.operand);
    };
    visit(method);
    return steps;
  }

  //* `order.canPay()` in a condition changes nothing; one a call follows is kept, as the fix repeats the chain.
  static #isStep(call: PropertyCall, name: string, model: DocumentModel | null) {
    if (["set", "save", "refresh"].includes(name)) return true;
    if (!model?.method(name)) return false;
    return model.changesOf(name).writes.size > 0 || ts.isPropertyAccessExpression(call.parent);
  }

  static #callText({ expression, arguments: given }: PropertyCall) {
    const text = given
      .map((one) => one.getText())
      .join(", ")
      .replace(/\s+/g, " ");
    const isLeftOut = text.length > LostWriteScanner.#argumentsMax || /\bawait\b/.test(text);
    return `${expression.name.text}(${isLeftOut ? "…" : text})`;
  }

  //* `refuseOverwrite` in any form says the save was thought about, and options this cannot read may hold it.
  static #isPlain({ arguments: [options] }: PropertyCall) {
    if (!options) return true;
    return (
      ts.isObjectLiteralExpression(options) &&
      options.properties.every(
        (property) => ts.isPropertyAssignment(property) && property.name.getText() !== "refuseOverwrite",
      )
    );
  }

  #lossOf(save: Save, saved: SavedFields, here: DocumentChanges): Loss | null {
    const wait = this.#waits.between(save, save.since);
    const loss =
      this.#lossAtOnce(saved, save, here) ??
      LostWriteScanner.#doneTwice(saved, save, here) ??
      (wait && this.#lossMeanwhile(saved, here, wait));
    return loss && { ...loss, wait };
  }

  static #savedBy(
    { at, method, document, steps, call }: Save,
    model: DocumentModel,
    here: DocumentChanges,
  ): SavedFields {
    const names = new Set(steps.flatMap(({ name }) => (name && name !== "set" ? [...model.reachedBy(name)] : [])));
    const caller = method.name.getText();
    return {
      at,
      method,
      document,
      call,
      model,
      sets: steps.flatMap(({ node }) => model.wholeOf(here.at(node)).sets),
      steps: steps.flatMap(({ name }) => (name && name !== "set" ? [name] : [])),
      isOwn: ({ file, method: writing }) =>
        file === at.file
          ? writing === caller
          : DocumentModels.moduleOf(file)?.name === document.model && !!writing && names.has(writing),
    };
  }

  #lossAtOnce(save: SavedFields, { steps, since, stored }: Save, here: DocumentChanges): Loss | null {
    const { at, method, model, document } = save;
    const label = LostWriteScanner.#labelOf(document, steps);
    const isOpen = (check: CheckedField) => !this.#checks.isSettled(check, save);
    const written = new Set(save.sets.map(({ field }) => field));
    let relied: Loss | null = null;
    for (const { node, name } of steps) {
      const own = name && name !== "set" ? name : undefined;
      const { checks, writes, remakes } = model.wholeOf(here.at(node));
      const change = `${label}.${own ?? "set"}()`;
      const checked = checks.find(
        (check) => writes.has(check.field) && check.writtenAfter.has(check.field) && isOpen(check),
      );
      if (checked) return { message: `${change} checks ${checked.field} before it writes it`, method: own };
      const [remade] = remakes;
      if (remade)
        return {
          message: `${name ? `${change} makes ${remade}` : `${label}.${remade} is made`} from its old value`,
          method: own,
        };
      const reliedOn = checks.find(
        (check) => !writes.has(check.field) && model.writtenFields.has(check.field) && isOpen(check),
      );
      if (reliedOn && writes.size)
        relied ??= { message: `${change} relies on ${reliedOn.field}`, method: own, relied: reliedOn.field };
    }
    const isOfEarlier = ({ field }: CheckedField) =>
      stored.has(field) && !model.wholeOf(here.after(since)).checks.some((one) => one.field === field);
    const checked = model
      .wholeOf(here.all())
      .checks.find(
        (check) =>
          !check.isCalled &&
          written.has(check.field) &&
          check.writtenAfter.has(check.field) &&
          !isOfEarlier(check) &&
          isOpen(check),
      );
    if (!checked) return relied;
    const { field, isOfList, refused } = checked;
    const caller = `${method.name.getText(at.sourceFile)}()`;
    if (isOfList)
      return { message: `${caller} checks ${field} of every row before it writes one`, ofList: { field, refused } };
    return { message: `${caller} checks ${label}.${field} before it writes it`, checked: field };
  }

  static #doneTwice(saved: SavedFields, { steps, stored }: Save, here: DocumentChanges): Loss | null {
    const { at, method, model, document } = saved;
    const once = model
      .wholeOf(here.gates((branch) => SettledChecks.doesMore(branch, { at, document })))
      .checks.find(
        (check) =>
          !check.isCalled &&
          !stored.has(check.field) &&
          check.writtenAfter.has(check.field) &&
          SettledChecks.isOnce(check, saved),
      );
    if (!once) return null;
    const asked = `${LostWriteScanner.#labelOf(document, steps)}.${once.field}`;
    return { message: `${method.name.getText()}() asks ${asked} whether to do more, then writes it`, isTwice: true };
  }

  /** What a save loses only as it comes long after the read: a field it checked by then, or one another save writes. */
  #lossMeanwhile(save: SavedFields, here: DocumentChanges, wait: ts.CallExpression): Loss | null {
    const { at, model, document } = save;
    const written = new Set(save.sets.map(({ field }) => field));
    const othersOf = (field: string) =>
      this.#writers.of(document.model, at.owner, field).filter((writer) => !save.isOwn(writer));
    const checked = model
      .wholeOf(here.before(wait))
      .checks.find(
        (check) =>
          !written.has(check.field) && othersOf(check.field).length > 0 && !this.#checks.isSettled(check, save),
      );
    if (checked)
      return {
        lost: `the check of ${checked.field} may no longer hold at the save`,
        checked: checked.field,
        relied: checked.field,
      };
    const caller = `${at.file}#${save.method.name.getText()}`;
    const overwritten = save.sets.find(({ field, value }) => {
      if (field === "*" || value.is === "given" || value.is === "time") return false;
      if (this.#writers.inputOf(document.model, at.owner).has(field)) return true;
      if (value.is === "literal") return othersOf(field).some(({ values }) => values.some((one) => one !== value.text));
      return (
        othersOf(field).length > 0 ||
        save.steps.some(
          (name) =>
            model.changesOf(name).writes.has(field) &&
            this.#writers.callersOf(document.model, at.owner, name).some((one) => one !== caller),
        )
      );
    });
    if (!overwritten) return null;
    const { field } = overwritten;
    return { lost: `a change of ${field} saved meanwhile is lost`, checked: field };
  }

  /** The name the code gives the document where it first changes it, or its model's where it has none. */
  static #labelOf({ model }: LoadedDocument, [first]: Step[]) {
    let node = first?.node;
    while (node && !ts.isIdentifier(node)) {
      if (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) node = node.operand;
      else if (ts.isBinaryExpression(node)) node = node.left;
      else if (ts.isExpression(node) && Expressions.unwrap(node) !== node) node = Expressions.unwrap(node);
      else if (ts.isElementAccessExpression(node) && ts.isIdentifier(node.expression)) return model;
      else if (ts.isCallExpression(node) || ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node))
        node = node.expression;
      else return model;
    }
    return node?.text ?? model;
  }

  //* Read inside a callback that something else runs, the row may be locked there; read outside one, no lock helps.
  #isHeld(site: CallSite, model: string, seen: Method[] = []): boolean {
    const { at, method, call } = site;
    if (LostWriteScanner.#isCalledBefore(call, method, LostWriteScanner.#lock)) return true;
    if (this.#taken.isTaken(site, model)) return true;
    const isLock = (holder: ts.ArrowFunction | ts.FunctionExpression) =>
      !at.isOnPostgres ||
      !LostWriteScanner.#isTransaction(holder) ||
      LostWriteScanner.#isCalledBefore(call, holder, LostWriteScanner.#rowWrite);
    if (LoadedDocuments.holdersOf(call, method).some(isLock)) return true;
    const path = [...seen, method];
    const calls = this.#classes.callsOf(site);
    return calls.length > 0 && calls.every((one) => !path.includes(one.method) && this.#isHeld(one, model, path));
  }

  //? SQLite runs one transaction at a time. On Postgres one shares the rows it only read, unless it wrote them before.
  static #isTransaction({ parent }: ts.ArrowFunction | ts.FunctionExpression) {
    return LoadedDocuments.isPropertyCall(parent) && parent.expression.name.text === "transaction";
  }

  static #isCalledBefore(call: ts.CallExpression, within: ts.Node, name: RegExp) {
    let isCalled = false;
    const visit = (node: ts.Node) => {
      if (node.end <= call.pos && LoadedDocuments.isPropertyCall(node))
        isCalled ||= name.test(node.expression.name.text);
      forEachChild(node, visit);
    };
    visit(within);
    return isCalled;
  }

  static #told(save: Save, loss: Loss): LostWrite {
    const { at, method, document, call } = save;
    const { file, sourceFile } = at;
    const own = loss.method ? at.documents.modelOf(document)?.method(loss.method) : null;
    return {
      warning: {
        rule: LostWriteScanner.rule,
        scope: "save",
        severity: "warning",
        file,
        line: getLine(sourceFile, call.expression.name),
        message: LostWriteScanner.#messageOf(save, loss),
        ...(own ? { locations: [{ file: own.file, line: own.line }] } : {}),
        fix: LostWriteScanner.#fixOf(save, loss),
      },
      methods: [
        {
          file,
          line: getLine(sourceFile, method),
          lastLine: sourceFile.getLineAndCharacterOfPosition(method.getEnd()).line + 1,
        },
        ...(own ? [own] : []),
      ],
    };
  }

  static #messageOf({ document, steps }: Save, { message, lost, relied, ofList, isTwice, wait }: Loss) {
    if (ofList) return `${message}, so two at once both pass`;
    if (isTwice) return `${message}, so two at once both do it`;
    if (wait) {
      const callee = wait.expression.getText().split("(")[0]?.replace(/\s+/g, "") ?? "";
      const isEarly = `${LostWriteScanner.#labelOf(document, steps)} is read before ${callee}() is waited for`;
      return `${message ? `${message}, and ` : ""}${isEarly}, so ${lost ?? "a change saved meanwhile is lost"}`;
    }
    return relied
      ? `${message}, which another save can change before this one`
      : `${message}, so of two at once one is lost`;
  }

  static #fixOf(save: Save, { checked, relied, ofList, isTwice, wait }: Loss) {
    const { at, document, steps, call } = save;
    const [options] = call.arguments;
    if (ofList) return LostWriteScanner.#fixOfList(ofList, at);
    if (isTwice) return `${LostWriteScanner.#transactionFix(at)}, and a network call only after it`;
    const model = at.documents.modelOf(document);
    if (options || !at.isService || steps.some((step) => step.name && model?.method(step.name)?.isAsync))
      return LostWriteScanner.#refusingSave(options, relied);
    const change = LostWriteScanner.#changeCall(save);
    const inside = checked ? `, with ${checked} checked in that function` : "";
    if (!wait) return `${change}${inside}`;
    return `the call first, then ${change}, which reads ${LostWriteScanner.#labelOf(document, steps)} again inside${inside}`;
  }

  static #fixOfList({ field, refused }: NonNullable<Loss["ofList"]>, at: SavingClass) {
    const [only, ...more] = refused ?? [];
    if (only?.startsWith('"') && !more.length)
      return `a unique index in _onSchema, { unique: true, where: { ${field}: ${only} } }, which refuses the second`;
    return LostWriteScanner.#transactionFix(at);
  }

  static #transactionFix({ isOnPostgres }: SavingClass) {
    return `this.transaction(async () => …) around the read, the check and the save${isOnPostgres ? ", after a change of a row both share" : ""}`;
  }

  static #refusingSave(options: ts.Expression | undefined, relied: string | undefined) {
    const given = options?.getText().replace(/^\{\s*|,?\s*\}$/g, "");
    return `save({ ${given ? `${given}, ` : ""}refuseOverwrite: ${relied ? `["${relied}"]` : "true"} })`;
  }

  static #changeCall({ at, document, steps, call }: Save) {
    const { changeModel, getModel, loadModel } = modelNames(document.model);
    const label = LostWriteScanner.#labelOf(document, steps);
    const service = document.model === at.model ? "this" : `this.${document.model}Service`;
    const [id] = document.load.arguments;
    const isById =
      LoadedDocuments.isPropertyCall(document.load) &&
      [getModel, loadModel].includes(document.load.expression.name.text);
    const idText = isById && id && /^[\w$.]+$/.test(id.getText()) ? id.getText() : `${label}.id`;
    const isAlways = steps.every(({ node }) => !LostWriteScanner.#isOnOneBranch(node, call));
    const change = isAlways ? `${label}.${steps.map(({ text }) => text).join(".")}` : "…";
    return `${service}.${changeModel}(${idText}, (${label}) => ${change})`;
  }

  static #isOnOneBranch(step: ts.Node, save: PropertyCall) {
    for (let node = step; node.parent && !(node.pos <= save.pos && node.end >= save.end); node = node.parent)
      if (ts.isIfStatement(node) || ts.isConditionalExpression(node) || ts.isCaseBlock(node)) return true;
    return false;
  }
}
