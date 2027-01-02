import fs from "node:fs";
import path from "node:path";
import type { BunPlugin } from "bun";
import type { App } from "../command";
import { ModuleRecord } from "../util/moduleRecord";
import type { NamedItem } from "../util/moduleSyntax";

type Pipe = (source: string, args: { path: string }) => string | Promise<string | null> | null;

interface IconSet {
  text: string;
  spans: Map<string, [number, number]>;
  outDir: string;
  lib: string;
}

interface SetImport {
  start: number;
  end: number;
  specifier: string;
  named: NamedItem[];
}

//? A module of many icons cannot be cut to what one route draws; `ChunkMergePlan` joins the small chunks of one each.
export class ReactIconImports {
  static readonly #specifier = /^react-icons\/[\w-]+$/;
  //? The package generates every set as this one import followed by one `export function` per icon.
  static readonly #header = "import { GenIcon } from '../lib/index.mjs';";
  static readonly #iconStart = /^export function ([A-Za-z_$][\w$]*) \(props\) \{$/gm;
  static readonly #iconBody = /^export function [\w$]+ \(props\) \{\n {2}return GenIcon\(\{.*\}\)\(props\);\n\};\n*$/;
  readonly #outRoot: string;
  readonly #appDir: string | null;
  readonly #setFiles = new Map<string, string | null>();
  readonly #sets = new Map<string, Promise<IconSet | null>>();
  readonly #files = new Map<string, Promise<string | null>>();
  readonly #contents = new Map<string, string>();

  constructor(outRoot: string, appDir: string | null = null) {
    this.#outRoot = outRoot;
    this.#appDir = appDir === null ? null : ReactIconImports.#realPathOf(appDir);
  }

  static forApp(app: App): ReactIconImports {
    return new ReactIconImports(path.join(app.cwdPath, ".akan", "generated", "react-icons"), app.cwdPath);
  }

  //? Bun's resolver caches a folder's listing, so an icon file written later in the same build cannot be resolved.
  get plugin(): BunPlugin {
    const filter = new RegExp(`^${this.#outRoot.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[\\\\/]`);
    return {
      name: "react-icon-imports",
      setup: (build) => {
        build.onResolve({ filter }, (args) => ({ path: args.path }));
        build.onLoad({ filter }, (args) => {
          const contents = this.#contents.get(args.path);
          return contents === undefined ? undefined : { contents, loader: "js" };
        });
      },
    };
  }

  pipe(next?: Pipe): Pipe {
    return async (source, args) => {
      const rewritten = await this.rewrite(source, args.path);
      const piped = next ? await next(rewritten ?? source, args) : null;
      return piped ?? rewritten;
    };
  }

  //? Every replacement keeps the statement's line count, so the importer's source map still lines up.
  async rewrite(source: string, importer: string): Promise<string | null> {
    if (!source.includes("react-icons/")) return null;
    let out = source;
    for (const statement of ReactIconImports.#importsOf(source, importer).reverse()) {
      const set = await this.#setOf(statement.specifier, importer);
      if (!set) continue;
      const kept: NamedItem[] = [];
      const lines: string[] = [];
      for (const item of statement.named) {
        const file = item.isType ? null : await this.#moduleOf(set, item.imported);
        if (file) lines.push(`import { ${ReactIconImports.#named(item)} } from ${JSON.stringify(file)};`);
        else kept.push(item);
      }
      if (lines.length === 0) continue;
      if (kept.length > 0) lines.unshift(ReactIconImports.#keptImport(kept, statement.specifier));
      const newlines = source.slice(statement.start, statement.end).split("\n").length - 1;
      out = `${out.slice(0, statement.start)}${lines.join(" ")}${"\n".repeat(newlines)}${out.slice(statement.end)}`;
    }
    return out === source ? null : out;
  }

  async moduleOf(specifier: string, name: string, importer: string): Promise<string | null> {
    const set = await this.#setOf(specifier, importer);
    return set ? await this.#moduleOf(set, name) : null;
  }

  async #moduleOf(set: IconSet, name: string): Promise<string | null> {
    const body = ReactIconImports.#bodyOf(set, name);
    return body ? await this.#fileOf(set, name, body) : null;
  }

