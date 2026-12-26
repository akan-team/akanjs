import type { DocumentIndexDescriptor, DocumentQuery, DocumentSchema } from "akanjs/document";
import { DocumentStoreError } from "../../documentStoreError";
import { IndexOrder } from "./IndexOrder";
import { DeclaredMembers } from "./members/DeclaredMembers";
import { compileIndexPredicate, type QueryCompiler } from "./QueryCompiler";
import {
  type CreateIndexProps,
  type IndexColumn,
  REF_NAME_RE,
  RESERVED_RE,
  type SqlDialect,
  toSafeRefName,
} from "./types";
import { descriptorHash, inlineParams } from "./values";

export interface DeclaredIndex {
  name: string;
  next: string;
  metaKey: string;
  /** The name it is built under instead while an index made outside akan holds `name`. */
  aside: string;
  /** As a release before directed indexes built it, under the same name or, in its turn, under `aside`. */
  earlier?: Pick<DeclaredIndex, "aside" | "hash" | "props">;
  hash: string;
  /** Every descriptor that declares this very index, so a copy an earlier release built under any of them serves it. */
  hashes: Set<string>;
  props: Omit<CreateIndexProps, "name">;
  create: (name: string, concurrently: boolean) => string;
}

export interface DeclaredIndexesOptions {
  table: string;
  schema: DocumentSchema;
  dialect: SqlDialect;
  compiler: QueryCompiler;
}

/** The indexes a model declares, read without a database: it refuses here what a boot would refuse. */
export class DeclaredIndexes {
  readonly #table: string;
  readonly #schema: DocumentSchema;
  readonly #dialect: SqlDialect;
  readonly #compiler: QueryCompiler;

  constructor({ table, schema, dialect, compiler }: DeclaredIndexesOptions) {
    this.#table = table;
    this.#schema = schema;
    this.#dialect = dialect;
    this.#compiler = compiler;
  }

  static builds(index: DocumentIndexDescriptor) {
    return Object.values(index.fields).every((order) => order === 1 || order === -1);
  }

  // Named by what it indexes, never by position: a name that moved when an index was added rebuilt every later one.
  async read(): Promise<DeclaredIndex[]> {
    this.#assertValidRefName(this.#table);
    const candidates = await Promise.all(
      this.#built().map(async (descriptor) => {
        const paths = Object.keys(descriptor.fields);
        const base =
          descriptor.name ??
          [this.#table, ...paths.map(toSafeRefName), ...(descriptor.unique ? ["unique"] : [])].join("_");
        const columns = this.#columnsOf(descriptor);
        const predicate = descriptor.where ? this.#indexPredicate(descriptor.where, base) : undefined;
        const props = { table: this.#table, unique: !!descriptor.unique, columns, where: predicate };
        const create = (target: string, concurrently: boolean) =>
          this.#dialect.createIndex({ ...props, name: target, concurrently });
        const definition = create("", false);
        const isDirected = columns.some(({ descending }) => descending);
        return {
          named: !!descriptor.name,
          isDirected,
          earlier: isDirected ? await this.#earlierOf(props) : undefined,
          base,
          definition,
          // Hashed with the predicate: before a `where` reached the DDL, the same descriptor built a whole index.
          hash: await descriptorHash({ ...descriptor, ...(predicate && { predicate }), ...this.#keysOf(columns) }),
          suffix: (await descriptorHash(definition)).slice(0, 8),
          props,
          create,
        };
      }),
    );
    const earlierHashes = await this.#earlierHashes();
    const namedDefinitions = new Set(candidates.filter(({ named }) => named).map(({ definition }) => definition));
    const indexes = new Map<string, DeclaredIndex>();
    for (const { named, isDirected, earlier, base, definition, hash, suffix, props, create } of candidates) {
      if (!named && namedDefinitions.has(definition)) continue;
      // Two different indexes claiming one name: a named one keeps it, an automatic one adds what tells it apart. Next to
      // one that is written in directions, the ascending one keeps the name an earlier release built it under.
      const shared = candidates.some(
        (other) =>
          other.base === base && other.definition !== definition && (isDirected || other.named || !other.isDirected),
      );
      const rival = candidates.find((other) => other.named && other.base === base && other.definition !== definition);
      if (named && rival)
        throw new DocumentStoreError(
          "invalidSchema",
          `Two different indexes on ${this.#table} are both named ${base}: ${DeclaredIndexes.#keyOf(props)} and ${DeclaredIndexes.#keyOf(rival.props)}`,
        );
      const declared = named || !shared ? base : `${base}_${suffix}`;
      this.#assertValidRefName(declared);
      const naming = this.naming(declared);
      const existing = indexes.get(naming.name);
      if (existing) {
        existing.hashes.add(hash);
        continue;
      }
      indexes.set(naming.name, {
        ...naming,
        aside: `${declared}_${suffix}`,
        ...(earlier && { earlier: { ...earlier, aside: `${declared}_${earlier.hash.slice(0, 8)}` } }),
        hash,
        hashes: new Set([hash, ...(earlierHashes.get(definition) ?? [])]),
        props,
        create,
      });
    }
    return [...indexes.values()];
  }

  async #earlierOf(props: DeclaredIndex["props"]) {
    const columns = props.columns.map(({ descending: _, ...column }) => column);
    const definition = this.#dialect.createIndex({ ...props, columns, name: "", concurrently: false });
    return { props: { ...props, columns }, hash: await descriptorHash(definition) };
  }

  /** By definition, the hashes under which an earlier release recorded an ascending index it built for a mixed sort. */
  async #earlierHashes(): Promise<Map<string, string[]>> {
    const earlier = new Map<string, string[]>();
    for (const { fields, directed, where, unique } of this.#built()) {
      if (!directed || where || unique) continue;
      const columns = this.#columnsOf({ fields });
      const mirror = Object.entries(fields).map(([path, order]) => [path, path === "removedAt" ? 1 : -Number(order)]);
      earlier.set(
        this.#dialect.createIndex({ name: "", table: this.#table, unique: false, columns, concurrently: false }),
        [await descriptorHash({ fields }), await descriptorHash({ fields: Object.fromEntries(mirror) })],
      );
    }
    return earlier;
  }

