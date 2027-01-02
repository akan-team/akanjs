import type { DocumentIndexDescriptor } from "akanjs/document";
import { IndexOrder } from "./IndexOrder";
import { compileIndexPredicate, type QueryCompiler } from "./QueryCompiler";
import { SqliteIndexKey } from "./SqliteIndexKey";
import type { ReadPlans } from "./ValueLook";
import { inlineParams, quoteIdent } from "./values";

interface BuiltIndexesOptions {
  table: string;
  compiler: QueryCompiler;
  declared: () => DocumentIndexDescriptor[];
  plans: () => ReadPlans | null | undefined;
  told: () => ReadonlyMap<string, readonly number[]> | undefined;
}

/** The names SQLite has a table's declared indexes under, for a statement to be held to one of them. */
export class BuiltIndexes {
  readonly #options: BuiltIndexesOptions;
  readonly #opening: string;
  readonly #names = new Map<DocumentIndexDescriptor, string | null>();
  readonly #definitions = new Map<DocumentIndexDescriptor, string>();
  readonly #refused = new Set<string>();
  #built = new Map<string, string>();
  #others: ReadonlySet<string> | null = null;
  #version = -1;
  /** The plans of an adaptor made elsewhere may not tell how an index was written. */
  #isUntold = false;

  constructor(options: BuiltIndexesOptions) {
    this.#options = options;
    this.#opening = ` ON ${quoteIdent(options.table)} (`;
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

  /** What SQLite was told of it: how many rows it holds, and how many share a value of its first column, its first two. */
  toldOf(index: DocumentIndexDescriptor): readonly number[] | undefined {
    return this.#options.told()?.get(this.#definitionOf(index));
  }

  /** Whether the table has, or may have, one the schema does not declare: a person made it, or an earlier release. */
  holdsOthers(): boolean {
    if (!this.#isCurrent()) return this.#isUntold;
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
    this.#isUntold = !!plans && !plans.definitionsOf;
    if (!plans?.definitionsOf) return false;
    const version = plans.schemaVersion();
    if (version === this.#version) return true;
    //? A transaction that changes the schema reads by one no other connection knows yet.
    if (plans.plannedVersion() !== version) return false;
    this.#names.clear();
    this.#refused.clear();
    this.#others = null;
    const { table } = this.#options;
    const definitions = [...plans.definitionsOf(table)];
    //? One that a person wrote in words of their own stays whole, and so is none of those that are declared.
    this.#built = new Map(definitions.map(([name, sql]) => [SqliteIndexKey.writtenOf(table, sql), name]));
    this.#version = version;
    return true;
  }

  /** What follows the name in the statement that makes `index`. */
  #definitionOf(index: DocumentIndexDescriptor) {
    const known = this.#definitions.get(index);
    if (known !== undefined) return known;
    const { compiler } = this.#options;
    const order = Object.keys(index.fields).map((path) => {
      const isDescending = IndexOrder.directionOf(index, path) === -1;
      return `${compiler.fieldExpr(path)}${isDescending ? " DESC" : ""}`;
    });
    const predicate = index.where && compileIndexPredicate(compiler, index.where);
    const where = predicate ? ` WHERE ${inlineParams(predicate.where, predicate.params)}` : "";
    const definition = `${this.#opening}${order.join(", ")})${where}`;
    this.#definitions.set(index, definition);
    return definition;
  }
}
