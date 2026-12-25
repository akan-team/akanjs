/// <reference path="./fontverter.d.ts" />
import { type FontAxisRange, FontTables } from "./fontTables";

export interface FontSubset {
  /** null when every subset of the font loses its weights. */
  bytes: Buffer | null;
  isAxisKept: boolean;
}

type SubsetFont = typeof import("subset-font");

export interface FontSubsetterOptions {
  /** WOFF holds the same letters a quarter larger and packs forty times faster: its zlib against Brotli's best. */
  format?: "woff2" | "woff";
  subsetFont?: SubsetFont;
}

/** Subsets one source font, its weight axis cut to the range its face declares. */
export class FontSubsetter {
  readonly tables: FontTables | null;
  readonly #source: Buffer;
  readonly #weightRange: FontAxisRange | null;
  readonly #format: "woff2" | "woff";
  readonly #subsetFont: SubsetFont;

  private constructor(
    source: Buffer,
    tables: FontTables | null,
    weightRange: FontAxisRange | null,
    { format, subsetFont }: Required<FontSubsetterOptions>,
  ) {
    this.#source = source;
    this.tables = tables;
    this.#weightRange = weightRange;
    this.#format = format;
    this.#subsetFont = subsetFont;
  }

  // The font libraries are imported lazily so a cache hit loads none of them.
  static async open(
    source: Buffer,
    weight: number | string,
    { format = "woff2", subsetFont }: FontSubsetterOptions = {},
  ): Promise<FontSubsetter> {
    const tables = await FontTables.read(source);
    const weightRange = FontSubsetter.#narrowerRange(weight, tables?.axisRange("wght") ?? null);
    return new FontSubsetter(source, tables, weightRange, {
      format,
      subsetFont: subsetFont ?? (await import("subset-font")).default,
    });
  }

  async subset(text: string): Promise<FontSubset> {
    if (this.#weightRange) {
      const limited = await this.#subsetFont(this.#source, text, {
        targetFormat: this.#format,
        variationAxes: { wght: this.#weightRange },
      }).catch(() => null);
      if (limited && (await this.#keepsVariations(limited))) return { bytes: limited, isAxisKept: false };
    }
    const bytes = await this.#subsetFont(this.#source, text, { targetFormat: this.#format });
    return { bytes: (await this.#keepsVariations(bytes)) ? bytes : null, isAxisKept: !!this.#weightRange };
  }

  async whole(): Promise<Buffer> {
    const { convert } = await import("fontverter");
    return convert(this.#source, this.#format);
  }

  //? harfbuzz drops `gvar` from a subset it finds too large and reports no error: `fvar` stays, so the file still
  //? claims its weights and draws one.
  async #keepsVariations(subset: Buffer): Promise<boolean> {
    if (!this.tables?.has("gvar")) return true;
    return !!(await FontTables.read(subset))?.has("gvar");
  }

  static #narrowerRange(weight: number | string, axis: FontAxisRange | null): FontAxisRange | null {
    const values = String(weight).trim().split(/\s+/).map(FontSubsetter.#weightOf);
    if (!axis || values.length !== 2 || !values.every(Number.isFinite)) return null;
    const min = Math.max(Math.min(...values), axis.min);
    const max = Math.min(Math.max(...values), axis.max);
    return min < max && (min > axis.min || max < axis.max) ? { min, max } : null;
  }

  static #weightOf(value: string): number {
    if (value === "normal") return 400;
    return value === "bold" ? 700 : Number(value);
  }
}
