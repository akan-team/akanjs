import { baseDocumentColumns } from "akanjs/document";

export interface IndexAdvice {
  readonly fields: readonly string[];
  /** The `schema.index(...)` call, holding field names only. */
  readonly line: string;
}

type TermKind = "eq" | "in" | "range";

interface Term {
  path: string;
  kind: TermKind;
}

const SQLITE_FIELD = /^json_extract\("_doc", '\$\.([\w.]+)'\)/;
const POSTGRES_FIELD =
  /^(?:\(\("_doc" #>> '\{([\w,]+)\}'\) COLLATE "C"\)|NULLIF\(\("_doc" #> '\{([\w,]+)\}'\), 'null'::jsonb\))/;
const COLUMN = /^"(\w+)"/;
const OPERATORS: [TermKind, RegExp][] = [
  ["eq", /^ (?:= \?(?:::text::jsonb)?|IS NULL)$/],
  ["range", /^ (?:>=|<=|>|<) \?(?:::text::jsonb)?$/],
  ["in", /^ (?:IN \([^()]*\)|= ANY\(\?::\w+\[\]\))$/],
];
const DIRECTION = /^ (ASC|DESC)(?: NULLS (?:FIRST|LAST))?$/;
const LIVE_TERM = /^\+?"removedAt" IS NULL$/;
const SQLITE_WALK = /^SEARCH (?:TABLE )?"?([^"\s]+)"? USING (?:COVERING )?INDEX (\S+) \(removedAt=\?\)$/;
const POSTGRES_WALK = /^\s*(?:->\s+)?Index Cond: \("removedAt" IS NULL\)$/;
const POSTGRES_INDEX = /\b(?:using|Index Scan on) "?([^"\s]+)"?/;
const POSTGRES_FILTER = /^\s*Filter: /;
//? How `ListRace` asks whether a page fills early on the walk along its sort.
const WALK_AHEAD = /^SELECT 1 FROM \((SELECT .+) LIMIT \d+\) AS "walk" WHERE /;

export class FilterWalk {
  readonly #sql: string;
  readonly #declares: (path: string) => boolean;
  readonly #isIndexed: (path: string) => boolean;

  constructor(sql: string, declares: (path: string) => boolean, isIndexed: (path: string) => boolean = () => false) {
    this.#sql = sql;
    this.#declares = declares;
    this.#isIndexed = isIndexed;
  }

  /** True when the only thing the index narrows is `removedAt`, so every live row is read, `partial` ones aside. */
  static walks(plan: readonly string[], table: string, partial: ReadonlySet<string> = new Set()) {
    for (const line of plan) {
      const [, walked, index] = SQLITE_WALK.exec(line) ?? [];
      if (walked === table && !partial.has(index)) return true;
    }
    if (plan.some((line) => partial.has(POSTGRES_INDEX.exec(line)?.[1] ?? ""))) return false;
    const onTable = new RegExp(String.raw`\bon "?${table}"?(?:\s|$)`);
    return (
      plan.some((line) => POSTGRES_WALK.test(line)) &&
      plan.some((line) => POSTGRES_FILTER.test(line)) &&
      plan.some((line) => onTable.test(line))
    );
  }

