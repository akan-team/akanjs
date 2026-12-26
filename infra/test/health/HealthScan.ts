import path from "node:path";
import { MaintainabilityLimits } from "@akanjs/devkit/quality/maintainabilityLimits";
import type { SourceFileInfo } from "@akanjs/devkit/quality/qualityScanner";
import { SourceComments } from "@akanjs/devkit/quality/sourceComments";
import type { WorkspaceSourceFiles } from "@akanjs/devkit/quality/workspaceSourceFiles";
import { loadTypescript } from "@akanjs/devkit/util/loadTypescript";
import { ts } from "../../../pkgs/@akanjs/devkit/util/typescript";
import { TestTimes } from "./TestTimes";

export const healthKinds = ["casts", "suppressions", "skips", "cycles", "waits", "clocks"] as const;
export type HealthKind = (typeof healthKinds)[number];

export interface HealthPlace {
  kind: HealthKind;
  file: string;
  line: number;
  what: string;
}

interface ValueImport {
  from: SourceFileInfo;
  to: string;
  node: ts.ImportDeclaration | ts.ExportDeclaration;
}

export class HealthScan {
  static readonly folders = ["apps", "infra", "libs", "pkgs"];
  static readonly #aliases = ["akanjs", "@akanjs/", "use-agentic", "@libs/", "@apps/"];
  //? `skipIf` and `if` are left out: a test for one platform or for a database runs wherever that is there.
  static readonly #skips = /^(?:test|it|describe)\b.*\.(?:skip|todo|failing)$/s;
  static readonly #suppression =
    /^(?:eslint-disable|oxlint-disable|biome-ignore|@ts-ignore|@ts-nocheck|@ts-expect-error)[\w-]*/;
  static readonly #anySuppression = /-disable|@ts-|biome-ignore/;
  static readonly #anyInTest = /-disable|@ts-|biome-ignore|\b(?:skip|todo|failing|xtest|xit|xdescribe|while|for|now)\b/;
  readonly #sources: WorkspaceSourceFiles;

  constructor(sources: WorkspaceSourceFiles) {
    this.#sources = sources;
  }

