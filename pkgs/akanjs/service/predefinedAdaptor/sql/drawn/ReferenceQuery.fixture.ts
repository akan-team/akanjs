import type { DrawnCondition, DrawnFields, DrawnQuery, DrawnSort, Plain } from "./drawnCase.fixture";
import { DrawnPaths } from "./DrawnPaths.fixture";
import { type ReferenceRow, ReferenceValues } from "./ReferenceValues.fixture";

/** `null` for a comparison with a value that is not there: neither it nor its `q.not` holds. */
type Verdict = boolean | null;

const foldAscii = (text: string) => text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
const wordsOf = (text: string) => text.toLowerCase().match(/[a-z0-9]+/g) ?? [];

/** What a query means, told by the docs of querying and nothing else. */
export class ReferenceQuery {
  readonly #fields: DrawnFields;

  constructor(fields: DrawnFields) {
    this.#fields = fields;
  }

  matches(query: DrawnQuery, row: ReferenceRow) {
    return this.#judge(query, row) === true;
  }

  /** Whether `purge` refuses it: a query empty in its shape, whatever its conditions would find. */
  isEmpty(query: DrawnQuery): boolean {
    if ("all" in query) return query.all.every((each) => this.isEmpty(each));
    if ("any" in query) return !query.any.length || query.any.some((each) => this.isEmpty(each));
    return "where" in query && !query.where.length;
  }

  /** Whether a removal refuses it: `q.ne()` of one value holds for each list, those with that value too. */
  sparesNone(query: DrawnQuery, isNegated = false): boolean {
    if ("all" in query) return query.all.some((each) => this.sparesNone(each, isNegated));
    if ("any" in query) return query.any.some((each) => this.sparesNone(each, isNegated));
    if ("not" in query) return this.sparesNone(query.not, !isNegated);
    if (!("where" in query)) return false;
    return query.where.some(({ path, op, value = null }) => {
      const isOne = value !== null && !Array.isArray(value) && DrawnPaths.fieldOf(path, this.#fields)?.many === "list";
      return !!isOne && op === (isNegated ? "eq" : "ne");
    });
  }

  inOrder(rows: ReferenceRow[], sort: DrawnSort | undefined) {
    const keys: DrawnSort = sort?.length ? [...sort] : [["createdAt", -1]];
    if (!keys.some(([path]) => path === "id")) keys.push(["id", keys.at(-1)?.[1] ?? 1]);
    return [...rows].sort((one, other) => {
      for (const [path, direction] of keys) {
        const order = ReferenceValues.compare(
          ReferenceValues.at(one, path, this.#fields),
          ReferenceValues.at(other, path, this.#fields),
        );
        if (order) return order * direction;
      }
      return 0;
    });
  }

  #judge(query: DrawnQuery, row: ReferenceRow): Verdict {
    if ("all" in query) return ReferenceQuery.#every(query.all.map((each) => this.#judge(each, row)));
    if ("where" in query) return ReferenceQuery.#every(query.where.map((each) => this.#judgeCondition(each, row)));
    if ("not" in query) return ReferenceQuery.#opposite(this.#judge(query.not, row));
    if ("search" in query) return this.#isFound(query.search, !!query.prefix, row);
    return ReferenceQuery.#opposite(
      ReferenceQuery.#every(query.any.map((each) => ReferenceQuery.#opposite(this.#judge(each, row)))),
    );
  }

  static #opposite(verdict: Verdict): Verdict {
    return verdict === null ? null : !verdict;
  }

  static #every(verdicts: Verdict[]): Verdict {
    if (verdicts.includes(false)) return false;
    return verdicts.includes(null) ? null : true;
  }

  #judgeCondition({ path, op, value = null }: DrawnCondition, row: ReferenceRow): Verdict {
    const stored = ReferenceValues.at(row, path, this.#fields);
    const isThere = stored !== undefined && stored !== null;
    if (op === "exists") return stored !== undefined;
    if (op === "missing") return stored === undefined;
    if (op === "empty") return !isThere;
    if (value === null && (op === "is" || op === "eq")) return !isThere;
    if (value === null && op === "ne") return isThere;
    const operands = Array.isArray(value) ? value.filter((each) => each !== null) : [];
    if (op === "oneOf" && !operands.length) return false;
    if (op === "notOneOf" && !operands.length) return true;
    const isWhole = op === "eq" || op === "ne" || (op === "is" && Array.isArray(value));
    if (DrawnPaths.fieldOf(path, this.#fields)?.many === "list" && !isWhole)
      return ReferenceQuery.#judgeList(op, value, operands, Array.isArray(stored) ? stored : []);
    return isThere ? ReferenceQuery.#judgeValue(op, value, operands, stored) : null;
  }

  /**
   * Whether a list holds a value, which a value alone and `q.oneOf` ask too; `q.eq` compares the whole list, so one
   * value never equals it. A list that is not there holds nothing, which is an answer: `q.not` of it holds.
   */
  static #judgeList(op: DrawnCondition["op"], value: Plain, operands: Plain[], stored: Plain[]): Verdict {
    const has = (one: Plain) => stored.some((item) => ReferenceValues.isSame(item, one));
    if (op === "has" && Array.isArray(value)) return value.every(has);
    if (op === "oneOf") return operands.some(has);
    if (op === "notOneOf") return !operands.some(has);
    return has(value);
  }

  static #judgeValue(op: DrawnCondition["op"], value: Plain, operands: Plain[], stored: Plain): Verdict {
    const isIt = (one: Plain) => ReferenceValues.isSame(stored, one);
    const against = (one: Plain) => ReferenceValues.compare(stored, one);
    if (op === "is" || op === "eq") return isIt(value);
    if (op === "ne") return !isIt(value);
    if (op === "oneOf") return operands.some(isIt);
    if (op === "notOneOf") return !operands.some(isIt);
    if (op === "gt") return against(value) > 0;
    if (op === "gte") return against(value) >= 0;
    if (op === "lt") return against(value) < 0;
    if (op === "lte") return against(value) <= 0;
    if (op === "between") return against(operands[0] ?? null) >= 0 && against(operands[1] ?? null) <= 0;
    if (op === "contains") return foldAscii(String(stored)).includes(foldAscii(String(value)));
    throw new Error(`The reference has no meaning for ${op} on a single value`);
  }

  /** Each word is one of a field with a role; the last may be the beginning of one. */
  #isFound(text: string, isPrefix: boolean, row: ReferenceRow): Verdict {
    const asked = wordsOf(text);
    const held = Object.entries(this.#fields).flatMap(([name, field]) =>
      field.text ? [row.doc[name] ?? []].flat().flatMap((each) => wordsOf(String(each))) : [],
    );
    return (
      asked.length > 0 &&
      asked.every((word, idx) =>
        held.some((each) => each === word || (isPrefix && idx === asked.length - 1 && each.startsWith(word))),
      )
    );
  }
}