  #columnsOf(index: Pick<DocumentIndexDescriptor, "fields" | "directed">): IndexColumn[] {
    return Object.keys(index.fields).map((path) => ({
      path,
      expr: this.#compiler.fieldExpr(path),
      isArray: this.#compiler.isArrayPath(path),
      ...(IndexOrder.directionOf(index, path) === -1 && { descending: true }),
    }));
  }

  // The elements of a list are found through a table beside this one, so what is left to a B-tree are the fields before
  // the list: over the list itself it answers for the whole list only, and Postgres refuses a row whose entry in it is
  // over 2704 bytes, some hundred ids. Postgres's index on a list alone is a GIN one, which finds elements.
  #built(): DocumentIndexDescriptor[] {
    const indexes = this.#schema.indexes.filter(DeclaredIndexes.builds);
    const isWhole = (index: DocumentIndexDescriptor) =>
      !DeclaredMembers.listOf(index, this.#compiler) ||
      (this.#dialect.name === "postgres" && Object.keys(index.fields).length === 1);
    const whole = indexes.filter(isWhole);
    return indexes.flatMap((index) => {
      if (isWhole(index)) return [index];
      const paths = Object.keys(index.fields);
      const lead = paths.slice(0, paths.indexOf(DeclaredMembers.listOf(index, this.#compiler) ?? ""));
      const isLed = whole.some(
        ({ fields, where }) => !where && lead.every((path, idx) => Object.keys(fields)[idx] === path),
      );
      if (isLed || !lead.some((path) => path !== "removedAt")) return [];
      return [{ ...index, fields: Object.fromEntries(lead.map((path) => [path, index.fields[path]])) }];
    });
  }

  predicateOf({ where, name, fields }: DocumentIndexDescriptor) {
    return where && this.#indexPredicate(where, name ?? Object.keys(fields).join("_"));
  }

  /**
   * What the hash takes in for a path an earlier release indexed another way. It read a key of a `Map` with a dot in it
   * and, on SQLite, a place in a list level by level, and a text at either on Postgres in the order of the database's
   * locale.
   */
  #keysOf(columns: IndexColumn[]) {
    const keys = columns
      .filter(({ path }) => path.includes("."))
      .filter(({ path, expr }) => {
        const kind = this.#compiler.declaresPath(path) ? this.#compiler.pathKind(path) : "json";
        return expr !== this.#dialect.extract(path, kind);
      })
      .map(({ expr }) => expr);
    return keys.length ? { keys } : {};
  }

  static #keyOf({ columns, unique, where }: DeclaredIndex["props"]) {
    return `(${columns.map(({ path }) => path).join(", ")})${unique ? " unique" : ""}${where ? " with a where" : ""}`;
  }

  naming(declared: string) {
    const name = this.#dialect.indexName(declared);
    return { name, next: this.#dialect.indexName(`${declared}_next`), metaKey: `index:${this.#table}:${name}` };
  }

  #indexPredicate(where: DocumentQuery, name: string) {
    const { where: sql, params, joins, memberTests } = compileIndexPredicate(this.#compiler, where);
    if (joins.length)
      throw new DocumentStoreError(
        "invalidSchema",
        `Index ${name} on ${this.#table} filters with q.search(), which an index predicate cannot hold`,
      );
    // SQLite holds no subquery in an index predicate, so every mode refuses a member test: one app boots in each.
    if (memberTests.length)
      throw new DocumentStoreError(
        "invalidSchema",
        `Index ${name} on ${this.#table} tests ${memberTests.join(", ")} for a member (q.has()), which an index predicate cannot hold`,
      );
    return sql === "1 = 1" ? undefined : inlineParams(sql, params);
  }

  #assertValidRefName(refName: string) {
    if (!REF_NAME_RE.test(refName) || RESERVED_RE.test(refName))
      throw new DocumentStoreError("invalidSchema", `Invalid database identifier: ${refName}`);
  }
}
