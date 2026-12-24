import type { DatabaseMode } from "akanjs";
import { FIELD_META } from "akanjs/base";
import type { DatabaseModel, DocumentSchema } from "akanjs/document";
import { DeclaredIndexes } from "./DeclaredIndexes";
import { PostgresDialect } from "./dialect/postgres";
import { SqliteDialect } from "./dialect/sqlite";
import { QueryCompiler } from "./QueryCompiler";

/** Why a boot would refuse the indexes a model declares, read without a database; `null` when it would take them. */
export const declaredIndexRefusal = async (database: DatabaseModel, schema: DocumentSchema, modes: DatabaseMode[]) => {
  const table = database.refName;
  const dialects = [
    ...(modes.some((mode) => mode !== "cluster") ? [new SqliteDialect()] : []),
    ...(modes.includes("cluster") ? [new PostgresDialect()] : []),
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
