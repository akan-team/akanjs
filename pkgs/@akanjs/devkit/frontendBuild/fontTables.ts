export interface FontAxisRange {
  min: number;
  max: number;
}

/** Reads the tables of a font file in any container `fontverter` opens: TTF, OTF, WOFF or WOFF2. */
export class FontTables {
  readonly #tables: Map<string, Buffer>;

  private constructor(tables: Map<string, Buffer>) {
    this.#tables = tables;
  }

  /** null for a file it cannot open, such as a font collection. */
  static async read(font: Buffer): Promise<FontTables | null> {
    try {
      const { convert } = await import("fontverter");
      const sfnt = await convert(font, "sfnt");
      const tables = new Map<string, Buffer>();
      for (let idx = 0; idx < sfnt.readUInt16BE(4); idx++) {
        const record = 12 + idx * 16;
        const offset = sfnt.readUInt32BE(record + 8);
        const length = sfnt.readUInt32BE(record + 12);
        tables.set(sfnt.toString("latin1", record, record + 4), sfnt.subarray(offset, offset + length));
      }
      return new FontTables(tables);
    } catch {
      return null;
    }
  }

  has(tag: string) {
    return this.#tables.has(tag);
  }

  axisRange(tag: string): FontAxisRange | null {
    const fvar = this.#tables.get("fvar");
    if (!fvar) return null;
    const axesOffset = fvar.readUInt16BE(4);
    const axisCount = fvar.readUInt16BE(8);
    const axisSize = fvar.readUInt16BE(10);
    for (let idx = 0; idx < axisCount; idx++) {
      const axis = axesOffset + idx * axisSize;
      if (fvar.toString("latin1", axis, axis + 4) !== tag) continue;
      return { min: fvar.readInt32BE(axis + 4) / 0x10000, max: fvar.readInt32BE(axis + 12) / 0x10000 };
    }
    return null;
  }

  /** Every character the font draws, or null when it has no Unicode character map this reads. */
  codePoints(): Set<number> | null {
    const cmap = this.#tables.get("cmap");
    if (!cmap) return null;
    const codePoints = new Set<number>();
    let isRead = false;
    for (let idx = 0; idx < cmap.readUInt16BE(2); idx++) {
      const record = 4 + idx * 8;
      const platform = cmap.readUInt16BE(record);
      const encoding = cmap.readUInt16BE(record + 2);
      if (platform !== 0 && !(platform === 3 && (encoding === 1 || encoding === 10))) continue;
      const subtable = cmap.subarray(cmap.readUInt32BE(record + 4));
      const format = subtable.readUInt16BE(0);
      if (format === 4) FontTables.#addSegments(subtable, codePoints);
      else if (format === 12) FontTables.#addGroups(subtable, codePoints);
      else continue;
      isRead = true;
    }
    return isRead ? codePoints : null;
  }

  static #addSegments(subtable: Buffer, codePoints: Set<number>) {
    const segmentBytes = subtable.readUInt16BE(6);
    for (let at = 0; at < segmentBytes; at += 2) {
      const end = subtable.readUInt16BE(14 + at);
      const start = subtable.readUInt16BE(16 + segmentBytes + at);
      const delta = subtable.readUInt16BE(16 + segmentBytes * 2 + at);
      const rangeOffsetAt = 16 + segmentBytes * 3 + at;
      const rangeOffset = subtable.readUInt16BE(rangeOffsetAt);
      for (let code = start; code <= end && code < 0xffff; code++) {
        const glyphAt = rangeOffsetAt + rangeOffset + (code - start) * 2;
        const listed = rangeOffset === 0 ? code : glyphAt + 2 <= subtable.length ? subtable.readUInt16BE(glyphAt) : 0;
        const isDrawn = rangeOffset === 0 || listed !== 0;
        if (isDrawn && (listed + delta) % 0x10000 !== 0) codePoints.add(code);
      }
    }
  }

  static #addGroups(subtable: Buffer, codePoints: Set<number>) {
    for (let idx = 0; idx < subtable.readUInt32BE(12); idx++) {
      const group = 16 + idx * 12;
      const start = subtable.readUInt32BE(group);
      const glyph = subtable.readUInt32BE(group + 8);
      for (let code = start; code <= subtable.readUInt32BE(group + 4); code++)
        if (glyph + code - start !== 0) codePoints.add(code);
    }
  }
}
