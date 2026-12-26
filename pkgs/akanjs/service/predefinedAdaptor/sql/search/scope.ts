import { ID } from "akanjs/base";
import type { FieldObject } from "akanjs/constant";
import {
  baseDocumentColumns,
  type DocumentIndexDescriptor,
  type DocumentQuery,
  isDocumentQueryNode,
  operatorShorthandOf,
} from "akanjs/document";
import { FilterParts } from "../FilterParts";

/** Fields whose rows a search reads apart from the rest of the index, and what a query asks of them. */
export class SearchScope {
  static readonly maxLength = 100;

  /** An id or a plain string leading an index that several rows of one value share. */
  static pathsOf(fields: FieldObject, indexes: readonly DocumentIndexDescriptor[]): string[] {
    const paths = indexes.flatMap(({ fields: keys, unique }) => {
      const [lead, ...rest] = Object.keys(keys).filter((path) => !baseDocumentColumns.has(path));
      if (!lead || (unique && !rest.length) || !Object.hasOwn(fields, lead)) return [];
      const { fieldType, isArray, isMap, isClass, isScalar, modelRef, enum: isEnum } = fields[lead].getProps();
      if (fieldType !== "property" || isArray || isMap || isEnum) return [];
      return (isClass ? !isScalar : [String, ID].includes(modelRef as never)) ? [lead] : [];
    });
    return [...new Set(paths)].sort();
  }

  /** Each path the query holds to a few values at an AND position; every row it can match has one of each. */
  static valuesOf(query: DocumentQuery | undefined, paths: readonly string[]): string[][] {
    if (!query || !paths.length) return [];
    if (isDocumentQueryNode(query))
      return query.kind === "all" ? query.queries.flatMap((sub) => SearchScope.valuesOf(sub, paths)) : [];
    return paths.flatMap((path) => {
      const values = Object.hasOwn(query, path) ? SearchScope.#listed(query[path]) : null;
      return values?.length && values.every(SearchScope.#isScopable) ? [[...new Set(values as string[])]] : [];
    });
  }

  /** Whether the query asks for one text, live rows and values of `paths`, and for nothing else. */
  static isAll(query: DocumentQuery | undefined, paths: readonly string[]) {
    let searches = 0;
    return (
      FilterParts.of(query ?? {}).every((part) => {
        if (isDocumentQueryNode(part.query)) return part.query.kind === "search" && ++searches === 1;
        if ("path" in part && part.path === "removedAt") return FilterParts.isMet(part, []);
        return SearchScope.valuesOf(part.query, paths).length > 0;
      }) && searches === 1
    );
  }

  static #listed(value: unknown): unknown[] | null {
    if (isDocumentQueryNode(value)) {
      if (value.kind !== "op") return null;
      if (value.op === "eq") return [value.value];
      return value.op === "oneOf" && Array.isArray(value.value) ? value.value : null;
    }
    const shorthand = operatorShorthandOf(value);
    if (!shorthand) return [value];
    for (const node of shorthand) {
      const values = SearchScope.#listed(node);
      if (values) return values;
    }
    return null;
  }

  static #isScopable(value: unknown) {
    return typeof value === "string" && !value.includes("\0") && [...value].length <= SearchScope.maxLength;
  }
}
