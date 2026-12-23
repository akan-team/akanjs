export class UnicodeRange {
  static of(codePoints: Iterable<number>): string {
    const runs: [number, number][] = [];
    for (const code of [...new Set(codePoints)].sort((a, b) => a - b)) {
      const last = runs.at(-1);
      if (last && last[1] === code - 1) last[1] = code;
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
