import path from "node:path";
import { CSR_CHUNK_DIR, CSR_NONCE_PLACEHOLDER } from "akanjs/server/csrChunks";

//* The scripts a split CSR build writes beside its HTML. A chunk is named by its content hash alone, so one that did not
//* change keeps its URL across builds, and a name can be told from any other text by its shape.
export class CsrChunks {
  static readonly dir = CSR_CHUNK_DIR;
  static readonly bundleOptions = { splitting: true, naming: { chunk: `${CSR_CHUNK_DIR}/[hash].[ext]` } } as const;
  static readonly #tag = new RegExp(`<(script|link)\\b(?=[^>]*\\s(?:src|href)="\\./${CSR_CHUNK_DIR}/)`, "g");
  static readonly #inHtml = new RegExp(`${CSR_CHUNK_DIR}/([a-z0-9]+\\.js)`, "g");
  static readonly #inChunk = /\.\/([a-z0-9]+\.js)/g;

  //? The meta is where Bun's own loader reads the nonce for the `<link rel="modulepreload">` it adds before an `import()`.
  static readonly nonceMeta = `<meta property="csp-nonce" nonce="${CSR_NONCE_PLACEHOLDER}" />`;

  /** Marks every tag of a bundled document that loads a chunk, for the server to put a response's nonce on. */
  static stamp(html: string): string {
    return html.replace(CsrChunks.#tag, `<$1 nonce="${CSR_NONCE_PLACEHOLDER}"`);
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
