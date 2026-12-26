import type { SoakReading } from "./probe";

export type SoakMeasure = "objects" | "heapBytes" | "nativeBytes" | "files" | "timers";

/** What one visit leaves behind in a process, by how much every batch of visits added. */
export class SoakGrowth {
  //? The engine's own: code it compiles, shapes it learns and the weak references of its caches.
  static readonly #engine =
    /Executable|CodeBlock|^Structure|PropertyTable|SymbolTable|InlineCache|Watchpoint|JSModule|StructureChain|Butterfly|Sentinel|^WeakRef$/;
  readonly role: string;
  readonly #readings: SoakReading[];
  readonly #visits: number;

  /** `readings` are one more than the batches, each of `visits`. */
  constructor(readings: SoakReading[], visits: number) {
    this.#readings = readings;
    this.#visits = visits;
    this.role = readings[0]?.role ?? "";
  }

  static objectsOf({ objects }: SoakReading): number {
    return Object.entries(objects).reduce(
      (sum, [type, count]) => (SoakGrowth.#engine.test(type) ? sum : sum + count),
      0,
    );
  }

  /** The middle batch: one that let go of old garbage hides no leak, and one that built something once shows none. */
  of(measure: SoakMeasure): number {
    return SoakGrowth.#middle(this.each(measure));
  }

  each(measure: SoakMeasure): number[] {
    return this.#each((reading) => SoakGrowth.#valueOf(reading, measure));
  }

  #each(valueOf: (reading: SoakReading) => number): number[] {
    return this.#readings
      .slice(1)
      .map((reading, idx) => (valueOf(reading) - valueOf(this.#readings[idx] as SoakReading)) / this.#visits);
  }

  /** The types a visit leaves the most of. */
  types(limit = 8): [type: string, perVisit: number][] {
    const types = Object.keys(this.#readings.at(-1)?.objects ?? {});
    return types
      .map((type): [string, number] => [type, SoakGrowth.#middle(this.#each(({ objects }) => objects[type] ?? 0))])
      .filter(([, perVisit]) => perVisit >= 0.05)
      .sort(([, a], [, b]) => b - a)
      .slice(0, limit);
  }

  /** The places whose maps and sets gained the most in the last batch; read with `--holders` alone. */
  holders(limit = 10): string[] {
    const [before, after] = [this.#readings.at(-2)?.holders, this.#readings.at(-1)?.holders];
    if (!before || !after) return [];
    return Object.entries(after)
      .map(([place, { size, count }]) => {
        const gained = size - (before[place]?.size ?? 0);
        const made = count - (before[place]?.count ?? 0);
        return { gained: gained + made, text: `+${gained} entries in ${count} (+${made}) made at ${place}` };
      })
      .filter(({ gained }) => gained > this.#visits / 10)
      .sort((a, b) => b.gained - a.gained)
      .slice(0, limit)
      .map(({ text }) => text);
  }

  static #valueOf(reading: SoakReading, measure: SoakMeasure): number {
    return measure === "objects" ? SoakGrowth.objectsOf(reading) : reading[measure];
  }

  static #middle(values: number[]): number {
    const sorted = values.toSorted((a, b) => a - b);
    const half = sorted.length / 2;
    return ((sorted[Math.ceil(half) - 1] ?? 0) + (sorted[Math.floor(half)] ?? 0)) / 2;
  }
}
