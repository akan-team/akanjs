import {
  createDocumentQueryHelper,
  createDocumentUpdateHelper,
  type DocumentQuery,
  type DocumentUpdate,
} from "akanjs/document";
import type { DrawnChange, DrawnCondition, DrawnField, DrawnFields, DrawnQuery, Plain } from "./drawnCase.fixture";
import { DrawnModel } from "./DrawnModel.fixture";
import { DrawnPaths } from "./DrawnPaths.fixture";

const q = createDocumentQueryHelper();
const u = createDocumentUpdateHelper();
const flags = new Set(["exists", "missing", "empty"]);
const listOperators = new Set(["oneOf", "notOneOf", "between"]);

/** A drawn query and update as an app writes them, with `q` and the update's helpers. */
export class DrawnQueries {
  static of(query: DrawnQuery, fields: DrawnFields): DocumentQuery {
    if ("all" in query) return q.all(...query.all.map((each) => DrawnQueries.of(each, fields)));
    if ("any" in query) return q.any(...query.any.map((each) => DrawnQueries.of(each, fields)));
    if ("not" in query) return q.not(DrawnQueries.of(query.not, fields));
    if ("search" in query) return q.search(query.search, query.prefix ? { prefix: true } : {});
    return DrawnQueries.objectOf(query.where, fields);
  }

  static objectOf(conditions: DrawnCondition[], fields: DrawnFields): DocumentQuery {
    const query: Record<string, unknown> = {};
    for (const condition of conditions) {
      const { path, short } = condition;
      const [first, next] = [query[path], DrawnQueries.#conditionOf(condition, fields)];
      if (first && !short) throw new Error(`A drawn query names ${path} twice, and one object holds a path once`);
      query[path] = first ? { ...first, ...(next as object) } : next;
    }
    return query as DocumentQuery;
  }

  static #conditionOf({ path, op, value = null, short }: DrawnCondition, fields: DrawnFields): unknown {
    if (flags.has(op)) return short ? { [op]: true } : q[op as "exists"](path)[path];
    const field = DrawnPaths.fieldOf(path, fields);
    const given = DrawnQueries.#operandOf(op, value, field);
    if (op === "is") return given;
    if (short) return { [op]: given };
    if (op === "between") return q.between(...(given as [unknown, unknown]));
    return q[op as "eq"](given);
  }

  static #operandOf(op: string, value: Plain, field: DrawnField | undefined): unknown {
    if (field && listOperators.has(op) && Array.isArray(value)) {
      const each = field.many === "list" ? { ...field, many: undefined } : field;
      return value.map((item) => DrawnModel.given(item, each));
    }
    return DrawnModel.given(value, field);
  }

  static updateOf(update: DrawnChange[], fields: DrawnFields): DocumentUpdate {
    return Object.fromEntries(
      update.map(({ path, op, value = null }) => {
        const given = DrawnModel.given(value, DrawnPaths.fieldOf(path, fields));
        if (op === "is") return [path, given];
        if (op === "unset") return [path, u.unset()];
        return [path, u[op as "set"](given)];
      }),
    ) as DocumentUpdate;
  }
}
