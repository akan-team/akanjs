import type { FieldPlan, FieldPlanEntry } from "akanjs/constant";
import { baseDocumentColumns } from "akanjs/document";
import type { ProjectedSqliteDocumentRow, SqlDialect } from "./types";
import { quoteIdent } from "./values";

interface ProjectedField {
  field: string;
  /** Undefined for a path into a field, which no declared field stands for by itself. */
  entry: FieldPlanEntry | undefined;
}

export interface ProjectedColumnsOptions {
  fields: string[];
  plan: FieldPlan;
  dialect: SqlDialect;
  projectExpr: (field: string) => string;
  /** The fields a read of every other one leaves out; null for a read that names what it wants. */
  leftOut?: string[] | null;
}

/** The columns a read of some of the fields selects, and what each row of them holds. */
export class ProjectedColumns {
  //? SQLite takes 127 arguments in one call.
  static readonly #maxLeftOut = 100;
  static readonly #restAlias = "__akan_rest";
  readonly fields: string[];
  readonly sql: string;
  /** The fields the row holds as JSON, in the order `valuesOf` answers them. */
  readonly stored: readonly ProjectedField[];
  readonly #dialect: SqlDialect;
  readonly #isRest: boolean;

  constructor({ fields, plan, dialect, projectExpr, leftOut = null }: ProjectedColumnsOptions) {
    this.fields = fields;
    this.stored = fields
      .filter((field) => !baseDocumentColumns.has(field))
      .map((field) => ({ field, entry: plan.entryOf(field) }));
    this.#dialect = dialect;
    this.#isRest = !!leftOut && leftOut.length <= ProjectedColumns.#maxLeftOut;
    const json =
      leftOut && this.#isRest
        ? [`${dialect.docWithout(leftOut)} AS ${quoteIdent(ProjectedColumns.#restAlias)}`]
        : this.stored.map(({ field }, idx) => `${projectExpr(field)} AS ${quoteIdent(ProjectedColumns.#aliasOf(idx))}`);
    this.sql = [...[...baseDocumentColumns].map((column) => quoteIdent(column)), ...json].join(", ");
  }

  static #aliasOf(idx: number) {
    return `__akan_projection_${idx}`;
  }

  /** What the row holds for each field of `stored`: undefined for a key it lacks, null for a stored null. */
  valuesOf(row: ProjectedSqliteDocumentRow): unknown[] {
    if (!this.#isRest)
      //? Both drivers hand a key the document lacks over as SQL NULL, and a stored JSON null as the text `null`.
      return this.stored.map((_, idx) => {
        const raw = row[ProjectedColumns.#aliasOf(idx)];
        return raw === null ? undefined : this.#dialect.decodeProjected(raw);
      });
    const rest = this.#dialect.decodeProjected(row[ProjectedColumns.#restAlias]) as Record<string, unknown>;
    return this.stored.map(({ field }) => (Object.hasOwn(rest, field) ? rest[field] : undefined));
  }
}
