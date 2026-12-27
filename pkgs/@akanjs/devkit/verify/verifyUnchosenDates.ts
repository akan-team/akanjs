import path from "node:path";
import { createAst, createFactReader, type FieldFact } from "@akanjs/language";
import { capitalize, formSetterNames } from "akanjs/common";
import { modulePathOf, moduleRoleOf } from "akanjs/common/moduleConvention.ts";
import type { SourceFileInfo } from "../quality/qualityScanner";
import { WorkspaceSourceFiles } from "../quality/workspaceSourceFiles";
import { forEachChild, ts } from "../util/typescript";
import type { VerifyDiagnostic } from "./verifyDiagnostics";

interface OpenedForm {
  /** `visitInOrg` of `fetch.slice.visitInOrg`, or the model of `st.do.newVisit`. */
  slice: string;
  /** What fills the new form cannot be read here, so it may set any field. */
  isSeeded: boolean;
}

const factReader = createFactReader(ts, createAst(ts));

/** Names a required date that a new form saves as 1969: no file but its constant and its dictionary knows the field. */
export class VerifyUnchosenDates {
  static readonly code = "akan.form.unchosen-date";

  /** `files` are the changed ones under `dir`, the folder of an app or a lib; none stands for all of them. */
  static async found(
    root: string,
    dir: string,
    files: string[],
    sources = new WorkspaceSourceFiles(root),
  ): Promise<VerifyDiagnostic[]> {
    const isDrawn = (file: string) => file.endsWith(".tsx") || moduleRoleOf(file) === "constant";
    if (files.length && !files.some(isDrawn)) return [];
    const isRead = (file: string) => /\.tsx?$/.test(file) && !/\.(?:test|spec|fixture)\.tsx?$/.test(file);
    const read = await Promise.all((await sources.collect([dir])).filter(isRead).map((file) => sources.read(file)));
    const users = read.filter(({ file }) => !["constant", "dictionary"].includes(moduleRoleOf(file) ?? ""));
    const models = read.flatMap((source) => VerifyUnchosenDates.#datesOf(source, dir));
    const names = models.map(({ model }) => model);
    return models.flatMap(({ model, file, dates }) => {
      if (!dates.length) return [];
      const opening = users.flatMap((source) => {
        const forms = VerifyUnchosenDates.#formsIn(source).filter(
          ({ slice }) => VerifyUnchosenDates.#modelOf(slice, names) === model,
        );
        return forms.length ? [{ file: source.file, isSeeded: forms.some(({ isSeeded }) => isSeeded) }] : [];
      });
      if (!opening.length || opening.some(({ isSeeded }) => isSeeded)) return [];
      const isTouched = (touched: string) =>
        touched === file || modulePathOf(touched)?.name === model || opening.some((form) => form.file === touched);
      if (files.length && !files.some(isTouched)) return [];
      return dates
        .filter(({ name }) => !users.some(({ content }) => VerifyUnchosenDates.#names(content, model, name)))
        .map(({ name, span }) => ({
          step: "lint" as const,
          file,
          line: span.line + 1,
          col: span.character + 1,
          code: VerifyUnchosenDates.code,
          severity: "warning" as const,
          message: `no form of ${dir} shows the required date ${name}: ${path.basename(opening[0]?.file ?? "")} saves a new ${model} with 1969-12-31`,
          fix: "show it with Field.Date, give it a default, or declare it .optional()",
        }));
    });
  }

  static #datesOf({ file, sourceFile }: SourceFileInfo, dir: string) {
    const module = modulePathOf(file);
    if (module?.kind !== "database" || moduleRoleOf(file) !== "constant") return [];
    const input = factReader
      .read(sourceFile, dir)
      .constants.find(({ name }) => name === `${capitalize(module.name)}Input`);
    const isUnchosen = ({ type, array, required }: FieldFact) => type === "Date" && !array && required;
    return [{ model: module.name, file, dates: input?.fields.filter(isUnchosen) ?? [] }];
  }

  /** The longest name a slice starts with: `visitorInOrg` is of `visitor`, where there is a `visit` as well. */
  static #modelOf(slice: string, models: string[]) {
    return models
      .filter((model) => slice === model || new RegExp(`^${model}[A-Z]`).test(slice))
      .sort((one, other) => other.length - one.length)[0];
  }

  static #names(content: string, model: string, field: string) {
    const { setFieldOnModel } = formSetterNames(capitalize(model), field);
    return new RegExp(`\\b(?:${field}|${setFieldOnModel}|${model}Form\\s*:)(?:\\b|(?<=:))`).test(content);
  }

  static #formsIn({ sourceFile, content }: SourceFileInfo): OpenedForm[] {
    if (!/\bModel\.New|\.do\.new[A-Z]/.test(content)) return [];
    const forms: OpenedForm[] = [];
    const visit = (node: ts.Node) => {
      const form = ts.isCallExpression(node)
        ? VerifyUnchosenDates.#calledForm(node, sourceFile)
        : ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)
          ? VerifyUnchosenDates.#drawnForm(node, sourceFile)
          : null;
      if (form) forms.push(form);
      forEachChild(node, visit);
    };
    visit(sourceFile);
    return forms;
  }

  static #calledForm(
    { expression, arguments: [seed] }: ts.CallExpression,
    sourceFile: ts.SourceFile,
  ): OpenedForm | null {
    const called = /^st\.do\.new([A-Z]\w*)$/.exec(expression.getText(sourceFile))?.[1];
    if (!called) return null;
    return {
      slice: `${called[0]?.toLowerCase()}${called.slice(1)}`,
      isSeeded: !!seed && !VerifyUnchosenDates.#isPlain(seed),
    };
  }

  static #drawnForm(
    node: ts.JsxOpeningElement | ts.JsxSelfClosingElement,
    sourceFile: ts.SourceFile,
  ): OpenedForm | null {
    if (!/^Model\.New(?:Wrapper)?$/.test(node.tagName.getText(sourceFile))) return null;
    const valueOf = (name: string) =>
      node.attributes.properties.flatMap((attribute) =>
        ts.isJsxAttribute(attribute) &&
        attribute.name.getText(sourceFile) === name &&
        attribute.initializer &&
        ts.isJsxExpression(attribute.initializer) &&
        attribute.initializer.expression
          ? [attribute.initializer.expression]
          : [],
      )[0];
    const slice = /^fetch\.slice\.(\w+)$/.exec(valueOf("slice")?.getText(sourceFile) ?? "")?.[1];
    if (!slice) return null;
    const partial = valueOf("partial");
    const isSpread = node.attributes.properties.some((attribute) => ts.isJsxSpreadAttribute(attribute));
    return { slice, isSeeded: isSpread || (!!partial && !VerifyUnchosenDates.#isPlain(partial)) };
  }

  static #isPlain(seed: ts.Expression) {
    return ts.isObjectLiteralExpression(seed) && !seed.properties.some((property) => ts.isSpreadAssignment(property));
  }
}
