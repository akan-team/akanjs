import path from "node:path";
import { startTextsGlobal } from "akanjs/client/dictionaryTextGroup";
import { CSR_CHUNK_DIR, CSR_GONE_SCRIPT, CSR_NONCE_PLACEHOLDER } from "akanjs/server/csrChunks";
import { BundledChunk } from "./bundledChunk";
import { LateImports } from "./lateImports";

//* The scripts a split CSR build writes beside its HTML. A chunk is named by its content hash alone, so one that did not
//* change keeps its URL across builds, and a name can be told from any other text by its shape.
export class CsrChunks {
  static readonly dir = CSR_CHUNK_DIR;
  static readonly bundleOptions = { splitting: true, naming: { chunk: `${CSR_CHUNK_DIR}/[hash].[ext]` } } as const;
  static readonly #tag = new RegExp(`<(script|link)\\b(?=[^>]*\\s(?:src|href)="\\./${CSR_CHUNK_DIR}/)`, "g");
  static readonly #inHtml = new RegExp(`${CSR_CHUNK_DIR}/([a-z0-9]+\\.js)`, "g");
  static readonly #entry = new RegExp(`<script\\b[^>]*\\ssrc="\\./${CSR_CHUNK_DIR}/([a-z0-9]+\\.js)"`);
  static readonly #inChunk = /\.\/([a-z0-9]+\.js)/g;

  //? The meta is where `client/lateFiles` of akanjs reads the nonce for the `<link rel="modulepreload">` it adds for an `import()`.
  static readonly nonceMeta = `<meta property="csp-nonce" nonce="${CSR_NONCE_PLACEHOLDER}" />`;

  static readonly goneScript = `<script>${CSR_GONE_SCRIPT}</script>`;

  /** Marks every tag of a bundled document that loads a chunk, for the server to put a response's nonce on. */
  static stamp(html: string): string {
    return html.replace(CsrChunks.#tag, `<$1 nonce="${CSR_NONCE_PLACEHOLDER}"`);
  }

  /**
   * Has every chunk under `csrDir` ask for the files of a late one before it opens it, as a linked chunk does, and for
   * the descriptions those can show, which `akanjs/webkit`'s `CsrDictionary` reads.
   */
  static async writeLateImports(csrDir: string): Promise<void> {
    //? Imported here: the reader pulls in `typescript`, and this file is reached from commands that build nothing.
    const { ChunkDescriptions } = await import("./chunkDescriptions");
    const dir = path.join(csrDir, CSR_CHUNK_DIR);
    const textsIn = async (cwd: string, pattern: string) =>
      new Map(
        await Promise.all(
          [...new Bun.Glob(pattern).scanSync({ cwd })].map(
            async (file) => [file, await Bun.file(path.join(cwd, file)).text()] as const,
          ),
        ),
      );
    const [chunks, documents] = await Promise.all([textsIn(dir, "*.js"), textsIn(csrDir, "**/*.html")]);
    const importsOf = new Map(
      [...chunks].map(([name, source]) => {
        const chunkOf = (specifier: string) => (chunks.has(specifier.slice(2)) ? specifier.slice(2) : null);
        return [name, BundledChunk.read(source, chunkOf).imports.map(({ chunk }) => chunk)];
      }),
    );
    const closureOf = (...names: string[]) => {
      const reached = new Set(names);
      for (const name of reached) for (const next of importsOf.get(name) ?? []) reached.add(next);
      return reached;
    };
    const starts = [...documents.values()].map((html) =>
      closureOf(...[...html.matchAll(CsrChunks.#inHtml)].map(([, name]) => name)),
    );
    //? A chunk more than one document can load finds only what each of them starts with.
    const [start = new Set<string>(), ...others] = starts;
    const started = [...start].filter((name) => others.every((other) => other.has(name)));
    const descriptions = new ChunkDescriptions(chunks);
    const textsOfEntry = new Map(
      [...documents.values()].map((html, idx) => [
        CsrChunks.#entry.exec(html)?.[1],
        descriptions.shownBy(starts[idx] ?? []),
      ]),
    );
    await Promise.all(
      [...chunks].map(async ([name, source]) => {
        const late = new Set<string>();
        const { code, hasLate, hasTexts } = LateImports.write(
          BundledChunk.withoutPreloadTable(source),
          (file) => {
            const isChunk = chunks.has(file.slice(2));
            if (isChunk) late.add(file.slice(2));
            return isChunk;
          },
          (file) => descriptions.shownBy(closureOf(file.slice(2)), started),
        );
        const texts = textsOfEntry.get(name);
        if (!hasLate && !texts) return;
        const loaded = closureOf(name, ...started);
        const head = hasLate
          ? LateImports.head({ late, hasTexts, closureOf, loaded, urlOf: (chunk) => `./${chunk}` })
          : "";
        const atStart = texts ? `globalThis.${startTextsGlobal}=${JSON.stringify(texts)};` : "";
        await Bun.write(path.join(dir, name), `${atStart}${head}${hasLate ? code : source}`);
      }),
    );
  }

  /** The chunks one document of `csrDir` can ever load, as paths under it: another document's own chunks are left out. */
  static async reachedFrom(csrDir: string, html: string): Promise<string[]> {
    const reached = new Set<string>();
    const pending = [...html.matchAll(CsrChunks.#inHtml)].map((match) => match[1]);
    for (let name = pending.pop(); pending.length || name; name = pending.pop()) {
      if (!name || reached.has(name)) continue;
      const file = Bun.file(path.join(csrDir, CSR_CHUNK_DIR, name));
      if (!(await file.exists())) continue;
      reached.add(name);
      const text = await file.text();
      for (const match of text.matchAll(CsrChunks.#inChunk)) pending.push(match[1]);
      //? A dictionary file is named by its whole path, in the entry and in the file that names its part.
      for (const match of text.matchAll(CsrChunks.#inHtml)) pending.push(match[1]);
    }
    return [...reached].sort().map((name) => `${CSR_CHUNK_DIR}/${name}`);
  }
}
