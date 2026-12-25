import type { TransferRow } from "akanjs/service";
import { DocPath, type DocSlot } from "./docPath";
import type { MigrationChange, MigrationChangeOp } from "./migrationChangeLog";
import { MigrationScriptError } from "./migrationScriptError";
import type { MigrationPatch, MigrationRevertOutcome } from "./migrationTable";

/** What a write leaves of a row, and the line of the change log that says so. */
export interface MigrationEdit {
  op: MigrationChangeOp;
  /** The row as it is to be; `_doc: null` deletes it. */
  write: { id: string; _doc: Record<string, unknown> | null; removedAt: number | null };
  before: Record<string, DocSlot>;
  after: Record<string, DocSlot>;
  /** The seq of the change it undoes. */
  undoes?: number;
}

/** What a write or its undoing makes of a row, worked out without the database. */
export class MigrationRow {
  static readonly baseColumns: ReadonlySet<string> = new Set(["id", "createdAt", "updatedAt", "removedAt"]);

  /** `null` when `patch` changes nothing: a value equal to the stored one is no change. */
  static edit(row: TransferRow, patch: MigrationPatch, removedAt = row.removedAt): MigrationEdit | null {
    const paths = Object.keys(patch);
    for (const path of paths) MigrationRow.#assertField(path);
    DocPath.assertDisjoint(paths);
    const _doc = structuredClone(row._doc);
    MigrationRow.apply(_doc, patch);
    const before: Record<string, DocSlot> = {};
    const after: Record<string, DocSlot> = {};
    for (const anchor of DocPath.anchors(row._doc, paths)) {
      const previous = DocPath.read(row._doc, anchor);
      const next = DocPath.read(_doc, anchor);
      if (DocPath.same(previous, next)) continue;
      before[anchor] = previous;
      after[anchor] = next;
    }
    if (removedAt !== row.removedAt) {
      before.$removedAt = [row.removedAt];
      after.$removedAt = [removedAt];
    }
    if (!Object.keys(after).length) return null;
    return { op: "update", write: { id: row.id, _doc, removedAt }, before, after };
  }

  /**
   * The edit that undoes a logged change, if the row still holds what the change wrote. A row already back where the
   * change found it counts as undone, unless `isNamed` says that no rollback put it there.
   */
  static undo(
    row: TransferRow | null,
    change: MigrationChange,
    isNamed: boolean,
  ): { outcome: MigrationRevertOutcome; edit?: MigrationEdit | null } {
    if (change.op === "delete")
      throw new MigrationScriptError(
        "finalDelete",
        "A rollback's own deletes are final; restore a backup to undo them",
      );
    if (change.op === "insert") {
      if (!row) return { outcome: "reverted" };
      if (!MigrationRow.#holds(row, change.after)) return { outcome: "changed" };
      const before: Record<string, DocSlot> = { $doc: [row._doc], $removedAt: [row.removedAt] };
      return {
        outcome: "reverted",
        edit: { op: "delete", write: { id: row.id, _doc: null, removedAt: null }, before, after: {} },
      };
    }
    if (!row) return { outcome: "missing" };
    if (!isNamed && MigrationRow.#holds(row, change.before)) return { outcome: "reverted" };
    if (!MigrationRow.#holds(row, change.after)) return { outcome: "changed" };
    const { $removedAt, ...docSlots } = change.before;
    const removedSlot: DocSlot | undefined = $removedAt;
    const patch = Object.fromEntries(
      Object.entries(docSlots).map(([path, slot]) => [path, slot.length ? slot[0] : undefined]),
    );
    try {
      const removedAt = removedSlot ? ((removedSlot[0] ?? null) as number | null) : undefined;
      return { outcome: "reverted", edit: MigrationRow.edit(row, patch, removedAt) };
    } catch {
      return { outcome: "changed" };
    }
  }

  /** What the edits change, as roots of `_doc` or `removedAt`. */
  static fieldsOf(edits: MigrationEdit[]): Set<string> {
    const fields = new Set<string>();
    for (const { after } of edits)
      for (const path of Object.keys(after))
        fields.add(path === "$removedAt" ? "removedAt" : (path.split(".")[0] ?? ""));
    return fields;
  }

  static apply(doc: Record<string, unknown>, patch: MigrationPatch) {
    for (const [path, value] of Object.entries(patch)) {
      MigrationRow.#assertField(path);
      if (value === undefined) DocPath.remove(doc, path);
      else DocPath.write(doc, path, value);
    }
  }

  // An empty slot holds only while its parents are still containers: one replaced since is a change of its own.
  static #holds(row: TransferRow, slots: Record<string, DocSlot>) {
    return Object.entries(slots).every(
      ([path, slot]) =>
        DocPath.same(MigrationRow.#slot(row, path), slot) &&
        (slot.length > 0 || path.startsWith("$") || DocPath.hasParent(row._doc, path)),
    );
  }

  static #slot(row: TransferRow, path: string): DocSlot {
    if (path === "$removedAt") return [row.removedAt];
    if (path === "$doc") return [row._doc];
    return DocPath.read(row._doc, path);
  }

  static #assertField(path: string) {
    const root = path.split(".")[0] ?? "";
    if (MigrationRow.baseColumns.has(root) || root.startsWith("$"))
      throw new MigrationScriptError(
        "notDocField",
        `"${path}" is not a field of _doc; remove and restore set removedAt`,
      );
  }
}
