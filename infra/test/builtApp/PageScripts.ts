/** What `akan build` writes of each route's files to `.akan/cache/route-files.json`. */
export interface RouteFileLists {
  files: { file: string; servedBytes: number }[];
  routes: Record<string, number[]>;
  opened: Record<string, number[]>;
}

export interface PageScriptsFound {
  /** Fetched, and in neither list of the route. */
  unlisted: string[];
  /** Listed as loaded first, and not fetched. */
  unfetched: string[];
  /** Imported by a file of the first list without `import()`, and not in that list itself. */
  unfollowed: string[];
  /** Fetched, and listed as opened by the page itself. */
  opened: string[];
  /** Listed as opened by the page itself, and not fetched: a condition the build cannot read kept it shut. */
  unopened: string[];
}

/** The scripts a browser fetched for a page, held against the two lists the build made for its route. */
export class PageScripts {
  readonly route: string;
  readonly first: ReadonlySet<string>;
  readonly opens: ReadonlySet<string>;

  constructor({ files, routes, opened }: RouteFileLists, pathname: string) {
    const route = PageScripts.#routeOf(Object.keys(routes), pathname);
    if (!route) throw new Error(`the build lists no route for ${pathname}`);
    const named = (indexes: number[] = []) => new Set(indexes.flatMap((index) => files[index]?.file ?? []));
    this.route = route;
    this.first = named(routes[route]);
    this.opens = named(opened[route]);
  }

  /** The route with the most fixed parts, as the router picks it. */
  static #routeOf(routes: string[], pathname: string): string | undefined {
    const parts = pathname.replace(/\/$/, "").split("/");
    const fits = routes.filter((route) => {
      const held = route.replace(/\/$/, "").split("/");
      return held.length === parts.length && held.every((part, index) => part.startsWith(":") || part === parts[index]);
    });
    const open = (route: string) => route.split(":").length;
    return fits.sort((a, b) => open(a) - open(b))[0];
  }

  /** `imports`: by script, the ones it imports without `import()`. */
  held(fetched: Iterable<string>, imports: ReadonlyMap<string, readonly string[]>): PageScriptsFound {
    const seen = new Set(fetched);
    const followed = [...this.first].flatMap((script) => imports.get(script) ?? []);
    return {
      unlisted: [...seen].filter((script) => !this.first.has(script) && !this.opens.has(script)),
      unfetched: [...this.first].filter((script) => !seen.has(script)),
      unfollowed: [...new Set(followed)].filter((script) => !this.first.has(script)),
      opened: [...this.opens].filter((script) => seen.has(script)),
      unopened: [...this.opens].filter((script) => !seen.has(script)),
    };
  }
}
