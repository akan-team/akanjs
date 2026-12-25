import { existsSync } from "node:fs";
import path from "node:path";

/** What a built app's pages load as script: SSR and CSR chunks, dictionaries, MCP App views and `public/` modules. */
export class PageFiles {
  static readonly #folders = [".akan/artifact/client", ".akan/artifact/dict", "csr", "mcp-apps", "public"];
  static readonly #files = new Bun.Glob("**/*.{js,mjs,html}");
  static readonly #script = /<script\b([^>]*)>([\s\S]*?)<\/script/gi;

  static async of(distDir: string, app: string): Promise<Map<string, string>> {
    const texts = new Map<string, string>();
    for (const file of await PageFiles.#filesIn(distDir)) {
      const text = await Bun.file(file).text();
      if (path.extname(file) !== ".html") texts.set(file, text);
      else for (const [index, script] of PageFiles.scriptsOf(text).entries()) texts.set(`${file}.${index}.js`, script);
    }
    if (!texts.size) throw new Error(`${distDir} holds no page file: run \`bun run akan build ${app} --fast\` first`);
    return texts;
  }

  static async #filesIn(distDir: string) {
    const files = PageFiles.#folders.map(async (folder) => {
      const cwd = path.join(distDir, folder);
      return existsSync(cwd) ? await Array.fromAsync(PageFiles.#files.scan({ cwd, absolute: true })) : [];
    });
    return (await Promise.all(files)).flat().sort();
  }

  static scriptsOf(html: string): string[] {
    return [...html.matchAll(PageFiles.#script)].flatMap(([, attributes = "", text = ""]) =>
      /\ssrc\s*=|json|importmap|speculationrules/i.test(attributes) || !text.trim() ? [] : [text],
    );
  }
}
