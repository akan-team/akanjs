import path from "node:path";
import { BuiltApp } from "./builtApp/BuiltApp";
import { PageScripts, type RouteFileLists } from "./builtApp/PageScripts";

/**
 * Opens pages of a built app in a browser and holds the scripts it fetches against the build's lists for their routes
 * (`route-files.json`), which the size budget, the bundle gate and the preloads in a page's head are made from: what
 * loads first has to be fetched and nothing else, apart from what the list of opened files names.
 *
 *   AKAN_PUBLIC_OPERATION_MODE=edge bun infra/test/runPageScripts.ts minimal /en/explore /en/memo
 *   bun infra/test/runPageScripts.ts akan /en/docs/arch/overview /en/references/ui/core
 */
class PageScriptsRun {
  static readonly #root = path.resolve(import.meta.dir, "../..");
  static readonly #quietMs = 2_500;
  static readonly #mostMs = 60_000;
  //? The dictionaries (`/_akan/dict/`) are sized by a table of their own.
  static readonly #client = "/_akan/client/";
  readonly #lists: RouteFileLists;
  readonly #origin: string;
  readonly #imports = new Map<string, string[]>();
  readonly #transpiler = new Bun.Transpiler({ loader: "js" });

  private constructor(lists: RouteFileLists, origin: string) {
    this.#lists = lists;
    this.#origin = origin;
  }

  static async run([app, ...pages]: string[]) {
    if (!app || !pages.length) throw new Error("Name an app that is built, and pages of it.");
    const file = Bun.file(path.join(PageScriptsRun.#root, "apps", app, ".akan/cache/route-files.json"));
    if (!(await file.exists())) throw new Error(`${file.name} is not there: build ${app} first.`);
    //? A page may be open in some modes alone: `minimal` shows its notes in `local` and `edge`.
    const { AKAN_PUBLIC_OPERATION_MODE: mode } = process.env;
    const built = await BuiltApp.start(
      path.join(PageScriptsRun.#root, "dist/apps", app),
      mode ? { AKAN_PUBLIC_OPERATION_MODE: mode } : {},
    );
    try {
      const run = new PageScriptsRun((await file.json()) as RouteFileLists, built.origin);
      const wrong: string[] = [];
      for (const page of pages) wrong.push(...(await run.#hold(page)));
      await built.stop();
      if (wrong.length) throw new Error(`the build's lists and the browser differ:\n${wrong.join("\n")}`);
    } finally {
      await built.end();
    }
  }

  async #hold(page: string): Promise<string[]> {
    const view = new Bun.WebView({
      width: 1280,
      height: 800,
      backend: process.platform === "darwin" ? "webkit" : { type: "chrome", url: false },
    });
    try {
      await view.navigate(new URL(page, this.#origin).href);
      const fetched = await PageScriptsRun.#fetchedBy(view);
      const pathname = await view.evaluate<string>("location.pathname");
      const scripts = new PageScripts(this.#lists, pathname);
      const vendors = await this.#vendorsOf(pathname);
      for (const script of scripts.first) await this.#readImports(script, vendors);
      const found = scripts.held(fetched, this.#imports);
      console.info(
        `[page-scripts] ${page} (${scripts.route}): fetched ${fetched.length} client scripts; ${scripts.first.size} load first${this.#sizeOf(scripts.first)}, ${found.opened.length} opened by itself${this.#sizeOf(found.opened)}`,
      );
      for (const script of found.unopened) console.info(`[page-scripts]   listed as opened, and it was not: ${script}`);
      return [
        ...found.unlisted.map((script) => `  ${page} fetched ${script}, which is in no list of ${scripts.route}`),
        ...found.unfetched.map((script) => `  ${page} did not fetch ${script}, listed to load first`),
        ...found.unfollowed.map((script) => `  ${script} is imported by a file ${page} loads first, and not listed`),
      ];
    } finally {
      view.close();
    }
  }

  static async #fetchedBy(view: Bun.WebView): Promise<string[]> {
    const from = performance.now();
    let known: string[] = [];
    for (;;) {
      await Bun.sleep(PageScriptsRun.#quietMs);
      const urls = await view.evaluate<string[]>(
        `document.readyState === "complete" ? [...performance.getEntriesByType("resource").map(({ name }) => name), ...[...document.scripts].map(({ src }) => src)] : []`,
      );
      const scripts = [...new Set(urls.filter(Boolean).map((url) => new URL(url).pathname))].filter(
        (url) => url.startsWith(PageScriptsRun.#client) && url.endsWith(".js"),
      );
      if (scripts.length && scripts.length === known.length) return scripts;
      if (performance.now() - from > PageScriptsRun.#mostMs) throw new Error("the page never stopped fetching scripts");
      known = scripts;
    }
  }

  //? From the HTML as it is served: the page takes the import map out of its document once it runs.
  async #vendorsOf(pathname: string): Promise<Record<string, string>> {
    const html = await fetch(new URL(pathname, this.#origin), { headers: { Accept: "text/html" } }).then(
      async (res) => await res.text(),
    );
    const [, map] = /<script\b[^>]*type="importmap"[^>]*>([^<]*)</.exec(html) ?? [];
    if (!map) throw new Error(`${pathname} names no import map`);
    return (JSON.parse(map) as { imports: Record<string, string> }).imports;
  }

  async #readImports(script: string, vendors: Record<string, string>) {
    if (this.#imports.has(script)) return;
    const text = await fetch(new URL(script, this.#origin)).then(async (res) => await res.text());
    const imported = this.#transpiler.scanImports(text).filter(({ kind }) => kind === "import-statement");
    const addresses = imported.map(({ path: from }) =>
      /^[./]/.test(from) ? new URL(from, new URL(script, this.#origin)).pathname : (vendors[from] ?? from),
    );
    this.#imports.set(script, addresses);
  }

  #sizeOf(scripts: Iterable<string>) {
    const named = new Set(scripts);
    const bytes = this.#lists.files.reduce(
      (sum, { file, servedBytes }) => sum + (named.has(file) ? servedBytes : 0),
      0,
    );
    return named.size ? ` (${(bytes / 1024).toFixed(1)} KB)` : "";
  }
}

try {
  await PageScriptsRun.run(process.argv.slice(2));
  process.exit(0);
} catch (error) {
  console.error(`[page-scripts] FAILED: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
