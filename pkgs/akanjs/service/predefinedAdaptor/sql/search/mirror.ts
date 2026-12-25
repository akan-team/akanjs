import { FIELD_META } from "akanjs/base";
import { type ConstantField, type ConstantModel, type FieldObject, textFieldRoles } from "akanjs/constant";
import type { DatabaseModel } from "akanjs/document";
import { quoteIdent } from "../values";
import { DOC_TABLE, type SearchColumns } from "./types";

export interface MirrorSegment {
  name: string;
  arrDepth: number;
}

/** The `search_doc` row both engines keep, and the parts of the SQL that fills it which read alike in both. */
export class SearchMirror {
  // unicode61 splits on every non-alphanumeric, fragmenting a `key_value` holding an email or path; only what ids and
  // enum values contain is folded, as each costs another nested `replace`.
  static readonly #slugSeparators = [" ", "-", ".", "/", ":", "@", ",", "+", "#", "(", ")", "'"];

  // A Korean noun is written with its particle attached (회의에서, 회의를), so held whole it would miss most of its uses.
  static takesEnding(term: string) {
    return /[가-힣][^\p{L}\p{N}]*$/u.test(term);
  }

  static sqlString(value: string) {
    return value.replaceAll("'", "''");
  }

  static #slug(value: string) {
    return SearchMirror.#slugSeparators.reduce(
      (expression, separator) => `replace(${expression}, '${SearchMirror.sqlString(separator)}', '_')`,
      `lower(COALESCE(${value}, ''))`,
    );
  }

  // `NULLIF` drops the pair when the value is empty, so an unset field contributes no bare `key_` token.
  static filterToken(path: string, value: string) {
    const key = SearchMirror.sqlString(path.split(".").join("_"));
    return `NULLIF('${key}_' || ${SearchMirror.#slug(value)}, '${key}_')`;
  }

  static #names(columns: SearchColumns) {
    return columns.scope === undefined ? textFieldRoles : ([...textFieldRoles, "scope"] as const);
  }

  static docColumns(columns: SearchColumns) {
    return SearchMirror.#names(columns).map(quoteIdent).join(", ");
  }

  static columnList(columns: SearchColumns) {
    return SearchMirror.#names(columns)
      .map((name) => columns[name])
      .join(", ");
  }

  static upsertTail(columns: SearchColumns) {
    const set = SearchMirror.#names(columns).map((name) => `${quoteIdent(name)} = excluded.${quoteIdent(name)}`);
    return `ON CONFLICT("ref", "refId") DO UPDATE SET ${set.join(", ")}`;
  }

  /** Whether the mirror's row reads other than the one an upsert brings; none of its columns is ever NULL. */
  static outdated(columns: SearchColumns) {
    const held = (name: string) => `${quoteIdent(DOC_TABLE)}.${quoteIdent(name)}`;
    return SearchMirror.#names(columns)
      .map((name) => `${held(name)} <> excluded.${quoteIdent(name)}`)
      .join(" OR ");
  }

  static changed(next: SearchColumns, prev: SearchColumns) {
    return SearchMirror.#names(next)
      .map((name) => `${next[name]} IS NOT ${prev[name]}`)
      .join(" OR ");
  }

  /** The declared field behind each segment of a text path, or null when the model does not declare it. */
  static segments(fields: FieldObject, path: string): MirrorSegment[] | null {
    const segments: MirrorSegment[] = [];
    let current: FieldObject | undefined = fields;
    for (const name of path.split(".")) {
      const field: ConstantField | undefined = current?.[name];
      if (!field) return null;
      segments.push({ name, arrDepth: field.arrDepth });
      current = field.modelRef[FIELD_META] as unknown as FieldObject | undefined;
    }
    return segments;
  }

  /** Joins one expression per declared path into a column per role; null when the model declares no role at all. */
  static columns(
    constant: ConstantModel,
    database: DatabaseModel,
    expression: (segments: MirrorSegment[], path: string, role: string) => string,
  ): SearchColumns | null {
    const paths = constant.full.text;
    const fields = database.doc[FIELD_META];
    if (!paths || !fields) return null;
    const columns = {} as SearchColumns;
    let declared = false;
    for (const role of textFieldRoles) {
      const rolePaths = [...paths[role], ...paths.children[role]];
      const parts = rolePaths.flatMap((path) => {
        const segments = SearchMirror.segments(fields, path);
        return segments ? [expression(segments, path, role)] : [];
      });
      if (parts.length) declared = true;
      columns[role] = parts.length ? `TRIM(${parts.join(` || ' ' || `)})` : `''`;
    }
    return declared ? columns : null;
  }
}
