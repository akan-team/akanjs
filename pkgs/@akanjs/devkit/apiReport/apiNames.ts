import { forEachChild, parseSourceWithoutParents, ts } from "../util/typescript";
import type { ApiNameUse } from "./apiNameUse";
import { ApiReportDiff, type ApiReportFiles } from "./apiReportDiff";

export interface ApiName {
  report: string;
  name: string;
  isInternal: boolean;
  isExported: boolean;
}

export interface ApiNameConflict extends ApiName {
  why: string;
}

interface ApiNameBlock extends ApiName {
  key: string;
  text: string;
  states: string[];
}

/**
 * The names of a set of API reports, and which of them are public: those an app author can meet, and those a public
 * name's declaration states. Every other one is marked `@internal`.
 */
export class ApiNames {
  readonly #blocks: ApiNameBlock[];
  readonly #byName: ReadonlyMap<string, ApiNameBlock[]>;
  readonly #statedByPublic: ReadonlyMap<ApiNameBlock, string>;

  constructor(reports: ApiReportFiles) {
    this.#blocks = [...reports].flatMap(([report, text]) =>
      [...ApiReportDiff.blocksOf(text)].map(([key, block]) => ApiNames.#blockOf(report, key, block)),
    );
    this.#byName = Map.groupBy(this.#blocks, ({ name }) => name);
    this.#statedByPublic = this.#statedFrom(
      this.#blocks.filter(({ isExported, isInternal }) => isExported && !isInternal),
    );
  }

  /** Marked `@internal`, while an app author can meet it or a name that is not marked states it. */
  conflicts(use: ApiNameUse): ApiNameConflict[] {
    return this.#blocks.flatMap((block) => {
      if (!block.isExported || !block.isInternal) return [];
      const user = use.of(block.name);
      const by = this.#statedByPublic.get(block);
      if (!user && !by) return [];
      return [{ ...ApiNames.#nameOf(block), why: user ? ApiNames.#userText[user] : `\`${by}\` states it` }];
    });
  }

  /** Neither marked nor met by an app author nor stated by a name that is; `known` holds the names to leave out. */
  unexplained(use: ApiNameUse, known: ApiNames | null = null): ApiName[] {
    const met = this.#blocks.filter((block) => block.isExported && !block.isInternal && use.of(block.name));
    const stated = this.#statedFrom(met);
    const exportedBefore = new Set(
      known ? known.#blocks.filter((block) => block.isExported).map(({ name }) => name) : [],
    );
    return this.#blocks
      .filter(
        (block) =>
          block.isExported &&
          !block.isInternal &&
          !use.of(block.name) &&
          !stated.has(block) &&
          !exportedBefore.has(block.name),
      )
      .map(ApiNames.#nameOf);
  }

  /** Whether only names marked `@internal` state this block, so a change to it is no break. */
  isFree(report: string, key: string) {
    const block = this.#blocks.find((candidate) => candidate.report === report && candidate.key === key);
    return !!block && (block.isInternal || !block.isExported) && !this.#statedByPublic.has(block);
  }

  #statedFrom(roots: ApiNameBlock[]) {
    const stated = new Map<ApiNameBlock, string>();
    const queue = [...roots];
    for (let block = queue.pop(); block; block = queue.pop()) {
      for (const name of block.states) {
        for (const next of this.#namedBy(name, block.report)) {
          if (stated.has(next) || next === block) continue;
          stated.set(next, block.name);
          queue.push(next);
        }
      }
    }
    return stated;
  }

  #namedBy(name: string, report: string) {
    const blocks = this.#byName.get(name) ?? [];
    const near = new Set(blocks.filter((block) => block.report === report).map(({ text }) => text));
    return near.size ? blocks.filter(({ text }) => near.has(text)) : blocks;
  }

  static readonly #userText = {
    import: "an app or a library imports it",
    template: "a scaffold writes it",
    page: "a docs page, a guide or a README names it",
  };

  static readonly #nameOf = ({ report, name, isInternal, isExported }: ApiNameBlock): ApiName => ({
    report,
    name,
    isInternal,
    isExported,
  });

  static #blockOf(report: string, key: string, text: string): ApiNameBlock {
    const states = new Set<string>();
    const add = (node: ts.EntityName | ts.Expression | undefined) => {
      if (!node) return;
      if (ts.isIdentifier(node)) states.add(node.text);
      else if (ts.isQualifiedName(node)) [node.left, node.right].forEach(add);
      else if (ts.isPropertyAccessExpression(node)) add(node.expression);
    };
    const visit = (node: ts.Node) => {
      if (ts.isTypeReferenceNode(node)) add(node.typeName);
      else if (ts.isExpressionWithTypeArguments(node) || ts.isComputedPropertyName(node)) add(node.expression);
      else if (ts.isTypeQueryNode(node)) add(node.exprName);
      else if (ts.isImportTypeNode(node)) add(node.qualifier);
      forEachChild(node, visit);
    };
    visit(parseSourceWithoutParents("block.d.ts", text, ts.ScriptKind.TS));
    return {
      report,
      key,
      text,
      name: key.replace(/ \(referenced.*$/, ""),
      isExported: !key.includes(" (referenced"),
      isInternal: ApiReportDiff.isInternal(text),
      states: [...states],
    };
  }
}
