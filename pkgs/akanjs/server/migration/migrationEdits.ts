import { RawDocumentTable } from "akanjs/service";
import { RawRowWrites } from "../../service/predefinedAdaptor/sql/RawRowWrites";
import { MigrationBatch } from "./migrationBatch";
import type { MigrationChange } from "./migrationChangeLog";
import { type MigrationEdit, MigrationRow } from "./migrationRow";
import type { MigrationScope } from "./migrationScope";
import type { MigrationRevertOutcome } from "./migrationTable";

/** Edits of one table's rows, stored with their lines of the change log inside the caller's transaction. */
export class MigrationEdits {
  readonly raw: RawDocumentTable;
  readonly writes: RawRowWrites;
  readonly #scope: MigrationScope;

  constructor(table: string, scope: MigrationScope) {
    const connection = () => scope.connection();
    this.raw = new RawDocumentTable(table, connection, scope.dialect);
    this.writes = new RawRowWrites(table, connection, scope.dialect);
    this.#scope = scope;
  }

  /** The row, then its line: a script that goes on after a refused value has neither of the two. */
  async store(edit: MigrationEdit) {
    const { id, _doc, removedAt } = edit.write;
    if (_doc) await this.raw.write(id, { _doc, removedAt });
    else await this.raw.delete(id);
    await this.log(edit);
  }

  batch() {
    return new MigrationBatch(this, this.#scope);
  }

  /** Undoes `changes`, given newest first, and answers for each by its seq: a row edited since is left by itself. */
  async undo(
    changes: MigrationChange[],
    { isNamed = false, reached = null }: { isNamed?: boolean; reached?: number | null } = {},
  ): Promise<Map<number, MigrationRevertOutcome>> {
    const outcomes = new Map<number, MigrationRevertOutcome>();
    const batch = this.batch();
    for (const part of await this.#parts(changes)) {
      const found = await this.raw.find({ id: { $in: [...new Set(part.map(({ id }) => id))] } }, { lock: true });
      const rows = new Map(found.map((row) => [row.id, row]));
      for (const change of part) {
        const row = rows.get(change.id) ?? null;
        const { outcome, edit } = MigrationRow.undo(row, change, isNamed);
        //? A run before left it, and may have undone an older change of the row by now: this one would come too late.
        const isLate = !!edit && reached !== null && change.seq >= reached;
        outcomes.set(change.seq, isLate ? "changed" : outcome);
        if (!edit || !row || isLate) continue;
        await batch.add({ ...edit, undoes: change.seq });
        const { _doc, removedAt } = edit.write;
        if (_doc) rows.set(row.id, { ...row, _doc, removedAt });
        else rows.delete(row.id);
      }
    }
    await batch.settle();
    return outcomes;
  }

  /** `changes` in their order, as many together as their rows take little memory. */
  async #parts(changes: MigrationChange[]) {
    if (changes.length < 2) return [changes];
    const sizes = await this.writes.sizesOf([...new Set(changes.map(({ id }) => id))]);
    const parts: MigrationChange[][] = [];
    let ids = new Set<string>();
    let chars = Number.POSITIVE_INFINITY;
    for (const change of changes) {
      const own = sizes.get(change.id) ?? 0;
      if (!ids.has(change.id)) chars += own;
      if (chars > RawRowWrites.maxChars) {
        parts.push([]);
        ids = new Set();
        chars = own;
      }
      ids.add(change.id);
      parts.at(-1)?.push(change);
    }
    return parts;
  }

  async log({ op, write, before, after, undoes }: MigrationEdit) {
    await this.#scope.log?.append({ table: this.raw.name, id: write.id, op, before, after }, undoes);
  }
}
