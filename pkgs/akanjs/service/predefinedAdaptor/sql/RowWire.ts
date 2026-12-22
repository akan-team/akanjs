import { type Cls, FIELD_META, ID } from "akanjs/base";
import { defaultPlanOf, type FieldObject, FieldPlan, type FieldPlanEntry } from "akanjs/constant";
import { baseDocumentColumns, type DatabaseModel } from "akanjs/document";
import type { SqliteDocumentRow } from "./types";
import { WireField } from "./WireField";

type WireRow = Omit<SqliteDocumentRow, "_doc"> & Record<string, unknown>;
type RowPart = (row: WireRow, packed: readonly unknown[]) => string | null;

interface RowWireSql {
  /** One column holding the values at `paths` as a JSON array, a missing one as `null`. */
  packExpr: (paths: readonly string[]) => string;
  projectExpr: (path: string) => string;
}

const packedColumn = "__akan_packed";
const maxPackedPaths = 100;

/** A model's rows as the JSON text its slice list answers, without a document in between. */
export class RowWire {
  readonly columns: string;
  readonly #parts: readonly RowPart[];
  constructor(columns: string, parts: readonly RowPart[]) {
    this.columns = columns;
    this.#parts = parts;
  }

  /** `null` when any field of `light` is one only the document path can answer. */
  static of(database: DatabaseModel, light: Cls, sql: RowWireSql): RowWire | null {
    const fieldObj = (light as { [FIELD_META]?: FieldObject })[FIELD_META];
    if (!fieldObj) return null;
    const docPlan = FieldPlan.of(database.doc);
    const defaults = defaultPlanOf(database.doc[FIELD_META], "read");
    const packed: string[] = [];
    const alone: string[] = [];
    const parts: RowPart[] = [];
    for (const entry of FieldPlan.of({ [FIELD_META]: fieldObj }).entries) {
      const { key } = entry;
      const stored = docPlan.entryOf(key);
      if (!stored || !RowWire.#agree(entry, stored)) return null;
      const field = WireField.of(entry, defaults);
      if (!field) return null;
      if (baseDocumentColumns.has(key)) {
        if (!RowWire.#isBase(entry)) return null;
        parts.push(key === "id" ? (row) => field.text(row.id) : RowWire.#timePart(key, field));
      } else if (field.masked) parts.push(() => field.text(null));
      else if (field.onNull !== null && field.onMissing !== field.onNull) {
        const column = `__akan_projection_${alone.length}`;
        alone.push(`${sql.projectExpr(key)} AS "${column}"`);
        parts.push((row) => {
          const raw = row[column];
          return field.text(typeof raw === "string" ? (JSON.parse(raw) as unknown) : undefined);
        });
      } else {
        const idx = packed.push(key) - 1;
        parts.push((_row, values) => field.text(values[idx] ?? undefined));
      }
    }
    if (packed.length > maxPackedPaths) return null;
    const base = [...baseDocumentColumns].map((column) => `"${column}"`);
    const packs = packed.length ? [`${sql.packExpr(packed)} AS "${packedColumn}"`] : [];
    return new RowWire([...base, ...packs, ...alone].join(", "), parts);
  }

  /** `null` when a row holds what the declared fields do not explain, which the document path answers or refuses. */
  textOf(rows: readonly WireRow[]): string | null {
    const parts = this.#parts;
    let text = "[";
    for (let at = 0; at < rows.length; at++) {
      const row = rows[at];
      const source = row[packedColumn];
      const packed = typeof source === "string" ? (JSON.parse(source) as unknown[]) : [];
      text += at ? ",{" : "{";
      for (let idx = 0; idx < parts.length; idx++) {
        const part = parts[idx](row, packed);
        if (part === null) return null;
        text += idx ? `,${part}` : part;
      }
      text += "}";
    }
    return `${text}]`;
  }

  static #timePart(key: string, field: WireField): RowPart {
    return (row) => {
      const at = row[key];
      return field.text(key === "removedAt" && !at ? null : at);
    };
  }

  //? A row is decoded by the document's declaration and answered by the light model's, which may restate a field.
  static #agree({ field, kind, isMap, arrDepth, of }: FieldPlanEntry, stored: FieldPlanEntry) {
    return (
      field === stored.field ||
      (field.modelRef === stored.field.modelRef &&
        kind === stored.kind &&
        isMap === stored.isMap &&
        arrDepth === stored.arrDepth &&
        of === stored.of &&
        field.nullable === stored.field.nullable &&
        field.default === stored.field.default)
    );
  }

  static #isBase({ key, kind, primitive, arrDepth, field }: FieldPlanEntry) {
    const declared = primitive as unknown;
    return (
      kind === "value" &&
      !arrDepth &&
      field.nullable === (key === "removedAt") &&
      declared === (key === "id" ? ID : Date)
    );
  }
}