  async places(): Promise<HealthPlace[]> {
    const typescript = await loadTypescript();
    const files = (await this.#sources.collect(HealthScan.folders)).filter(
      (file) => /\.tsx?$/.test(file) && !file.includes("/__fixtures__/"),
    );
    const known = new Set(files);
    const places: HealthPlace[] = [];
    const imports: ValueImport[] = [];
    for (const file of files) {
      const isSource = MaintainabilityLimits.isPackageSource(file);
      if (!isSource && !HealthScan.#anyInTest.test(await this.#sources.text(file))) continue;
      const source = await this.#sources.read(file);
      places.push(...(isSource ? HealthScan.#castsIn(source) : HealthScan.#testPlacesIn(source)));
      if (HealthScan.#anySuppression.test(source.content))
        for (const comment of SourceComments.of(typescript, source.sourceFile)) {
          const what = HealthScan.#suppression.exec(comment.body.find((text) => text !== "") ?? "")?.[0];
          //? In a test it states an error the types must report, and the compiler fails when they do not.
          if (!what || (what === "@ts-expect-error" && !isSource)) continue;
          places.push({ kind: "suppressions", file, line: comment.line, what });
        }
      if (isSource) imports.push(...HealthScan.#valueImportsOf(source, known));
    }
    places.push(...HealthScan.#importsThatLeadBack(imports));
    return places;
  }

  static #castsIn(source: SourceFileInfo): HealthPlace[] {
    return HealthScan.#placesIn(source, "casts", (node) => {
      if (ts.isNonNullExpression(node)) return "!";
      if (!ts.isAsExpression(node) && !ts.isTypeAssertionExpression(node)) return null;
      if (node.type.kind === ts.SyntaxKind.AnyKeyword) return "as any";
      if (node.type.kind === ts.SyntaxKind.NeverKeyword) return "as never";
      let inner = node.expression;
      while (ts.isParenthesizedExpression(inner)) inner = inner.expression;
      const throughUnknown =
        (ts.isAsExpression(inner) || ts.isTypeAssertionExpression(inner)) &&
        inner.type.kind === ts.SyntaxKind.UnknownKeyword;
      return throughUnknown ? "as unknown as" : null;
    });
  }

  static #testPlacesIn(source: SourceFileInfo): HealthPlace[] {
    const skips = HealthScan.#skipsIn(source);
    if (/\.bench\.tsx?$/.test(source.file)) return skips;
    return [
      ...skips,
      ...HealthScan.#placesIn(source, "waits", TestTimes.waitOf),
      ...HealthScan.#placesIn(source, "clocks", TestTimes.claimOf),
    ];
  }

  static #skipsIn(source: SourceFileInfo): HealthPlace[] {
    return HealthScan.#placesIn(source, "skips", (node) => {
      if (ts.isIdentifier(node) && /^x(?:test|it|describe)$/.test(node.text)) return node.text;
      if (!ts.isPropertyAccessExpression(node)) return null;
      const what = node.getText(source.sourceFile);
      return HealthScan.#skips.test(what) ? what : null;
    });
  }

  static #placesIn(source: SourceFileInfo, kind: HealthKind, whatOf: (node: ts.Node) => string | null) {
    const places: HealthPlace[] = [];
    const visit = (node: ts.Node) => {
      const what = whatOf(node);
      if (what) places.push({ kind, file: source.file, line: HealthScan.#lineOf(source, node), what });
      node.forEachChild(visit);
    };
    visit(source.sourceFile);
    return places;
  }

  static #lineOf({ sourceFile }: SourceFileInfo, node: ts.Node) {
    return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
  }

  //? A type import is erased and a dynamic one runs later, so neither decides which file finishes loading first.
  static #valueImportsOf(from: SourceFileInfo, known: ReadonlySet<string>): ValueImport[] {
    return from.sourceFile.statements.flatMap((node) => {
      if (!ts.isImportDeclaration(node) && !ts.isExportDeclaration(node)) return [];
      if (!node.moduleSpecifier || !ts.isStringLiteral(node.moduleSpecifier) || HealthScan.#isTypeOnly(node)) return [];
      const to = HealthScan.#fileOf(from.file, node.moduleSpecifier.text, known);
      return to && to !== from.file ? [{ from, to, node }] : [];
    });
  }

  static #isTypeOnly(node: ts.ImportDeclaration | ts.ExportDeclaration) {
    if (ts.isExportDeclaration(node)) return node.isTypeOnly;
    const clause = node.importClause;
    if (!clause || clause.isTypeOnly) return !!clause;
    const named = clause.namedBindings;
    return !clause.name && !!named && ts.isNamedImports(named) && named.elements.every((element) => element.isTypeOnly);
  }

  static #fileOf(from: string, specifier: string, known: ReadonlySet<string>) {
    const target = specifier.startsWith(".")
      ? path.posix.join(path.posix.dirname(from), specifier)
      : HealthScan.#aliases.some((alias) => specifier.startsWith(alias))
        ? specifier.replace(/^@(libs|apps)\//, "$1/").replace(/^(?!libs\/|apps\/)/, "pkgs/")
        : null;
    if (!target) return null;
    const names = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"].map((ending) => target + ending);
    return names.find((name) => known.has(name)) ?? null;
  }

  static #importsThatLeadBack(imports: ValueImport[]): HealthPlace[] {
    const next = new Map<string, Set<string>>();
    for (const { from, to } of imports) next.set(from.file, (next.get(from.file) ?? new Set()).add(to));
    HealthScan.#dropOpenEnds(next);
    const reaches = (start: string, goal: string) => {
      const seen = new Set([start]);
      for (const file of seen) for (const target of next.get(file) ?? []) seen.add(target);
      return seen.has(goal);
    };
    return imports
      .filter(({ from, to }) => next.has(from.file) && next.has(to) && reaches(to, from.file))
      .map(({ from, node }) => ({
        kind: "cycles",
        file: from.file,
        line: HealthScan.#lineOf(from, node),
        what: `${node.moduleSpecifier?.getText(from.sourceFile)} leads back to this file`,
      }));
  }

  //? A file that no other here imports, or that imports none, is on no circle; without those few are left to search.
  static #dropOpenEnds(next: Map<string, Set<string>>) {
    for (let size = -1; size !== next.size;) {
      size = next.size;
      const imported = new Set([...next.values()].flatMap((targets) => [...targets]));
      for (const [file, targets] of next)
        if (!imported.has(file) || ![...targets].some((target) => next.has(target))) next.delete(file);
    }
  }
}
