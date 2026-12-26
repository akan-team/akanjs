import { DictionaryTextKinds } from "../routeAnalysis/dictionaryTextKinds";
import { DictionaryPacking } from "./dictionaryPacking";

/** A part: a file opened by `import()`, which asks for its texts by its id. */
export interface DictionaryLatePart {
  /** The groups it can show; `null` where it can show any text. */
  groups: readonly string[] | null;
  /** The routes that can open it. */
  routes: readonly string[];
}

export interface DictionaryPageRoute {
  shown: readonly string[];
  /** The groups of the route's own files. */
  held: ReadonlySet<string>;
}

/** What a page loads after its own files, each file by its groups. */
export interface DictionaryPageList {
  /** Error texts alone, once the page is idle: a call that fails may be due to a server that has this build no more. */
  errors: string[][];
  /** By part, what it shows; `null` for the locale's whole page file. */
  late: Record<string, string[][] | null>;
  /** By part, the error texts to load once it is open. */
  lateErrors: Record<string, string[][]>;
}

export interface DictionaryPageListsInput {
  routes: ReadonlyMap<string, DictionaryPageRoute>;
  parts: ReadonlyMap<string, DictionaryLatePart>;
  known: readonly string[];
  /** A group no file holds beside another: the API descriptions, which have a file already. */
  alone?: string;
  bytesOf: (group: string) => number;
}

interface PageNeeds {
  errors: string[];
  late: Record<string, string[] | null>;
  lateErrors: Record<string, string[]>;
}

const { everyModule, expand, isLabels, named } = DictionaryTextKinds;

//* The groups a page's own files leave out and it may still show, by when it asks for them. What the parts show is packed
//* for each page apart: opening all of them asks for few files, and none holds what the page has. Pages lacking the same
//* share one list, and error files are shared by all.
export class DictionaryPageLists {
  readonly #input: DictionaryPageListsInput;
  readonly #known: ReadonlySet<string>;

  constructor(input: DictionaryPageListsInput) {
    this.#input = input;
    this.#known = new Set(input.known);
  }

  /** `listByRoute`: by route, the index of its list. A route that lacks nothing has none. */
  build(): { lists: DictionaryPageList[]; listByRoute: Record<string, number> } {
    const needs: PageNeeds[] = [];
    const indexOf = new Map<string, number>();
    const listByRoute: Record<string, number> = {};
    for (const [id, route] of this.#input.routes) {
      const page = this.#needsOf(id, route);
      if (page.errors.length || Object.keys(page.late).length)
        listByRoute[id] = indexOf.getOrInsertComputed(JSON.stringify(page), () => needs.push(page) - 1);
    }
    const errorsOf = this.#packErrors(needs);
    const lists = needs.map(({ late, lateErrors }, idx) => ({
      errors: errorsOf(`${idx}`),
      late: this.#packLate(late),
      lateErrors: Object.fromEntries(Object.keys(lateErrors).map((part) => [part, errorsOf(`${idx} ${part}`)])),
    }));
    return { lists, listByRoute };
  }

  #needsOf(id: string, { shown, held }: DictionaryPageRoute): PageNeeds {
    const lacking = (groups: readonly string[], ...has: (readonly string[])[]) =>
      [...new Set(groups)].filter((group) => !held.has(group) && !has.some((one) => one.includes(group))).sort();
    const errors = lacking(this.#errorsOf(shown));
    const page: PageNeeds = { errors, late: {}, lateErrors: {} };
    for (const [part, { groups, routes }] of [...this.#input.parts].sort(([a], [b]) => (a < b ? -1 : 1))) {
      if (!routes.includes(id)) continue;
      if (!groups || groups.includes(everyModule)) {
        page.late[part] = null;
        continue;
      }
      const { known, alone } = this.#input;
      const shows = expand(groups, known).filter((group) => this.#known.has(group) || group === alone);
      const late = lacking(shows);
      const more = lacking(this.#errorsOf(shows), late, errors);
      if (late.length || more.length) page.late[part] = late;
      if (more.length) page.lateErrors[part] = more;
    }
    return page;
  }

  #errorsOf(groups: readonly string[]): string[] {
    return groups
      .filter(isLabels)
      .map((group) => named(group, "error"))
      .filter((group) => this.#known.has(group));
  }

  #packErrors(needs: readonly PageNeeds[]) {
    const byKey = new Map(
      needs.flatMap(({ errors, lateErrors }, idx) => [
        [`${idx}`, errors] as const,
        ...Object.entries(lateErrors).map(([part, groups]) => [`${idx} ${part}`, groups] as const),
      ]),
    );
    const pack = DictionaryPacking.pack(byKey, this.#input.bytesOf, [...byKey.values()].flat());
    const files = [...pack.parts, ...pack.ownParts];
    return (key: string) => (pack.partsByRoute[key] ?? []).map((idx) => files[idx] ?? []);
  }

  #packLate(late: Record<string, string[] | null>): Record<string, string[][] | null> {
    const { alone, bytesOf } = this.#input;
    const packed = new Map(
      Object.entries(late).map(([part, groups]) => [part, (groups ?? []).filter((group) => group !== alone)]),
    );
    const { parts, partsByRoute } = DictionaryPacking.pack(packed, bytesOf, [...packed.values()].flat(), {
      bound: Number.POSITIVE_INFINITY,
    });
    return Object.fromEntries(
      Object.entries(late).map(([part, groups]) => {
        const files = (partsByRoute[part] ?? []).map((idx) => parts[idx] ?? []);
        return [part, groups && (alone && groups.includes(alone) ? [...files, [alone]] : files)];
      }),
    );
  }
}
