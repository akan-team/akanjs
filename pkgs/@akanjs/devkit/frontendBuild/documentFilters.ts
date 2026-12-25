import fs from "node:fs";
import path from "node:path";

//* What the browser is told of a `*.document.ts`: the queries and sorts of its filter, which the signals built into a
//* page name. The rest of the file runs on the server alone, and most saves of one touch nothing else.
export class DocumentFilters {
  static readonly #documents = new Bun.Glob("**/*.document.ts");
  //? Cut from the source instead of picking the filter: a constant beside it may hold its sorts.
  static readonly #serverClass = /^(?:export )?class \w+ extends (?:by|into)\((?:.*\{\}$|[\s\S]*?^(?:\}|\S.*\{\})$)/gm;
  static readonly #read = new Map<string, { stamp: string; hash: string }>();
  readonly #known = new Map<string, string | null>();

  /** What each document's filter reads as, as the server starts to watch. */
  static async of(roots: string[]): Promise<DocumentFilters> {
    const filters = new DocumentFilters();
    for (const file of await DocumentFilters.filesOf(roots)) filters.#known.set(file, DocumentFilters.hashOf(file));
    return filters;
  }

  static async filesOf(roots: Iterable<string>): Promise<string[]> {
    const files: string[] = [];
    for (const root of new Set(roots)) {
      const libDir = path.join(root, "lib");
      if (!fs.existsSync(libDir)) continue;
      for await (const relative of DocumentFilters.#documents.scan({ cwd: libDir, onlyFiles: true }))
        files.push(path.join(libDir, relative));
    }
    return files;
  }

  static hashOf(file: string): string | null {
    const stat = fs.statSync(file, { throwIfNoEntry: false });
    if (!stat) return null;
    const stamp = `${stat.mtimeMs}:${stat.size}`;
    const read = DocumentFilters.#read.get(file);
    if (read?.stamp === stamp) return read.hash;
    const text = fs.readFileSync(file, "utf8").replace(DocumentFilters.#serverClass, "");
    const hash = Bun.hash(text).toString(36);
    DocumentFilters.#read.set(file, { stamp, hash });
    return hash;
  }

  /** The documents among `files` whose filter reads another way than when it was last asked about. */
  movedIn(files: string[]): string[] {
    return files.filter((file) => {
      if (!file.endsWith(".document.ts")) return false;
      const hash = DocumentFilters.hashOf(file);
      const known = this.#known.get(file) ?? null;
      this.#known.set(file, hash);
      return hash !== known;
    });
  }
}
