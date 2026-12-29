import type { DocumentIndexDescriptor } from "akanjs/document";
import { IndexOrder } from "./IndexOrder";
import { compileIndexPredicate, type QueryCompiler } from "./QueryCompiler";
import type { ReadPlans } from "./ValueLook";
import { inlineParams } from "./values";

interface BuiltIndexesOptions {
  table: string;
  compiler: QueryCompiler;
  declared: () => DocumentIndexDescriptor[];
  plans: () => ReadPlans | null | undefined;
}

/** The names SQLite has a table's declared indexes under, for a statement to be held to one of them. */
export class BuiltIndexes {
  readonly #options: BuiltIndexesOptions;
  readonly #names = new Map<DocumentIndexDescriptor, string | null>();
  readonly #refused = new Set<string>();
  #built = new Map<string, string>();
  #others: ReadonlySet<string> | null = null;
  #version = -1;

  constructor(options: BuiltIndexesOptions) {
    this.#options = options;
  }

  /** Null for one that is not there as declared, or that SQLite refused. */
  nameOf(index: DocumentIndexDescriptor): string | null {
    if (!this.#isCurrent()) return null;
    const known = this.#names.get(index);
    if (known !== undefined) return known;
    const name = this.#built.get(this.#definitionOf(index)) ?? null;
    this.#names.set(index, name);
    return name;
  }

  /** Whether the table has an index the schema does not declare, as one a person made or an earlier release left. */
  holdsOthers(): boolean {
    if (!this.#isCurrent()) return false;
    const declared = () => this.#options.declared().map((index) => this.#definitionOf(index));
    this.#others ??= new Set(this.#built.keys()).difference(new Set(declared()));
    return this.#others.size > 0;
  }

  /** Told of names a statement was refused for, which are not given again before the schema changes. */
  refuse(names: string[]) {
    for (const name of names) this.#refused.add(name);
    for (const [index, name] of this.#names) if (name && this.#refused.has(name)) this.#names.set(index, null);
  }

  #isCurrent() {
    try {
      return this.#isKnown();
    } catch {
      return false;
    }
  }

  #isKnown() {
    const plans = this.#options.plans();
    if (!plans) return false;
    const version = plans.schemaVersion();
    if (version === this.#version) return true;
    //? A transaction that changes the schema reads by one no other connection knows yet.
    if (plans.plannedVersion() !== version) return false;
    this.#names.clear();
    this.#refused.clear();
    this.#others = null;
    const keys = [...plans.indexesOf(this.#options.table)];
    this.#built = new Map(keys.map(([name, { order, where }]) => [BuiltIndexes.#keyOf(order, where), name]));
    this.#version = version;
    return true;
  }

  #definitionOf(index: DocumentIndexDescriptor) {
    const { compiler } = this.#options;
    const order = Object.keys(index.fields).map((path) => {
      const isDescending = IndexOrder.directionOf(index, path) === -1;
      return `${compiler.fieldExpr(path)}${isDescending ? " DESC" : ""}`;
    });
    const predicate = index.where && compileIndexPredicate(compiler, index.where);
    return BuiltIndexes.#keyOf(order, predicate ? inlineParams(predicate.where, predicate.params) : null);
  }

  static #keyOf(order: readonly string[], where: string | null) {
    return `${order.join(", ")}\0${where ?? ""}`;
  }
}
