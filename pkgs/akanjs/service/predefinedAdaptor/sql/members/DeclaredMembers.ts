import { baseDocumentColumns, type DocumentIndexDescriptor, type DocumentSchema } from "akanjs/document";
import type { QueryCompiler } from "../QueryCompiler";
import { type SqlDialect, toSafeRefName } from "../types";
import { descriptorHash } from "../values";
import { MEMBER_TABLE_PREFIX, type MemberEngine, type MemberIndex, type MemberKey, type MemberSpec } from "./types";

export interface DeclaredMembersOptions {
  table: string;
  schema: DocumentSchema;
  dialect: SqlDialect;
  compiler: QueryCompiler;
  engine: MemberEngine;
  /** The predicate of a `where`, written out. */
  predicateOf: (index: DocumentIndexDescriptor) => string | undefined;
}

/** The declared indexes that name a list field, each of which finds the rows that hold one element of it. */
export class DeclaredMembers {
  readonly #options: DeclaredMembersOptions;

  constructor(options: DeclaredMembersOptions) {
    this.#options = options;
  }

  /** The list field an index reaches inside, or null where it is one of whole values. */
  static listOf({ fields, unique }: DocumentIndexDescriptor, compiler: QueryCompiler): string | null {
    const orders = Object.values(fields);
    if (unique || !orders.every((order) => order === 1 || order === -1)) return null;
    const paths = Object.keys(fields);
    const lists = paths.filter((path) => compiler.isArrayPath(path));
    if (lists.length !== 1 || !compiler.listsValues(lists[0])) return null;
    //? Behind the id, which no two rows share, a list only rides along for SQLite to test it without opening the row.
    return paths.slice(0, paths.indexOf(lists[0])).includes("id") ? null : lists[0];
  }

  /** The lists an index holds as one value, behind the id or for what is not one element. */
  static heldWhole({ indexes }: DocumentSchema, compiler: QueryCompiler): ReadonlySet<string> {
    const whole = indexes.filter((index) => !DeclaredMembers.listOf(index, compiler));
    return new Set(whole.flatMap(({ fields }) => Object.keys(fields)).filter((path) => compiler.isArrayPath(path)));
  }

  /** The lists indexed alone, for which Postgres makes a GIN index. */
  static heldAlone({ indexes }: DocumentSchema, compiler: QueryCompiler): ReadonlySet<string> {
    const paths = indexes.flatMap(({ fields, unique }) => {
      const [path, ...others] = Object.keys(fields);
      return unique || others.length ? [] : [path];
    });
    return new Set(paths.filter((path) => compiler.isArrayPath(path)));
  }

  async read(): Promise<MemberIndex[]> {
    const { table, schema, dialect, compiler, engine, predicateOf } = this.#options;
    const indexes = new Map<string, MemberIndex>();
    for (const descriptor of schema.indexes) {
      const list = DeclaredMembers.listOf(descriptor, compiler);
      const paths = Object.keys(descriptor.fields).filter((path) => path !== "removedAt");
      //? Postgres already finds the elements of a list indexed alone through GIN.
      if (!list || (dialect.name === "postgres" && Object.keys(descriptor.fields).length === 1)) continue;
      if (paths.length > 1 && paths.at(-1) === "id") paths.pop();
      const keys = paths.map((path, idx): MemberKey & { path: string } => ({
        path,
        kind: baseDocumentColumns.has(path) ? "json" : compiler.pathKind(path),
        isColumn: baseDocumentColumns.has(path),
        column: `"_k${idx}"`,
        expr: compiler.fieldExpr(path),
      }));
      const at = paths.indexOf(list);
      const spec: MemberSpec = {
        table,
        list,
        lead: keys.slice(0, at),
        tail: keys.slice(at + 1),
        where: descriptor.where,
        predicate: descriptor.where && predicateOf(descriptor),
      };
      const hash = (await descriptorHash(engine.signature?.(spec) ?? engine.definition("", spec))).slice(0, 8);
      const name = DeclaredMembers.#nameOf(table, paths, hash);
      indexes.set(name, { ...spec, name, metaKey: `${DeclaredMembers.metaPrefix(table)}${name}` });
    }
    return [...indexes.values()];
  }

  static metaPrefix(table: string) {
    return `members:${table}:`;
  }

  //? Not under the prefix: an earlier release takes every key there for a table of its own.
  static renewedKey(table: string, name: string) {
    return `renewed:${table}:${name}`;
  }

  //? Postgres cuts an identifier at 63 bytes, and the names of the trigger and its function add three.
  static #nameOf(table: string, paths: string[], hash: string) {
    const readable = `${MEMBER_TABLE_PREFIX}${[table, ...paths.map(toSafeRefName)].join("_")}`;
    return `${readable.slice(0, 50)}_${hash}`;
  }
}