  //? Bun names a chunk by the paths of the files in it, and an icon file's path is a hash of what it is called here.
  #fromApp(file: string): string {
    return path
      .relative(this.#appDir ?? this.#outRoot, file)
      .split(path.sep)
      .join("/");
  }

  static #realPathOf(file: string): string {
    try {
      return fs.realpathSync(file);
    } catch {
      return file;
    }
  }

  static #importsOf(source: string, importer: string): SetImport[] {
    return ModuleRecord.of(importer, source).statements.flatMap(
      ({ kind, specifier, isType, hasAttributes, default: name, names, start, end }) =>
        kind === "import" &&
        names &&
        !names.some(({ isQuoted }) => isQuoted) &&
        !name &&
        !isType &&
        !hasAttributes &&
        ReactIconImports.#specifier.test(specifier)
          ? [{ start, end, specifier, named: names }]
          : [],
    );
  }

  static #named(item: NamedItem): string {
    return item.imported === item.local ? item.imported : `${item.imported} as ${item.local}`;
  }

  static #keptImport(kept: NamedItem[], specifier: string): string {
    const typeOnly = kept.every((item) => item.isType);
    const names = kept.map((item) => `${item.isType && !typeOnly ? "type " : ""}${ReactIconImports.#named(item)}`);
    return `import ${typeOnly ? "type " : ""}{ ${names.join(", ")} } from ${JSON.stringify(specifier)};`;
  }

  #setFileOf(specifier: string, importer: string): string | null {
    const dir = path.dirname(importer);
    const key = `${dir}\0${specifier}`;
    if (!this.#setFiles.has(key)) {
      let file: string | null;
      try {
        file = path.join(fs.realpathSync(path.dirname(Bun.resolveSync(specifier, dir))), "index.mjs");
      } catch {
        file = null;
      }
      this.#setFiles.set(key, file);
    }
    return this.#setFiles.get(key) ?? null;
  }

  async #setOf(specifier: string, importer: string): Promise<IconSet | null> {
    const setFile = this.#setFileOf(specifier, importer);
    if (!setFile) return null;
    let set = this.#sets.get(setFile);
    if (!set) {
      set = this.#readSet(setFile);
      this.#sets.set(setFile, set);
    }
    return await set;
  }

  async #readSet(setFile: string): Promise<IconSet | null> {
    const file = Bun.file(setFile);
    if (!(await file.exists())) return null;
    const text = await file.text();
    const starts = [...text.matchAll(ReactIconImports.#iconStart)];
    const first = starts[0]?.index;
    if (first === undefined) return null;
    const preamble = text.slice(0, first).replace(ReactIconImports.#header, "");
    if (preamble.length === first || preamble.replace(/\/\/[^\n]*/g, "").trim()) return null;
    const spans = new Map<string, [number, number]>();
    starts.forEach((match, idx) => {
      if (match[1]) spans.set(match[1], [match.index, starts[idx + 1]?.index ?? text.length]);
    });
    const setDir = path.dirname(setFile);
    const lib = path.join(path.dirname(setDir), "lib", "index.mjs");
    if (!fs.existsSync(lib)) return null;
    const packageHash = Bun.hash(this.#fromApp(path.dirname(setDir))).toString(36);
    const outDir = path.join(this.#outRoot, packageHash, path.basename(setDir));
    return { text, spans, outDir, lib: fs.realpathSync(lib) };
  }

  static #bodyOf(set: IconSet, name: string): string | null {
    const span = set.spans.get(name);
    const body = span ? set.text.slice(...span) : null;
    return body && ReactIconImports.#iconBody.test(body) ? body.trimEnd() : null;
  }

  async #fileOf(set: IconSet, name: string, body: string): Promise<string | null> {
    const file = path.join(set.outDir, `${Bun.hash(name).toString(36)}.mjs`);
    let written = this.#files.get(file);
    if (!written) {
      const contents = `import { GenIcon } from ${JSON.stringify(set.lib)};\n${body}\n`;
      written = ReactIconImports.#write(file, contents);
      this.#files.set(file, written);
      if (await written) this.#contents.set(file, contents);
    }
    return await written;
  }

  static async #write(file: string, contents: string): Promise<string | null> {
    try {
      const existing = Bun.file(file);
      if (!(await existing.exists()) || (await existing.text()) !== contents) await Bun.write(file, contents);
      return file;
    } catch {
      return null;
    }
  }
}
