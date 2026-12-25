import { RawRowWrites } from "../../service/predefinedAdaptor/sql/RawRowWrites";
import { storableDoc } from "../../service/predefinedAdaptor/sql/values";
import type { MigrationEdits } from "./migrationEdits";
import { type MigrationEdit, MigrationRow } from "./migrationRow";
import type { MigrationScope } from "./migrationScope";

/** Edits that wait for each other where a statement is slow to send: until `settle`, or anything else is asked. */
export class MigrationBatch {
  readonly #edits: MigrationEdits;
  readonly #scope: MigrationScope;
  #held: (MigrationEdit & { doc: string | null })[] = [];
  #chars = 0;
  #send: (() => Promise<void>) | null = null;

  constructor(edits: MigrationEdits, scope: MigrationScope) {
    this.#edits = edits;
    this.#scope = scope;
  }

  async add(edit: MigrationEdit) {
    const { database } = this.#scope;
    if (!database.holdWrite) return await this.#edits.store(edit);
    //* Refused here if it cannot be stored, while the rows before it still can.
    const doc = edit.write._doc && storableDoc(edit.write._doc, this.#edits.raw.name);
    if (!this.#held.length) this.#send = database.holdWrite(async () => await this.#store());
    this.#held.push({ ...edit, doc });
    this.#chars += doc?.length ?? 0;
    if (this.#chars >= RawRowWrites.maxChars) await this.settle();
  }

  /** Has every edit added stored. */
  async settle() {
    await this.#send?.();
  }

  async #store() {
    const held = this.#held;
    this.#held = [];
    this.#chars = 0;
    if (held.length > 1) {
      const rows = held.map(({ doc, write: { id, removedAt } }) => ({ id, doc, removedAt }));
      await this.#edits.writes.write(rows, MigrationRow.fieldsOf(held));
      for (const edit of held) await this.#edits.log(edit);
    } else for (const edit of held) await this.#edits.store(edit);
  }
}
