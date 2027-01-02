import { FIELD_META } from "akanjs/base";
import type { Logger } from "akanjs/common";
import type { ConstantModel, FieldObject } from "akanjs/constant";
import type { DatabaseModel, DocumentIndexDescriptor, DocumentSchema } from "akanjs/document";
import { DocumentStoreError } from "../../documentStoreError";
import { type DeclaredIndex, DeclaredIndexes } from "./DeclaredIndexes";
import { PostgresFailure } from "./driver/postgresFailure";
import { IndexedTexts } from "./IndexedTexts";
import { IndexOrder } from "./IndexOrder";
import { DeclaredMembers } from "./members/DeclaredMembers";
import { MemberTables } from "./members/MemberTables";
import { PostgresMembers } from "./members/postgresMembers";
import { SqliteMembers } from "./members/sqliteMembers";
import type { MemberEngine } from "./members/types";
import type { QueryCompiler } from "./QueryCompiler";
import { SearchScope } from "./search/scope";
import type { DocumentDatabaseOwner, PrunedIndex, SqlDialect, UndeclaredIndex } from "./types";
import { descriptorHash, quoteIdent } from "./values";

interface StaleIndex {
  name: string;
  metaKey: string;
  exists: boolean;
  unique: boolean;
  /** Built beside a declared index that has its name again. */
  isSpare: boolean;
}

export interface SqlTableSchemaOptions {
  owner: DocumentDatabaseOwner;
  table: string;
  schema: DocumentSchema;
  constant: ConstantModel;
  database: DatabaseModel;
  dialect: SqlDialect;
  compiler: QueryCompiler;
  logger: Logger;
}

export class SqlTableSchema {
  /** The side tables that find the rows whose list holds an element. */
  readonly members: { engine: MemberEngine; tables: MemberTables };
  readonly #owner: DocumentDatabaseOwner;
  readonly #table: string;
  readonly #schema: DocumentSchema;
  readonly #constant: ConstantModel;
  readonly #database: DatabaseModel;
  readonly #dialect: SqlDialect;
  readonly #declared: DeclaredIndexes;
  readonly #compiler: QueryCompiler;
  readonly #logger: Logger;
  #ensured: Promise<void> | null = null;

  constructor({ owner, table, schema, constant, database, dialect, compiler, logger }: SqlTableSchemaOptions) {
    this.#owner = owner;
    this.#table = table;
    this.#schema = schema;
    this.#constant = constant;
    this.#database = database;
    this.#dialect = dialect;
    this.#declared = new DeclaredIndexes({ table, schema, dialect, compiler });
    this.#compiler = compiler;
    this.#logger = logger;
    const engine =
      dialect.name === "postgres" ? new PostgresMembers(() => owner.schemaName?.() ?? "public") : new SqliteMembers();
    const members = new DeclaredMembers({
      table,
      schema,
      dialect,
      compiler,
      engine,
      predicateOf: (index) => this.#declared.predicateOf(index),
    });
    this.members = {
      engine,
      tables: new MemberTables({ owner, table, dialect, engine, declared: members, logger }),
    };
  }

  // One shared run: two concurrent `CREATE TABLE IF NOT EXISTS` on one name are a duplicate-key error in Postgres.
  ensure() {
    this.#ensured ??= this.#ensure();
    return this.#ensured;
  }

