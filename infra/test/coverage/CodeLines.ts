/** The lines of a source file that compile to code, for a file no lcov report lists. */
export class CodeLines {
  static readonly #digits = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

  static async of(filePath: string): Promise<Set<number>> {
    const { outputs } = await Bun.build({
      entrypoints: [filePath],
      external: ["*"],
      target: "bun",
      minify: false,
      sourcemap: "external",
    });
    const map = outputs.find(({ kind }) => kind === "sourcemap");
    if (!map) throw new Error(`Bun made no source map of ${filePath}`);
    const { mappings } = (await map.json()) as { mappings: string };
    return CodeLines.#linesIn(mappings);
  }

  //* A segment is up to five base64 VLQ numbers, each the difference from the one before; the third is the source line.
  static #linesIn(mappings: string) {
    const lines = new Set<number>();
    let line = 1;
    for (const segment of mappings.split(/[;,]/)) {
      const [, , step] = CodeLines.#numbersIn(segment);
      if (step === undefined) continue;
      line += step;
      lines.add(line);
    }
    return lines;
  }

  static #numbersIn(segment: string) {
    const numbers: number[] = [];
    let value = 0;
    let shift = 0;
    for (const char of segment) {
      const digit = CodeLines.#digits.indexOf(char);
      value += (digit & 31) << shift;
      shift += 5;
      if (digit & 32) continue;
      numbers.push(value & 1 ? -(value >> 1) : value >> 1);
      value = 0;
      shift = 0;
    }
    return numbers;
  }
}
