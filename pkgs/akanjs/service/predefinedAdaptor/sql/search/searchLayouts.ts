import type { Database } from "bun:sqlite";
import { DOC_TABLE, FTS_TABLE, REF_META_PREFIX } from "./types";

/**
 * The DDL of the search index and of each ref's triggers, read again only once some process changed the schema; empty
 * for a ref whose rows are being written anew.
 */
export class SearchLayouts {
  readonly #byRef = new Map<string, string>();
  #version = -1;

  of(db: Database, ref: string): string {
    const { schema_version: version } = db.query("PRAGMA schema_version").get() as { schema_version: number };
    if (version !== this.#version) this.#byRef.clear();
    this.#version = version;
    const known = this.#byRef.get(ref);
    if (known !== undefined) return known;
    //? After a pause the triggers are back before the rows are: only the ref's hash tells that they are written.
    const written = db.query(`SELECT 1 FROM "_akan_meta" WHERE "key" = ? AND "value" <> ''`);
    if (!written.get(`${REF_META_PREFIX}${ref}`)) return "";
    const layout = db
      .query(
        `SELECT "sql" FROM "sqlite_master"
         WHERE "name" = ?1 OR ("type" = 'trigger' AND ("tbl_name" = ?2 OR ("tbl_name" = ?3 AND instr("sql", ?2) > 0)))
         ORDER BY "name"`,
      )
      .values(FTS_TABLE, DOC_TABLE, ref)
      .flat()
      .join("\n");
    this.#byRef.set(ref, layout);
    return layout;
  }
}
