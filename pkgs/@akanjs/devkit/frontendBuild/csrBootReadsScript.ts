import { mkdir } from "node:fs/promises";
import path from "node:path";
import { CSR_CHUNK_DIR } from "akanjs/server/csrChunks";
import type { App } from "../commandDecorators";

//* The first script of a split CSR page (`akanjs/webkit/bootReadsEntry`): it sends the reads the last start recorded
//* before the page's bundle has run. A bundle of its own, so that nothing of the page's is evaluated ahead of it, and a
//* file beside the chunks named as one is, so a native build packs it and the server puts its nonce on the tag.
export class CsrBootReadsScript {
  readonly name: string;
  readonly #source: string;

  constructor(name: string, source: string) {
    this.name = name;
    this.#source = source;
  }

  /** `null` where the app's akanjs has no such entry to bundle. */
  static async build(app: App, options: Pick<Bun.BuildConfig, "define" | "conditions">) {
    const entry = CsrBootReadsScript.#entryOf(app);
    if (!entry) return null;
    const result = await Bun.build({ ...options, entrypoints: [entry], target: "browser", minify: true });
    const [output] = result.outputs;
    if (!result.success || !output)
      throw new Error(`[csr-build] the boot reads script failed\n${result.logs.map((log) => log.message).join("\n")}`);
    const source = await output.text();
    return new CsrBootReadsScript(`${Bun.hash(source).toString(36)}.js`, source);
  }

  //? Beside the `akanjs/webkit` barrel rather than through it: the barrel is the page's bundle.
  static #entryOf(app: App): string | null {
    try {
      return path.join(path.dirname(Bun.resolveSync("akanjs/webkit", app.cwdPath)), "bootReadsEntry.ts");
    } catch {
      return null;
    }
  }

  //? `async`, so it runs once fetched, ahead of the page's own module scripts, which wait for their whole graph.
  get tag() {
    return `<script type="module" async src="./${CSR_CHUNK_DIR}/${this.name}"></script>`;
  }

  /** Puts the tag in the document's head, ahead of every other script. */
  //? After `<base>`: the tag's path is relative, as the chunks' are, and a page served at `/en/home` would otherwise
  //? ask for the script under `/en/`.
  inject(html: string): string {
    const anchor = /<base\b[^<>]*>/i.exec(html) ?? /<head(?:\s[^<>]*)?>/i.exec(html);
    if (!anchor) return `${this.tag}\n${html}`;
    const at = anchor.index + anchor[0].length;
    return `${html.slice(0, at)}\n    ${this.tag}${html.slice(at)}`;
  }

  async write(csrDir: string) {
    const dir = path.join(csrDir, CSR_CHUNK_DIR);
    await mkdir(dir, { recursive: true });
    await Bun.write(path.join(dir, this.name), this.#source);
  }
}
