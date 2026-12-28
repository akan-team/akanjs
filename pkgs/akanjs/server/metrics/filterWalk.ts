import { baseDocumentColumns } from "akanjs/document";

export interface IndexAdvice {
  readonly fields: readonly string[];
  /** Whether `fields` are added up, not asked for. */
  readonly isSum?: boolean;
  /** The field whose index the read takes for the rows that leave it empty, though `fields` have one of their own. */
  readonly emptied?: string;
  /** The `schema.index(...)` call, or the options of one that is there; holding field names only. */
  readonly line: string;
}

type TermKind = "eq" | "in" | "range" | "has";

interface Term {
  path: string;
  kind: TermKind;
}

/** One condition every row of the filter meets, with the values bound to it. */
export interface AskedLeaf {
  readonly sql: string;
  /** Of a declared field alone. */
  readonly path: string | null;
  readonly params: readonly unknown[];
}

export interface AskedRows {
  readonly where: AskedLeaf;
  readonly leaves: readonly AskedLeaf[];
  /** Absent for a read of every match. Without an `order` it takes the first ones there are. */
  readonly page?: { readonly order: string | null; readonly rows: number };
}

const SQLITE_FIELD = /^json_extract\("_doc", '\$\.([\w.]+)'\)/;
const POSTGRES_FIELD =
  /^(?:\(\("_doc" #>> '\{([\w,]+)\}'\) COLLATE "C"\)|NULLIF\(\("_doc" #> '\{([\w,]+)\}'\), 'null'::jsonb\))/;
//? How each dialect asks a list for one element, `q.oneOf()` for one of several.
const SQLITE_ELEMENT =
  /^\(?(?:EXISTS \(SELECT 1 FROM json_each\((?:CASE WHEN json_valid\(json_extract\()?|COALESCE\(CASE WHEN instr\(json_extract\()"_doc", '\$\.([\w.]+)'\).* (?:= \?|IN \([?, ]+\))/;
const POSTGRES_ELEMENT = /^\(*"_doc" #> '\{([\w,]+)\}'\) @> \?::text::jsonb/;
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
const PAGE = / LIMIT (-1|\d+)(?: OFFSET \?)?$/;
//? How `ListRace` asks whether a page fills early on the walk along its sort.
const WALK_AHEAD = /^SELECT 1 FROM \((SELECT .+) LIMIT \d+\) AS "walk" WHERE /;

export class FilterWalk {
  readonly #sql: string;
  readonly #declares: (path: string) => boolean;
  readonly #isIndexed: (path: string) => boolean;
  readonly #isList: (path: string) => boolean;

  constructor(
    sql: string,
    declares: (path: string) => boolean,
    isIndexed: (path: string) => boolean = () => false,
    isList = declares,
  ) {
    this.#sql = sql;
    this.#declares = declares;
    this.#isIndexed = isIndexed;
    this.#isList = isList;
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

  /** What the statement asks of the rows of its table, with the values it was sent; null where a part of it is cut. */
  asked(params: readonly unknown[]): AskedRows | null {
    const where = this.#clause("WHERE", ["GROUP BY", "ORDER BY", "LIMIT", "OFFSET", "RETURNING"]);
    if (!where || this.#sql.replace(PAGE, "").includes(" LIMIT ")) return null;
    let at = FilterWalk.#placeholders(this.#sql.slice(0, FilterWalk.#topLevel(this.#sql, " WHERE ")[0]));
    const first = at;
    const leaves = FilterWalk.#conjuncts(where).map((sql) => {
      const from = at;
      at += FilterWalk.#placeholders(sql);
      return { sql, path: this.#termOf(sql)?.path ?? null, params: params.slice(from, at) };
    });
    const limit = Number(PAGE.exec(this.#sql)?.[1] ?? -1);
    const isPage = limit >= 0 && !FilterWalk.#topLevel(this.#sql, " GROUP BY ").length;
    const order = this.#clause("ORDER BY", ["LIMIT", "OFFSET", "RETURNING"]);
    return {
      where: { sql: where, path: null, params: params.slice(first, at) },
      leaves,
      ...(isPage && { page: { order, rows: limit + Number(params[at] ?? 0) } }),
    };
  }

  static #placeholders(text: string) {
    return [...FilterWalk.#unquoted(text)].filter(([, char]) => char === "?").length;
  }

  advice(): IndexAdvice | null {
    const where = this.#clause("WHERE", ["ORDER BY", "LIMIT", "OFFSET", "RETURNING"]);
    if (!where) return null;
    const leaves = FilterWalk.#conjuncts(where);
    const terms = this.#termsOf(leaves);
    if (terms.some(({ path }) => path === "id")) return null;
    const sort = this.#sort();
    const element = this.#elementAdvice(terms, sort) ?? this.#eitherAdvice(leaves, terms, sort);
    if (element) return element;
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
    return { fields, line: FilterWalk.#lineOf(keys) };
  }

  static #lineOf(keys: ReadonlyMap<string, 1 | -1>) {
    const body = [...keys].map(([path, direction]) => `${path.includes(".") ? `"${path}"` : path}: ${direction}`);
    return `schema.index({ ${body.join(", ")} });`;
  }

  /** An index reaches inside one list, and holds its rows by what follows the list in it. */
  #elementAdvice(terms: Term[], sort: [string, 1 | -1][]): IndexAdvice | null {
    const list = terms.find(({ kind }) => kind === "has")?.path;
    const equal = terms.filter(({ kind }) => kind === "eq").map(({ path }) => path);
    //? A list whose index was passed over: so many rows hold the element that the walk along the sort is shorter.
    if (!list || [list, ...equal].some((path) => this.#isIndexed(path))) return null;
    const range = sort.length ? undefined : terms.find(({ kind }) => kind === "range")?.path;
    const fields = [...new Set([list, ...equal, ...(range ? [range] : [])])];
    const keys = new Map<string, 1 | -1>(["removedAt", ...fields].map((path) => [path, 1]));
    for (const [path, direction] of sort) if (!keys.has(path)) keys.set(path, direction);
    return { fields, line: FilterWalk.#lineOf(keys) };
  }

  /** What each side of a `q.any()` that asks a list for an element needs: one side without an index reads every row. */
  #eitherAdvice(leaves: string[], terms: Term[], sort: [string, 1 | -1][]): IndexAdvice | null {
    if (terms.some(({ kind }) => kind === "eq" || kind === "has")) return null;
    for (const leaf of leaves) {
      const sides = FilterWalk.#split(FilterWalk.#unwrapped(leaf), " OR ").map((side) =>
        this.#termsOf(FilterWalk.#conjuncts(side)),
      );
      const isServed = (side: Term[]) => side.some(({ kind }) => kind === "eq" || kind === "has");
      if (sides.length < 2 || !sides.every(isServed) || !sides.flat().some(({ kind }) => kind === "has")) continue;
      const advised = sides.flatMap((side) => {
        const element = this.#elementAdvice(side, sort);
        if (element) return [element];
        const path = side.find(({ kind }) => kind === "eq")?.path;
        if (!path || side.some((term) => this.#isIndexed(term.path))) return [];
        const keys = new Map<string, 1 | -1>([["removedAt", 1], [path, 1], ...sort.filter(([key]) => key !== path)]);
        return [{ fields: [path], line: FilterWalk.#lineOf(keys) }];
      });
      if (!advised.length) return null;
      return {
        fields: [...new Set(advised.flatMap(({ fields }) => fields))],
        line: [...new Set(advised.map(({ line }) => line))].join(" "),
      };
    }
    return null;
  }

  #termsOf(leaves: string[]) {
    return leaves.flatMap((leaf) => this.#termOf(leaf) ?? []);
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
    const element = this.#elementOf(leaf);
    if (element) return element;
    const field = this.#fieldOf(leaf);
    if (!field) return null;
    const kind = OPERATORS.find(([, operator]) => operator.test(field.rest))?.[0];
    return kind ? { path: field.path, kind } : null;
  }

  #elementOf(leaf: string): Term | null {
    const paths = FilterWalk.#split(FilterWalk.#unwrapped(leaf), " OR ").map((side) => {
      const match = SQLITE_ELEMENT.exec(side) ?? POSTGRES_ELEMENT.exec(side);
      return match?.[1]?.replaceAll(",", ".");
    });
    const [path] = paths;
    return path && paths.every((other) => other === path) && this.#isList(path) ? { path, kind: "has" } : null;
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
    const text = FilterWalk.#unwrapped(expr);
    if (FilterWalk.#topLevel(text, " OR ").length) return [text];
    const parts = FilterWalk.#split(text, " AND ");
    return parts.length > 1 ? parts.flatMap((part) => FilterWalk.#conjuncts(part)) : [text];
  }

  static #unwrapped(expr: string) {
    let text = expr.trim();
    while (text.startsWith("(") && FilterWalk.#closes(text) === text.length - 1) text = text.slice(1, -1).trim();
    return text;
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
