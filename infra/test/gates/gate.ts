import type { GrowthNotes } from "../growth/GrowthNotes";

export type Measurements = Record<string, number>;

export interface GateRow {
  metric: string;
  value: number;
  /** The value this run is compared with; `null` for a metric judged against a fixed limit only. */
  baseline: number | null;
  /** Where `baseline` comes from, when it is not the record. */
  from?: "base";
  /** The most the value may be; `null` for a metric that is reported and never fails the run. */
  limit: number | null;
  unit: "count" | "bytes" | "ms" | "ratio";
  /** The name a `Grows:` line gives the metric, when it is not its own. */
  grows?: string;
  /** What the value is made of, printed beside it. */
  note?: string;
}

export interface GateReference {
  /** What baselines.json holds for the gate. */
  recorded?: Measurements;
  /** What the commit this branch left its base at measures, and the growth its own commits say is on purpose. */
  base?: { measured: Measurements; notes: GrowthNotes };
}

export interface Gate {
  readonly name: string;
  /** What `--update` records of a run as the new baseline; a gate with fixed limits has none. */
  toRecord?(measured: Measurements): Measurements;
  measure(): Promise<Measurements>;
  check(measured: Measurements, reference: GateReference): GateRow[];
}
