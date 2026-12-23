import type { Cls } from "akanjs/base";
import { FieldPlan } from "akanjs/constant";
import type { DatabaseModel } from "akanjs/document";
import { RowWire } from "./RowWire";
import type { SqlDialect } from "./types";

interface WireSlot {
  generation: number;
  wire: RowWire | null;
  rest: number;
}

/** The `RowWire` of each light model a store has answered with. */
export class RowWires {
  //? A row the wire could not write costs a second read, so a table still holding such rows is left alone this long.
  static readonly restingLists = 100;
  readonly #database: DatabaseModel;
  readonly #dialect: SqlDialect;
  readonly #inherits: (key: string) => boolean;
  readonly #slots = new WeakMap<Cls, WireSlot>();
  constructor(database: DatabaseModel, dialect: SqlDialect, inherits: (key: string) => boolean) {
    this.#database = database;
    this.#dialect = dialect;
    this.#inherits = inherits;
  }

  take(light: Cls): RowWire | null {
    const slot = this.#slotOf(light);
    if (!slot.rest) return slot.wire;
    slot.rest -= 1;
    return null;
  }

  rest(light: Cls) {
    this.#slotOf(light).rest = RowWires.restingLists;
  }

  #slotOf(light: Cls): WireSlot {
    const { generation } = FieldPlan;
    const found = this.#slots.get(light);
    if (found?.generation === generation) return found;
    const slot = { generation, wire: this.#build(light), rest: 0 };
    this.#slots.set(light, slot);
    return slot;
  }

  #build(light: Cls): RowWire | null {
    const dialect = this.#dialect;
    const plan = FieldPlan.find(light);
    if (!dialect.packExpr || !plan) return null;
    //? A getter or a setter on the document class would answer, or take, a value the stored row does not show.
    if (plan.entries.some(({ key }) => this.#inherits(key))) return null;
    return RowWire.of(this.#database, light, {
      packExpr: (paths) => dialect.packExpr?.(paths) ?? "NULL",
      projectExpr: (path) => dialect.projectExpr(path),
    });
  }
}