  async #ensure() {
    const declared = await this.#declared.read();
    await this.members.tables.read();
    for (const index of this.#schema.indexes)
      if (!IndexOrder.isOrdered(index)) this.#warnUnbuilt(index);
      else if (index.unique && "removedAt" in index.fields) this.#warnNeverUnique(index);
    const isPostgres = this.#dialect.name === "postgres";
    const longTexts = isPostgres ? IndexedTexts.warningOf(this.#table, this.#schema.indexes, this.#compiler) : null;
    if (longTexts) this.#logger.warn(longTexts);
    const createSchema = async () => {
      const db = this.#owner.getConnection();
      const existed = !!this.#owner.buildIndexConcurrently && !!(await this.#owner.hasTable?.(this.#table));
      const ts = this.#dialect.timestampType();
      await db.execute(
        `CREATE TABLE IF NOT EXISTS ${quoteIdent(this.#table)} (
        "id" TEXT PRIMARY KEY NOT NULL,
        "createdAt" ${ts} NOT NULL,
        "updatedAt" ${ts} NOT NULL,
        "removedAt" ${ts},
        "_doc" ${this.#dialect.docColumnType()} NOT NULL
      )`,
      );
      await this.#owner.grantInsight?.(this.#table);
      await this.#owner.setMeta(
        `table:${this.#table}`,
        await descriptorHash({ table: this.#table, columns: ["id", "createdAt", "updatedAt", "removedAt", "_doc"] }),
      );
      const { indexes, adopted, outdated, stale, aside } = await this.#reconcileIndexes(declared);
      const concurrent: (DeclaredIndex & { replace: boolean })[] = [];
      let isAnyBuilt = false;
      for (const index of indexes) {
        if (adopted.has(index.name)) continue;
        const stored = await this.#owner.getMeta(index.metaKey);
        const replace = outdated.has(index.name) || (!!stored && !index.hashes.has(stored));
        if (replace)
          this.#logger.warn(
            `Index ${index.name} on ${this.#table} changed its descriptor and is rebuilt; on a large table that is a full index build`,
          );
        if (existed && !replace && (await this.#owner.hasValidIndex?.(index.name))) {
          await this.#owner.setMeta(index.metaKey, index.hash);
          continue;
        }
        if (existed) {
          concurrent.push({ ...index, replace });
          continue;
        }
        await this.#built(index, async () => {
          if (replace) await this.#replaceIndex(index);
          else await db.execute(index.create(index.name, false));
        });
        await this.#owner.setMeta(index.metaKey, index.hash);
        isAnyBuilt = true;
      }
      //? A server beside this one reads the statistics of an index with the index and not again: told later, it takes a
      //? new one for the narrowest there is and sorts the whole table for each page until it is restarted.
      if (isAnyBuilt && !isPostgres) await this.#owner.indexesBuilt?.(this.#table);
      // Not dropped at boot, a spare one aside: an instance of the earlier release may still query it, and would rebuild
      // it on restart.
      const [kept, spare]: [StaleIndex[], StaleIndex[]] = [[], []];
      for (const index of stale)
        if (index.exists) (index.isSpare ? spare : kept).push(index);
        else await this.#owner.deleteMeta(index.metaKey);
      await this.members.tables.make();
      //? Read here: outside, SQLite may answer from the second connection, which parses the whole schema after a change.
      const undeclared = [...kept, ...(await this.members.tables.undeclared())];
      return { concurrent, names: indexes.map(({ name }) => name), spare, undeclared, aside };
    };
    const { concurrent, names, spare, undeclared, aside } = this.#owner.lockSchema
      ? await this.#owner.lockSchema(createSchema)
      : await createSchema();
    for (const { replace, ...index } of concurrent)
      await this.#built(index, async () => {
        await this.#buildConcurrently(index, names, replace);
        if (replace || (await this.#owner.getMeta(index.metaKey)) === index.hash) return;
        // Another server built the one that has this name by now, and it may run an earlier release.
        const holds = await this.#definitionMatcher([index], await this.#physicalIndexes());
        if (holds(index.name, index)) await this.#owner.setMeta(index.metaKey, index.hash);
        else await this.#buildConcurrently(index, names, true);
      });
    for (const index of spare) await this.#dropStaleIndex(index, names);
    //? A build has dropped its own already.
    const rebuilt = new Set(concurrent.map(({ next }) => next));
    for (const name of aside.filter((name) => !rebuilt.has(name))) await this.#dropLeftAside(name, names);
    await this.members.tables.fill();
    for (const index of undeclared) this.#warnUndeclared(index);
    await this.#owner.getSearchIndex()?.ensureRef(this.#constant, this.#database, this.#searchScope());
  }

