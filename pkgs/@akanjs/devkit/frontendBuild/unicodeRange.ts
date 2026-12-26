export class UnicodeRange {
  /** `gap` joins code points up to that far apart, so the range is shorter and covers the ones between them. */
  static of(codePoints: Iterable<number>, gap = 1): string {
    const runs: [number, number][] = [];
    for (const code of [...new Set(codePoints)].sort((a, b) => a - b)) {
      const last = runs.at(-1);
      if (last && code - last[1] <= gap) last[1] = code;
      else runs.push([code, code]);
    }
    return runs
      .map(([start, end]) => {
        const from = start.toString(16).toUpperCase();
        return start === end ? `U+${from}` : `U+${from}-${end.toString(16).toUpperCase()}`;
      })
      .join(",");
  }
}
