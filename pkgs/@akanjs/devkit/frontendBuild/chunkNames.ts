//? A chunk is cached for good under its name, so the name has to change with the file and with every file it leads to.
//? Chunks can name each other in a circle through `import()`, so each is hashed with its links left blank first.
export class ChunkNames {
  static readonly #link = /__AKAN_CHUNK_(\d+)__/g;
  static readonly #length = 8;

  static link(index: number): string {
    return `__AKAN_CHUNK_${index}__`;
  }

  /** The hash each text is named by, in the order given. */
  static of(texts: readonly string[]): string[] {
    const alone = texts.map((text) => Bun.hash(text.replace(ChunkNames.#link, "")).toString(36));
    const links = texts.map((text) => [...text.matchAll(ChunkNames.#link)].map((match) => Number(match[1])));
    const full = texts.map((_, index) => {
      const order = new Map([[index, 0]]);
      const parts: string[] = [];
      for (const at of order.keys()) {
        const held = links[at] ?? [];
        for (const next of held) if (!order.has(next)) order.set(next, order.size);
        parts.push(`${alone[at]}:${held.map((next) => order.get(next)).join(",")}`);
      }
      return Bun.hash(parts.join("\n")).toString(36).padStart(13, "0");
    });
    const names = full.map((hash) => hash.slice(-ChunkNames.#length));
    return new Set(names).size === new Set(full).size ? names : full;
  }

  static fill(text: string, names: readonly string[]): string {
    return text.replace(ChunkNames.#link, (_, index: string) => names[Number(index)] ?? "");
  }
}
