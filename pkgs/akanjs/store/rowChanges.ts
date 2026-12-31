import { DataList } from "akanjs/base";
import type { BaseObject } from "akanjs/constant";

interface RowChange {
  at: number;
  /** The row as it was saved; `null` once it was removed. */
  row: BaseObject | null;
  /** The server's answer to one's own write, which may come after the event of a later one. */
  isAnswer: boolean;
}

interface ChangeLog {
  at: number;
  isKept: boolean;
  rows: Map<string, Map<string, RowChange>>;
}

declare global {
  var __AKAN_ROW_CHANGES__: ChangeLog | undefined;
}

/** Whether the row held was written later; a copy that lost its dates, as a spread makes one, is taken as it is. */
export const isLater = ({ updatedAt: heldAt }: BaseObject, { updatedAt }: BaseObject) =>
  Number(updatedAt) > 0 && Number(heldAt) > Number(updatedAt);

//* The rows this app saved or removed, for a page left behind: what it goes on showing is no longer in the store.
export class RowChanges {
  static readonly #most = 200;
  //? On globalThis: the store writes it, and two client bundles can each carry their own copy of this module.
  static get #log(): ChangeLog {
    globalThis.__AKAN_ROW_CHANGES__ ??= { at: 0, isKept: false, rows: new Map() };
    return globalThis.__AKAN_ROW_CHANGES__;
  }

  /** From here on: `patched` brings what changed after it. No change is held until something asks for one. */
  static mark(): number {
    RowChanges.#log.isKept = true;
    return RowChanges.#log.at;
  }

  static saved(refName: string, rows: BaseObject[], isAnswer: boolean) {
    if (process.env.AKAN_PUBLIC_RENDER_ENV !== "csr") return;
    for (const row of rows) RowChanges.#note(refName, row.id, { row, isAnswer });
  }

  static removed(refName: string, id: string) {
    if (process.env.AKAN_PUBLIC_RENDER_ENV === "csr") RowChanges.#note(refName, id, { row: null, isAnswer: false });
  }

  /** The list with what changed after `mark`, and the very same one where that is nothing of it. */
  static patched(refName: string, list: DataList<BaseObject>, mark: number): DataList<BaseObject> {
    let patched = list;
    for (const [id, { at, row, isAnswer }] of RowChanges.#log.rows.get(refName) ?? []) {
      const held = at > mark ? list.get(id) : undefined;
      if (!held || (row && isAnswer && isLater(held, row))) continue;
      if (patched === list) patched = new DataList(list);
      if (row) patched.set(row);
      else patched.delete(id);
    }
    return patched;
  }

  static #note(refName: string, id: string, change: Omit<RowChange, "at">) {
    const log = RowChanges.#log;
    if (!log.isKept) return;
    const rows = log.rows.get(refName) ?? new Map<string, RowChange>();
    log.rows.set(refName, rows);
    const held = rows.get(id);
    if (held && change.isAnswer && change.row && (!held.row || isLater(held.row, change.row))) return;
    log.at += 1;
    rows.delete(id);
    rows.set(id, { ...change, at: log.at });
    for (const oldest of rows.keys()) {
      if (rows.size <= RowChanges.#most) break;
      rows.delete(oldest);
    }
  }
}
