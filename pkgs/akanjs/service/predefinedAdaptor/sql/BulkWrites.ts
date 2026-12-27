import { DeclaredMembers } from "./members/DeclaredMembers";
import type { DocumentDatabaseOwner } from "./types";

export class BulkWrites {
  /** Of fewer rows, any plan reads the table in a few milliseconds. */
  static readonly rowsAtLeast = 1000;

  /** The tables that took many of the rows in `written`, each with the side tables its triggers filled. */
  static async tablesOf(owner: Pick<DocumentDatabaseOwner, "listMeta">, written: ReadonlyMap<string, number>) {
    const tables: string[] = [];
    for (const [table, rows] of written) {
      if (rows < BulkWrites.rowsAtLeast) continue;
      const prefix = DeclaredMembers.metaPrefix(table);
      tables.push(table, ...(await owner.listMeta(prefix)).map(({ key }) => key.slice(prefix.length)));
    }
    return tables;
  }
}
