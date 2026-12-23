import { stat } from "node:fs/promises";
import path from "node:path";
import type { ReactFont, ReactFontSubset } from "akanjs/client";
import type { App } from "../command";

const DEFAULT_FONT_SUBSETS: ReactFontSubset[] = ["latin"];

/** The letters each font of an app keeps: its `subsets`, its `subsetText` and `subsetFiles`, and the app's own source. */
export class FontLetters {
  static #ksX1001Text: string | null = null;
  //? A browser draws these itself: where text is cut short, at a soft hyphen, around a `<q>` and over a password.
  static readonly #browserText = "…\u00ad“”‘’●";
  readonly #app: App;
  #auto: Promise<string> | null = null;

  constructor(app: App) {
    this.#app = app;
  }

  static subsetsOf(font: ReactFont): ReactFontSubset[] {
    return font.subsets ?? DEFAULT_FONT_SUBSETS;
  }

  // The likely letters first, then the rest; one text when either side is empty.
  async split(font: ReactFont, drawn: Set<number> | null): Promise<string[]> {
    const subsetText = await this.of(font);
    const likely = new Set([
      ...FontLetters.#rangeText(0x20, 0x7e),
      ...FontLetters.#browserText,
      ...(await this.auto()),
      ...(await this.#declared(font)),
    ]);
    const first: string[] = [];
    const rest: string[] = [];
    for (const char of new Set(subsetText)) {
      if (drawn && !drawn.has(char.codePointAt(0) ?? 0)) continue;
      (likely.has(char) ? first : rest).push(char);
    }
    return first.length && rest.length ? [first.join(""), rest.join("")] : [subsetText];
  }

  async of(font: ReactFont) {
    const parts = new Set<string>();
    const subsets = FontLetters.subsetsOf(font);
    for (const subset of subsets) parts.add(await this.#preset(subset));
    parts.add(await this.#declared(font));
    return [...parts].join("");
  }

  async #declared(font: ReactFont) {
    const parts = [font.subsetText ?? ""];
    for (const filePath of font.subsetFiles ?? []) {
      const abs = path.isAbsolute(filePath) ? filePath : path.join(this.#app.cwdPath, filePath);
      const file = Bun.file(abs);
      if (await file.exists()) parts.push(await file.text());
    }
    return parts.join("");
  }

  async #preset(subset: ReactFontSubset) {
    if (subset === "latin") return FontLetters.#rangeText(0x20, 0x7e);
    if (subset === "latin-ext") return `${FontLetters.#rangeText(0x20, 0x7e)}${FontLetters.#rangeText(0xa0, 0x024f)}`;
    if (subset === "ks-x-1001") return FontLetters.#getKsX1001Text();
    if (subset === "auto") return this.auto();
    return "";
  }

  auto() {
    this.#auto ??= this.#collectAuto();
    return this.#auto;
  }

  // `lib` counts because dictionaries hold user-visible text.
  async #collectAuto() {
    //* Synced lib pages hold app-visible text too, and a glob never crosses the symlink that mounts them.
    const libPageRoots = (await this.#app.getPageRoots()).filter((root) => root.keyPrefix).map((root) => root.dir);
    const roots = [...["page", "ui", "lib"].map((dir) => path.join(this.#app.cwdPath, dir)), ...libPageRoots];
    const glob = new Bun.Glob("**/*.{ts,tsx,js,jsx,html,md}");
    const parts: string[] = [];
    for (const root of [...new Set(roots)].sort()) {
      const isDir = await stat(root).then(
        (entry) => entry.isDirectory(),
        () => false,
      );
      if (!isDir) continue;
      const filePaths: string[] = [];
      for await (const filePath of glob.scan({ cwd: root, absolute: true })) filePaths.push(filePath);
      for (const filePath of filePaths.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)))
        parts.push(await Bun.file(filePath).text());
    }
    return parts.join("");
  }

  static #getKsX1001Text() {
    if (FontLetters.#ksX1001Text) return FontLetters.#ksX1001Text;
    try {
      const decoder = new TextDecoder("euc-kr");
      const chars = new Set<string>();
      for (let lead = 0xa1; lead <= 0xfe; lead++) {
        for (let trail = 0xa1; trail <= 0xfe; trail++) {
          const char = decoder.decode(Uint8Array.of(lead, trail));
          if (char && char !== "\uFFFD") chars.add(char);
        }
      }
      FontLetters.#ksX1001Text = [...chars].join("");
    } catch {
      FontLetters.#ksX1001Text = FontLetters.#rangeText(0xac00, 0xd7a3);
    }
    return FontLetters.#ksX1001Text;
  }

  static #rangeText(start: number, end: number) {
    let text = "";
    for (let code = start; code <= end; code++) text += String.fromCodePoint(code);
    return text;
  }
}
