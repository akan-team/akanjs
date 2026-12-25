import { RawDocumentTable } from "akanjs/service";
import { RawRowWrites } from "../../service/predefinedAdaptor/sql/RawRowWrites";
import type { MigrationChange } from "./migrationChangeLog";
import { type MigrationEdit, MigrationRow } from "./migrationRow";
import type { MigrationScope } from "./migrationScope";
import type { MigrationRevertOutcome } from "./migrationTable";

/** Edits of one table's rows, stored with their lines of the change log inside the caller's transaction. */
export class MigrationEdits {
  readonly raw: RawDocumentTable;
  readonly #writes: RawRowWrites;
  readonly #scope: MigrationScope;

  constructor(table: string, scope: MigrationScope) {
    const connection = () => scope.connection();
    this.raw = new RawDocumentTable(table, connection, scope.dialect);
    this.#writes = new RawRowWrites(this.raw, connection, scope.dialect);
    this.#scope = scope;
  }

  async store(edits: MigrationEdit[]) {
    if (!edits.length) return;
    await this.#writes.write(
      edits.map(({ write }) => write),
      MigrationRow.fieldsOf(edits),
    );
    for (const { op, write, before, after } of edits)
      await this.#scope.log?.append({ table: this.raw.name, id: write.id, op, before, after });
  }

  /** Undoes `changes`, given newest first, and answers for each by its seq: a row edited since is left by itself. */
  async undo(changes: MigrationChange[]): Promise<Map<number, MigrationRevertOutcome>> {
    const ids = [...new Set(changes.map(({ id }) => id))];
    const found = await this.raw.find({ id: { $in: ids } }, { lock: true });
    const rows = new Map(found.map((row) => [row.id, row]));
    const edits: MigrationEdit[] = [];
    const outcomes = new Map<number, MigrationRevertOutcome>();
    for (const change of changes) {
      const row = rows.get(change.id) ?? null;
      const { outcome, edit } = MigrationRow.undo(row, change);
      outcomes.set(change.seq, outcome);
      if (!edit || !row) continue;
      edits.push(edit);
      if (edit.write._doc === null) rows.delete(row.id);
      else rows.set(row.id, { ...row, ...edit.write });
    }
    await this.store(edits);
    return outcomes;
  }
}
