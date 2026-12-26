import type { DrawnChange, DrawnFields, DrawnQuery, Plain, PlainObject } from "./drawnCase.fixture";
import { DrawnPaths } from "./DrawnPaths.fixture";
import { isObject, type ReferenceRow, ReferenceValues } from "./ReferenceValues.fixture";

/** What a query-level write leaves in a row, each operator told by the docs of writing. */
export class ReferenceUpdate {
  readonly #fields: DrawnFields;
  readonly #isInsert: boolean;

  constructor(fields: DrawnFields, isInsert: boolean) {
    this.#fields = fields;
    this.#isInsert = isInsert;
  }

  updated(row: ReferenceRow, changes: DrawnChange[], updatedAt: number): ReferenceRow {
    const columns = changes.filter(({ path }) => ReferenceValues.columns.has(path));
    return {
      ...row,
      updatedAt,
      ...Object.fromEntries(columns.map(({ path, value = null }) => [path, value])),
      doc: this.applied(
        row.doc,
        changes.filter((change) => !columns.includes(change)),
      ),
    };
  }

  applied(doc: PlainObject, changes: DrawnChange[]): PlainObject {
    const next = structuredClone(doc);
    for (const change of changes) this.#apply(next, change);
    return next;
  }

  #apply(doc: PlainObject, { path, op, value = null }: DrawnChange) {
    if (op === "setOnInsert" && !this.#isInsert) return;
    const keys = DrawnPaths.keysOf(path, this.#fields);
    const takesAway = op === "unset" || op === "pull";
    const holder = ReferenceUpdate.#holderOf(doc, keys.slice(0, -1), !takesAway);
    const [last = ""] = keys.slice(-1);
    //? An insert creates its row after this, so a list there is nothing to pull from is written as its default.
    if (!holder || (op === "pull" && this.#isInsert && !Object.hasOwn(holder, last))) return;
    const stored = (Object.hasOwn(holder, last) ? holder[last] : null) ?? null;
    if (op === "unset") delete holder[last];
    else holder[last] = ReferenceUpdate.#result(op, stored, value);
  }

  static #result(op: DrawnChange["op"], stored: Plain, value: Plain): Plain {
    const list = Array.isArray(stored) ? stored : [];
    const isHeld = list.some((item) => ReferenceValues.isSame(item, value));
    if (op === "inc") return Number(stored ?? 0) + Number(value);
    if (op === "mul") return Number(stored ?? 0) * Number(value);
    if (op === "min") return stored === null || Number(value) < Number(stored) ? value : stored;
    if (op === "max") return stored === null || Number(value) > Number(stored) ? value : stored;
    if (op === "push") return [...list, value];
    if (op === "addToSet") return isHeld ? list : [...list, value];
    if (op === "pull") return list.filter((item) => !ReferenceValues.isSame(item, value));
    return value;
  }

  /** The object a path ends in; what is missing on the way is made for a write that puts something there. */
  static #holderOf(doc: PlainObject, above: string[], isMade: boolean): PlainObject | null {
    let holder = doc;
    for (const key of above) {
      const held = Object.hasOwn(holder, key) ? holder[key] : null;
      if (isObject(held)) holder = held;
      else if (!isMade) return null;
      else {
        const made: PlainObject = {};
        holder[key] = made;
        holder = made;
      }
    }
    return holder;
  }

  static compared(query: DrawnQuery, fields: DrawnFields): PlainObject {
    const doc: PlainObject = {};
    const collect = (each: DrawnQuery) => {
      if ("all" in each) for (const inner of each.all) collect(inner);
      if (!("where" in each)) return;
      for (const { path, op, value = null } of each.where) {
        if (op !== "is" && op !== "eq") continue;
        const keys = DrawnPaths.keysOf(path, fields);
        const holder = ReferenceUpdate.#holderOf(doc, keys.slice(0, -1), true);
        const isElement = DrawnPaths.fieldOf(path, fields)?.many === "list" && value !== null && !Array.isArray(value);
        if (holder) holder[keys.at(-1) ?? ""] = isElement ? [value] : value;
      }
    };
    collect(query);
    return doc;
  }
}