  async #buildConcurrently(index: DeclaredIndex, declared: string[], replace: boolean) {
    await this.#owner.buildIndexConcurrently?.({
      name: index.name,
      next: index.next,
      create: (target) => index.create(target, true),
      replace,
      table: this.#table,
      declared,
      record: { key: index.metaKey, hash: index.hash },
    });
  }

  async #built(index: DeclaredIndex, build: () => Promise<unknown>) {
    try {
      await build();
    } catch (error) {
      if (!PostgresFailure.longValueOf(error)) throw error;
      const paths = index.props.columns.map(({ path }) => path);
      const texts = IndexedTexts.longIn(paths, this.#compiler).map(({ path }) => path);
      throw new DocumentStoreError(
        "invalidSchema",
        `Index ${index.name} on ${this.#table} cannot be built: a stored value of ${texts.join(", ")} is longer than Postgres takes in an index, about 2,600 bytes. Shorten that row, or take back the index or the sort that asks for it`,
        { cause: error },
      );
    }
  }

  async undeclaredIndexes(): Promise<UndeclaredIndex[]> {
    await this.ensure();
    const { stale } = await this.#reconcileIndexes(await this.#declared.read());
    return [...stale.filter(({ exists }) => exists), ...(await this.members.tables.undeclared())].map(
      ({ name, unique }) => ({ table: this.#table, name, unique }),
    );
  }

  async pruneUndeclaredIndexes(): Promise<PrunedIndex[]> {
    await this.ensure();
    const declared = await this.#declared.read();
    const names = declared.map(({ name }) => name);
    const reconcile = async () => (await this.#reconcileIndexes(declared)).stale;
    const stale = this.#owner.lockSchema ? await this.#owner.lockSchema(reconcile) : await reconcile();
    const pruned: PrunedIndex[] = [];
    for (const index of stale)
      if (index.exists) pruned.push(await this.#dropStaleIndex(index, names));
      else await this.#owner.deleteMeta(index.metaKey);
    return [...pruned, ...(await this.members.tables.prune())];
  }

  #searchScope() {
    const fields = this.#database.doc[FIELD_META] as unknown as FieldObject;
    return SearchScope.pathsOf(fields, this.#schema.indexes.filter(IndexOrder.isOrdered));
  }

  // Only an index whose meta key says an earlier boot built it is adopted or pruned; one made by hand has none.
  async #reconcileIndexes(declared: DeclaredIndex[]) {
    const prefix = `index:${this.#table}:`;
    const physical = await this.#physicalIndexes();
    const recorded = (await this.#owner.listMeta(prefix))
      .map(({ key, value }) => ({ name: key.slice(prefix.length), metaKey: key, hash: value }))
      .sort((a, b) => a.name.localeCompare(b.name));
    const recordedNames = new Set(recorded.map(({ name }) => name));
    const copiesOf = (index: DeclaredIndex, among = recorded) =>
      among.filter(({ name, hash }) => index.hashes.has(hash) && physical.get(name)?.valid);
    const unrecorded = declared.filter(({ name }) => !recordedNames.has(name));
    const holds = await this.#definitionMatcher(
      unrecorded
        .filter((index) => physical.has(index.name) || copiesOf(index).length)
        .flatMap((index) => (index.earlier ? [index, index.earlier] : [index])),
      physical,
    );
    // Unrecorded under a declared name, an index is taken only as that very index, or as an earlier release wrote it: a
    // boot records it once it is built, and may stop before that.
    const outdated = new Set<string>();
    const indexes = declared.map((index) => {
      if (recordedNames.has(index.name) || !physical.has(index.name) || holds(index.name, index)) return index;
      if (index.earlier && holds(index.name, index.earlier)) {
        outdated.add(index.name);
        return index;
      }
      const aside = { ...index, ...this.#declared.naming(index.aside) };
      this.#logger.warn(
        `Index ${index.name} on ${this.#table} was not built by akan and differs from the declared one, so it is left alone and the declared index is built as ${aside.name}`,
      );
      return aside;
    });
    const names = new Set(indexes.map(({ name }) => name));
    const spares = new Set(
      declared
        .filter(({ name }) => names.has(name))
        .flatMap(({ aside, earlier }) => (earlier ? [aside, earlier.aside] : [aside]))
        .map((aside) => this.#dialect.indexName(aside)),
    );
    const undeclared = recorded.filter(({ name }) => !names.has(name));
    // SQLite cannot rename an index, so a copy an earlier release built under its positional name serves on unrebuilt.
    const kept = new Set<string>();
    const adopted = new Set<string>();
    for (const index of indexes) {
      if (recordedNames.has(index.name) || physical.has(index.name)) continue;
      const copy = copiesOf(index, undeclared).find(({ name }) => !kept.has(name) && holds(name, index));
      if (!copy) continue;
      kept.add(copy.name);
      adopted.add(index.name);
    }
    const stale: StaleIndex[] = undeclared
      .filter(({ name }) => !kept.has(name))
      .map(({ name, metaKey }) => ({
        name,
        metaKey,
        exists: physical.has(name),
        unique: !!physical.get(name)?.unique,
        isSpare: spares.has(name),
      }));
    const aside = indexes
      .map(({ next }) => next)
      .filter((next) => physical.has(next) && !names.has(next) && !recordedNames.has(next));
    return { indexes, adopted, outdated, stale, aside };
  }

  async #physicalIndexes() {
    const { sql, params } = this.#dialect.indexesOf(this.#table);
    const rows = await this.#owner
      .getConnection()
      .prepare(sql)
      .all<{ name: string; valid: unknown; definition: string; unique: unknown }>(...params);
    return new Map(
      rows.map(({ name, valid, definition, unique }) => [name, { valid: !!valid, definition, unique: !!unique }]),
    );
  }

  // A descriptor hash ignores field order, so only the definition the database holds tells two indexes apart.
  async #definitionMatcher(
    indexes: Pick<DeclaredIndex, "hash" | "props">[],
    physical: Map<string, { definition: string }>,
  ) {
    const props = indexes.map((index) => index.props);
    const probed =
      this.#dialect.indexDefinition || !props.length ? [] : await this.#owner.indexDefinitions?.(this.#table, props);
    const definitions = new Map(indexes.map(({ hash }, idx) => [hash, probed?.[idx]]));
    return (name: string, index: Pick<DeclaredIndex, "hash" | "props">) => {
      const definition = this.#dialect.indexDefinition?.({ ...index.props, name }) ?? definitions.get(index.hash);
      return definition !== undefined && physical.get(name)?.definition === definition;
    };
  }

  async #dropLeftAside(name: string, declared: string[]) {
    try {
      await this.#owner.dropIndexLeftAside?.(name, this.#table, declared);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.#logger.warn(
        `Index ${name} on ${this.#table} was left there by an earlier start, and dropping it failed: ${message}`,
      );
    }
  }

  async #dropStaleIndex({ name, metaKey, unique }: StaleIndex, declared: string[]): Promise<PrunedIndex> {
    const index = { table: this.#table, name, unique };
    try {
      if (this.#owner.dropIndexConcurrently) await this.#owner.dropIndexConcurrently(name, this.#table, declared);
      else await this.#owner.getConnection().execute(`DROP INDEX IF EXISTS ${quoteIdent(name)}`);
      await this.#owner.deleteMeta(metaKey);
      this.#logger.info(`Dropped index ${name} on ${this.#table}, which no declaration builds any more`);
      return index;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.#logger.warn(
        `Index ${name} on ${this.#table} is no longer built by a declaration, and dropping it failed: ${message}`,
      );
      return { ...index, error: message };
    }
  }

  #warnUndeclared({ name, unique }: Pick<StaleIndex, "name" | "unique">) {
    const app = process.env.AKAN_PUBLIC_APP_NAME || "<app>";
    const prune = `\`akan migrate ${app} prune-indexes\` (\`bun main.js ops migrate prune-indexes\` in a built image)`;
    this.#logger.warn(
      unique
        ? `Unique index ${name} on ${this.#table} is no longer declared but still refuses a duplicate of its key, so a write this release allows can fail; once no instance runs an earlier release, drop it with ${prune}`
        : `Index ${name} on ${this.#table} is no longer built by a declaration and is kept for any instance still running an earlier release; once none does, drop it with ${prune}`,
    );
  }

  #warnUnbuilt(index: DocumentIndexDescriptor) {
    const paths = Object.keys(index.fields);
    this.#logger.warn(
      `Index ${JSON.stringify(index.fields)} on ${this.#table} is not built: only 1 and -1 order a key, and "text" is ` +
        `MongoDB's text index, which as a B-tree would copy each whole value and fail long writes on Postgres. Search ` +
        `${paths.join(", ")} through the full-text role, field(String, { text: "desc" }), or declare ` +
        `{ ${paths[0]}: 1 } to look it up by equality.`,
    );
  }

  // The `removedAt` of a row in use is NULL, and both databases take two NULLs in a unique index for different values.
  #warnNeverUnique({ fields, where }: DocumentIndexDescriptor) {
    const { removedAt: _, ...kept } = fields;
    const asked = JSON.stringify({ ...where, removedAt: null });
    this.#logger.warn(
      `Unique index ${JSON.stringify(fields)} on ${this.#table} refuses no duplicate: removedAt is empty in every row ` +
        `that is not removed, and the database takes two empty values for different ones. Take it out of the fields and ` +
        `into the where: schema.index(${JSON.stringify(kept)}, { unique: true, where: ${asked} }). That one ` +
        `is not built while two rows hold the same values, so remove the duplicates first.`,
    );
  }

  // In one transaction, so a new definition the rows refuse — a `unique` over duplicates — leaves the old index.
  async #replaceIndex(index: DeclaredIndex) {
    const rebuild = async () => {
      const db = this.#owner.getConnection();
      await db.execute(`DROP INDEX IF EXISTS ${quoteIdent(index.name)}`);
      await db.execute(index.create(index.name, false));
    };
    if (this.#owner.transaction) await this.#owner.transaction(rebuild);
    else await rebuild();
  }
}
