import path from "node:path";

const STRING = String.raw`"(?:[^"\\\n]|\\[\s\S])*"|'(?:[^'\\\n]|\\[\s\S])*'`;
const URL_TOKEN = String.raw`(?<![\w-])url\(\s*(?:(["'])((?:(?!\1)[^\\\n]|\\[\s\S])*)\1|((?:[^()"'\\\s]|\\[\s\S])+))\s*\)`;
// What a `url()` may stand in without naming a file of the sheet is matched ahead of it, and so skipped.
const TOKEN_RE = new RegExp(
  String.raw`/\*[\s\S]*?(?:\*/|$)|@(?:import|namespace)\b(?:${STRING}|[^;"'])*|${URL_TOKEN}|${STRING}`,
  "gi",
);
const NOT_A_FILE_RE = /^(?:[a-z][a-z\d+.-]*:|\/|#|\?|$)/i;
//? A package's sheet may name any file of the machine that builds: only what a stylesheet draws or sets text in is served.
const SERVED_RE = /\.(?:avif|bmp|cur|gif|ico|jpe?g|png|svg|webp|eot|otf|tt[cf]|woff2?|mp4|webm)$/i;

/** The images and fonts the stylesheets of one compile name by a relative address, served beside the built sheet. */
export class StylesheetFiles {
  static readonly #servePrefix = "/_akan/styles/";
  readonly #sources = new Map<string, string>();
  readonly #names = new Map<string, Promise<string | null>>();
  readonly #left: { cssPath: string; address: string }[] = [];

  async rewrite(css: string, cssPath: string): Promise<string> {
    const parts: string[] = [];
    let cursor = 0;
    for (const match of css.matchAll(TOKEN_RE)) {
      const [token, quote = "", quoted, bare] = match;
      const address = quoted ?? bare;
      if (address === undefined || NOT_A_FILE_RE.test(address)) continue;
      const file = address.replace(/[?#][\s\S]*$/, "");
      const suffix = address.slice(file.length);
      const name = await this.#nameOf(path.resolve(path.dirname(cssPath), StylesheetFiles.#decoded(file)));
      if (name === null) {
        this.#left.push({ cssPath, address });
        continue;
      }
      parts.push(
        css.slice(cursor, match.index),
        `url(${quote}${StylesheetFiles.#servePrefix}${name}${suffix}${quote})`,
      );
      cursor = match.index + token.length;
    }
    return cursor === 0 ? css : parts.join("") + css.slice(cursor);
  }

  /** Copies the files the finished sheets still name, and tells of each address they name that nothing answers. */
  async write(stylesDir: string, cssTexts: string[], warn: (message: string) => void): Promise<void> {
    const named = (text: string) => cssTexts.some((css) => css.includes(text));
    await Promise.all(
      [...this.#sources]
        .filter(([name]) => named(name))
        .map(async ([name, source]) => await Bun.write(path.join(stylesDir, name), Bun.file(source))),
    );
    for (const { cssPath, address } of this.#left)
      if (named(address))
        warn(
          `css ${cssPath} names url(${address}), which is no image or font beside it, so the page will not find it; a file of public/ is written from the root: url(/…)`,
        );
  }

  async #nameOf(file: string): Promise<string | null> {
    return await this.#names.getOrInsertComputed(file, async () => {
      if (!SERVED_RE.test(file)) return null;
      const bytes = await Bun.file(file)
        .bytes()
        .catch(() => null);
      if (!bytes) return null;
      const { name: base, ext } = path.parse(file);
      const name = `${base.replace(/[^\w.-]+/g, "_")}-${Bun.hash(bytes).toString(36)}${ext.toLowerCase()}`;
      this.#sources.set(name, file);
      return name;
    });
  }

  static #decoded(address: string): string {
    const text = address.replace(/\\([\s\S])/g, "$1");
    try {
      return decodeURIComponent(text);
    } catch {
      return text;
    }
  }
}
