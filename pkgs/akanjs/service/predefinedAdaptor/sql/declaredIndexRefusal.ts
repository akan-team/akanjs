import type { DatabaseMode } from "akanjs";
import { FIELD_META } from "akanjs/base";
import type { DatabaseModel, DocumentSchema } from "akanjs/document";
import { DeclaredIndexes } from "./DeclaredIndexes";
import { SqliteDialect } from "./dialect/sqlite";
import { IndexedTexts } from "./IndexedTexts";
import { QueryCompiler } from "./QueryCompiler";

/** Why a boot would refuse the indexes a model declares, read without a database; `null` when it would take them. */
export const declaredIndexRefusal = async (database: DatabaseModel, schema: DocumentSchema, modes: DatabaseMode[]) => {
  const table = database.refName;
  const dialects = [
    ...(modes.some((mode) => mode !== "cluster") ? [new SqliteDialect()] : []),
    ...(modes.includes("cluster") ? [new (await import("./dialect/postgres")).PostgresDialect()] : []),
  ];
  for (const dialect of dialects) {
    const compiler = new QueryCompiler(database.doc[FIELD_META], dialect, table, () => null);
    try {
      await new DeclaredIndexes({ table, schema, dialect, compiler }).read();
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }
  return null;
};

/** What Postgres may refuse a write for later, of indexes a boot takes; `null` in an app that never runs on it. */
export const declaredIndexWarning = async (database: DatabaseModel, schema: DocumentSchema, modes: DatabaseMode[]) => {
  if (!modes.includes("cluster")) return null;
  const table = database.refName;
  const { PostgresDialect } = await import("./dialect/postgres");
  const compiler = new QueryCompiler(database.doc[FIELD_META], new PostgresDialect(), table, () => null);
  return IndexedTexts.warningOf(table, schema.indexes, compiler);
};