  advice(): IndexAdvice | null {
    const where = this.#clause("WHERE", ["ORDER BY", "LIMIT", "OFFSET", "RETURNING"]);
    if (!where) return null;
    const terms: Term[] = [];
    for (const leaf of FilterWalk.#conjuncts(where)) {
      const term = this.#termOf(leaf);
      if (term?.path === "id") return null;
      if (term) terms.push(term);
    }
    const sort = this.#sort();
    //? SQLite reads an ordered `IN` list through the sort's index instead, so such a term earns no line there.
    const equal = terms.filter(({ kind }) => kind === "eq" || (kind === "in" && !sort.length)).map(({ path }) => path);
    const range = terms.find(({ kind }) => kind === "range")?.path;
    //? A range its index was passed over for: most rows meet it, and the walk along the sort is the shorter one.
    if (!equal.length && range && this.#isIndexed(range)) return null;
    const fields = [...new Set(equal)];
    if (range && !fields.includes(range) && (!fields.length || !sort.length)) fields.push(range);
    if (!fields.length) return null;
    const ordered = !equal.length && range && sort[0]?.[0] !== range ? [] : sort;
    const keys = new Map<string, 1 | -1>([["removedAt", 1], ...fields.map((path) => [path, 1] as const)]);
    for (const [path, direction] of ordered) if (!keys.has(path) || path === range) keys.set(path, direction);
    const body = [...keys].map(([path, direction]) => `${path.includes(".") ? `"${path}"` : path}: ${direction}`);
    return { fields, line: `schema.index({ ${body.join(", ")} });` };
  }

  #sort(): [string, 1 | -1][] {
    const ahead = WALK_AHEAD.exec(this.#sql)?.[1];
    if (ahead) return new FilterWalk(ahead, this.#declares).#sort();
    const clause = this.#clause("ORDER BY", ["LIMIT", "OFFSET", "RETURNING"]);
    if (!clause) return [];
    const sort: [string, 1 | -1][] = [];
    for (const item of FilterWalk.#split(clause, ", ")) {
      const field = this.#fieldOf(item);
      const direction = field && DIRECTION.exec(field.rest)?.[1];
      if (!field || !direction) return [];
      sort.push([field.path, direction === "ASC" ? 1 : -1]);
    }
    return sort.at(-1)?.[0] === "id" ? sort.slice(0, -1) : sort;
  }

  #termOf(leaf: string): Term | null {
    if (LIVE_TERM.test(leaf)) return null;
    const field = this.#fieldOf(leaf);
    if (!field) return null;
    const kind = OPERATORS.find(([, operator]) => operator.test(field.rest))?.[0];
    return kind ? { path: field.path, kind } : null;
  }

  #fieldOf(text: string) {
    const column = COLUMN.exec(text);
    if (column)
      return baseDocumentColumns.has(column[1]) ? { path: column[1], rest: text.slice(column[0].length) } : null;
    const match = SQLITE_FIELD.exec(text) ?? POSTGRES_FIELD.exec(text);
    if (!match) return null;
    const path = (match[1] ?? match[2] ?? "").replaceAll(",", ".");
    //? Security: a `Map` key is part of the path and can be a user's value, so only declared paths are ever printed.
    return this.#declares(path) ? { path, rest: text.slice(match[0].length) } : null;
  }

  #clause(start: string, ends: string[]) {
    const from = FilterWalk.#topLevel(this.#sql, ` ${start} `)[0];
    if (from === undefined) return null;
    const rest = this.#sql.slice(from + start.length + 2);
    const stops = ends.flatMap((end) => FilterWalk.#topLevel(rest, ` ${end} `).slice(0, 1));
    return rest.slice(0, Math.min(rest.length, ...stops));
  }

  static #conjuncts(expr: string): string[] {
    let text = expr.trim();
    while (text.startsWith("(") && FilterWalk.#closes(text) === text.length - 1) text = text.slice(1, -1).trim();
    if (FilterWalk.#topLevel(text, " OR ").length) return [];
    const parts = FilterWalk.#split(text, " AND ");
    return parts.length > 1 ? parts.flatMap((part) => FilterWalk.#conjuncts(part)) : [text];
  }

  static #split(text: string, separator: string) {
    let from = 0;
    const parts: string[] = [];
    for (const at of FilterWalk.#topLevel(text, separator)) {
      parts.push(text.slice(from, at));
      from = at + separator.length;
    }
    parts.push(text.slice(from));
    return parts;
  }

  static #closes(text: string) {
    let depth = 0;
    for (const [at, char] of FilterWalk.#unquoted(text)) {
      if (char === "(") depth++;
      else if (char === ")" && --depth === 0) return at;
    }
    return -1;
  }

  static #topLevel(text: string, token: string) {
    let depth = 0;
    const found: number[] = [];
    for (const [at, char] of FilterWalk.#unquoted(text)) {
      if (char === "(") depth++;
      else if (char === ")") depth--;
      else if (depth === 0 && text.startsWith(token, at)) found.push(at);
    }
    return found;
  }

  static *#unquoted(text: string): Generator<[number, string]> {
    let quote = "";
    for (let at = 0; at < text.length; at++) {
      const char = text[at];
      if (quote) {
        if (char === quote) quote = "";
      } else if (char === "'" || char === '"') quote = char;
      else yield [at, char];
    }
  }
}
