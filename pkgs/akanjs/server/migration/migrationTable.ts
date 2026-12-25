import type { PromiseOrObject } from "akanjs/base";
import { sanitizeJson } from "akanjs/document";
import {
  descriptorHash,
  type RawDocumentTable,
  type RawFilter,
  type RawFindOptions,
  type TransferRow,
} from "akanjs/service";
import type { MigrationChange } from "./migrationChangeLog";
import { MigrationEdits } from "./migrationEdits";
import { type MigrationEdit, MigrationRow } from "./migrationRow";
import { MigrationScope } from "./migrationScope";
import { MigrationScriptError } from "./migrationScriptError";

/** A path to its new value; `undefined` removes the path. */
export type MigrationPatch = Record<string, unknown>;

export interface MigrationRewriteOption {
  where?: RawFilter;
  /** Removed rows are rewritten too unless this is `false`. */
  withRemoved?: boolean;
  batchSize?: number;
}

/** Why a logged change was left as it is; `reverted` means it was undone. */
export type MigrationRevertOutcome = "reverted" | "changed" | "missing";

/**
 * A model's rows as stored, whatever the model declares now. Every write records what it changed in the run's change
 * log, in the same transaction, and leaves `updatedAt` alone: a migration reshapes data, it does not edit it.
 */
export class MigrationTable {
  readonly name: string;
  readonly #raw: RawDocumentTable;
  readonly #edits: MigrationEdits;
  readonly #scope: MigrationScope;

  constructor(name: string, scope: MigrationScope) {
    this.name = name;
    this.#scope = scope;
    this.#edits = new MigrationEdits(name, scope);
    this.#raw = this.#edits.raw;
  }

  async find(where?: RawFilter, options?: RawFindOptions) {
    await this.#scope.beat();
    return await this.#raw.find(where, options);
  }

  async get(id: string) {
    await this.#scope.beat();
    return await this.#raw.get(id);
  }

  async count(where?: RawFilter, options?: Omit<RawFindOptions, "limit">) {
    await this.#scope.beat();
    return await this.#raw.count(where, options);
  }

  /** Returns whether anything changed: a value equal to the stored one is no change and is not logged. */
  async set(id: string, patch: MigrationPatch) {
    return await this.#write(id, (row) => this.#update(row, patch));
  }

  async unset(id: string, paths: string[]) {
    return await this.set(id, Object.fromEntries(paths.map((path) => [path, undefined])));
  }

  /** A soft removal, as the model's own `remove` makes. */
  async remove(id: string) {
    return await this.#write(id, (row) => (row.removedAt === null ? this.#update(row, {}, this.#scope.now()) : false));
  }

  async restore(id: string) {
    return await this.#write(id, (row) => (row.removedAt === null ? false : this.#update(row, {}, null)));
  }

  /** A new row; `doc` is its `_doc`, so `id` and the timestamps are not fields of it. */
  async insert(
    doc: Record<string, unknown>,
    { id, removedAt = null }: { id?: string; removedAt?: number | null } = {},
  ) {
    this.#assertWritable();
    const base = Object.keys(doc).find((key) => MigrationRow.baseColumns.has(key));
    if (base)
      throw new MigrationScriptError("baseColumn", `"${base}" is a column of ${this.name}, not a field of its _doc`);
    return await this.#transaction(async () => await this.#insert(doc, id ?? this.#scope.createId(), removedAt));
  }

  /** A new row holding the source's `_doc` with `patch` applied, removed if the source is. */
  async copy(id: string, patch: MigrationPatch = {}) {
    this.#assertWritable();
    return await this.#transaction(async () => {
      const source = await this.#raw.get(id);
      if (!source) throw new MigrationScriptError("rowNotFound", `${this.name} ${id} does not exist`);
      const doc = structuredClone(source._doc);
      MigrationRow.apply(doc, patch);
      return await this.#insert(doc, this.#scope.createId(), source.removedAt);
    });
  }

  /**
   * `fn` sees each row in id order and returns a patch, or nothing to leave the row be. Outside a transaction every
   * batch commits with where it got to, so a run cut short resumes there; `fn` must still skip rows it already fixed.
   */
  async rewrite(
    fn: (row: TransferRow) => PromiseOrObject<MigrationPatch | null | undefined | false>,
    { where, withRemoved = true, batchSize = this.#scope.batchSize }: MigrationRewriteOption = {},
  ) {
    this.#assertWritable();
    MigrationScope.assertBatchSize(batchSize);
    const signature = await descriptorHash({ where: where ?? null, withRemoved, fn: fn.toString() });
    const { key, after: resumed } = this.#scope.nextRewrite(this.name, signature.slice(0, 12));
    let after = resumed;
    let scanned = 0;
    let changed = 0;
    for (;;) {
      const rows = await this.#transaction(async () => {
        const batch = await this.#raw.find(where, { after, limit: batchSize, withRemoved, lock: true });
        const edits: MigrationEdit[] = [];
        try {
          for (const row of batch) {
            scanned++;
            const returned = fn(structuredClone(row));
            const patch = await returned;
            const edit = patch ? MigrationRow.edit(row, patch) : null;
            if (!edit) continue;
            changed++;
            edits.push(edit);
            //? An async one may read what it wrote to the rows before, so only a plain one's writes wait for the batch.
            if (returned instanceof Promise) await this.#edits.store(edits.splice(0));
          }
        } finally {
          await this.#edits.store(edits);
        }
        const last = batch.at(-1);
        if (last) await this.#scope.reach(key, last.id);
        await this.#scope.beat();
        return batch;
      });
      after = rows.at(-1)?.id ?? after;
      if (rows.length < batchSize) break;
    }
    return { scanned, changed };
  }

  /**
   * Undoes one logged change if the row still holds what the change wrote; a row already back where the change found
   * it counts as undone, so a rollback cut short can run again.
   */
  async revert(change: MigrationChange): Promise<MigrationRevertOutcome> {
    this.#assertWritable();
    const outcomes = await this.#transaction(async () => await this.#edits.undo([change]));
    return outcomes.get(change.seq) ?? "missing";
  }

  //* Beats before the write's own transaction opens: a renewal inside one that rolls back would be undone with it.
  async #transaction<T>(fn: () => Promise<T>) {
    await this.#scope.beat();
    return await this.#scope.transaction(fn);
  }

  async #write(id: string, fn: (row: TransferRow) => Promise<boolean> | boolean) {
    this.#assertWritable();
    return await this.#transaction(async () => {
      const row = await this.#raw.get(id, { lock: true });
      if (!row) throw new MigrationScriptError("rowNotFound", `${this.name} ${id} does not exist`);
      return await fn(row);
    });
  }

  async #update(row: TransferRow, patch: MigrationPatch, removedAt?: number | null) {
    const edit = MigrationRow.edit(row, patch, removedAt);
    if (edit) await this.#edits.store([edit]);
    return !!edit;
  }

  async #insert(doc: Record<string, unknown>, id: string, removedAt: number | null) {
    const now = this.#scope.now();
    const stored = (sanitizeJson(doc) ?? {}) as Record<string, unknown>;
    await this.#raw.insert({ id, createdAt: now, updatedAt: now, removedAt, _doc: stored });
    await this.#scope.log?.append({
      table: this.name,
      id,
      op: "insert",
      before: {},
      after: { $doc: [stored], $removedAt: [removedAt] },
    });
    return id;
  }

  #assertWritable() {
    if (this.#scope.readOnly)
      throw new MigrationScriptError("readOnly", `plan and verify only read; ${this.name} is written in apply`);
  }
}
