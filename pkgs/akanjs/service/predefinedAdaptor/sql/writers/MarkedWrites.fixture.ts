import type { DrawnChange, DrawnCondition, PlainObject } from "../drawn/drawnCase.fixture";
import { ReferenceQuery } from "../drawn/ReferenceQuery.fixture";
import { ReferenceTable } from "../drawn/ReferenceTable.fixture";
import { ReferenceUpdate } from "../drawn/ReferenceUpdate.fixture";
import type { ReferenceRow } from "../drawn/ReferenceValues.fixture";
import { type MarkedUpsert, writerFields } from "./writersCase.fixture";
import type { MarkedWrite } from "./WritersLedger.fixture";

const query = new ReferenceQuery(writerFields);
const updating = new ReferenceUpdate(writerFields, false);

const notThere = "a row that was not there was written";
const notMatching = "a row was written though the condition did not hold for it";
const alreadyThere = "a row was made that was there";

/** What each write that leaves its mark makes of the row as the mark before left it. */
export class MarkedWrites {
  static marking(mark: string): DrawnChange {
    return { path: "marks", op: "push", value: mark };
  }

  static updating(where: DrawnCondition[], changes: DrawnChange[], mark: string): MarkedWrite["made"] {
    return (row) => {
      if (!row) return notThere;
      if (!query.matches({ where }, row)) return notMatching;
      return updating.updated(row, [...changes, MarkedWrites.marking(mark)], 0);
    };
  }

  static changing(changes: DrawnChange[], mark: string): MarkedWrite["made"] {
    return MarkedWrites.updating([], [...changes, { path: "level", op: "inc", value: 1 }], mark);
  }

  static creating(id: string, doc: PlainObject): MarkedWrite["made"] {
    return (row) => (row ? alreadyThere : MarkedWrites.#inserted((table) => table.create([{ id, doc }], 0)));
  }

  static upserting(board: string, { by, value, changes }: MarkedUpsert, mark: string): MarkedWrite["made"] {
    const where: DrawnCondition[] = [
      { path: "board", op: "is", value: board },
      { path: by, op: "is", value },
    ];
    const update = MarkedWrites.updating(where, changes, mark);
    return (row) => {
      if (row) return update(row);
      const all = [...changes, MarkedWrites.marking(mark)];
      return MarkedWrites.#inserted((table) => table.updateOne({ where }, all, 0, { upsert: true }, "made"));
    };
  }

  static #inserted(insert: (table: ReferenceTable) => unknown): ReferenceRow {
    const table = new ReferenceTable({ fields: writerFields, indexes: [], sorts: [], insight: [], steps: [] });
    insert(table);
    return table.rows()[0];
  }
}
