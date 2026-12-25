import fs from "node:fs";
import path from "node:path";
import { ModuleRecord } from "../transforms/moduleRecord";

export class VendorImportScanner {
  readonly #specifiers: Set<string>;
  readonly #names = new Map<string, Set<string>>();
  readonly #whole = new Set<string>();

  constructor(specifiers: readonly string[]) {
    this.#specifiers = new Set(specifiers);
    for (const specifier of specifiers) this.#names.set(specifier, new Set());
  }

  static async exportsUsedIn(
    dir: string,
    specifiers: readonly string[],
    entryUrls: readonly string[],
  ): Promise<Record<string, string[]>> {
    const scanner = new VendorImportScanner(specifiers);
    const scanned: string[] = [];
    if (fs.existsSync(dir))
      for await (const relative of new Bun.Glob("**/*.js").scan({ cwd: dir })) {
        scanner.scan(await Bun.file(path.join(dir, relative)).text(), relative);
        scanned.push(`/${relative.split(path.sep).join("/")}`);
      }
    const unread = [...new Set(entryUrls)].filter((url) => !scanned.some((relative) => url.endsWith(relative)));
    if (unread.length > 0) {
      const named = `${unread.slice(0, 3).join(", ")}${unread.length > 3 ? `, and ${unread.length - 3} more` : ""}`;
      throw new Error(
        `[VendorImportScanner] no file under ${dir} for the route client entries ${named}; narrowing the vendor entries without them would drop names those pages import`,
      );
    }
    return scanner.usedExports();
  }

  scan(source: string, fileName = "chunk.js"): this {
    if (![...this.#specifiers].some((specifier) => source.includes(specifier))) return this;
    const record = ModuleRecord.of(fileName, source);
    for (const { specifier, default: name, namespace, names, kind } of record.statements) {
      if (!this.#specifiers.has(specifier)) continue;
      if (namespace || (kind === "export" && !names)) this.#whole.add(specifier);
      if (name) this.#add(specifier, "default");
      for (const { imported } of names ?? []) this.#add(specifier, imported);
    }
    //? Only `import()` reaches the import map: a `require` left in a browser chunk is Bun's shim, which throws there.
    for (const { specifier } of record.dynamicImports) if (this.#specifiers.has(specifier)) this.#whole.add(specifier);
    return this;
  }

  usedExports(): Record<string, string[]> {
    return Object.fromEntries(
      [...this.#names]
        .filter(([specifier]) => !this.#whole.has(specifier))
        .map(([specifier, names]) => [specifier, [...names].sort()]),
    );
  }

  #add(specifier: string, name: string): void {
    if (!/^[A-Za-z_$][\w$]*$/.test(name)) this.#whole.add(specifier);
    else this.#names.get(specifier)?.add(name);
  }
}
