import type { GateReference, GateRow } from "./gate";

interface SizeMetric {
  metric: string;
  value: number;
  unit: "count" | "bytes";
  slackOf: (before: number) => number;
  /** What the base holds, where the metric is not one it has. */
  before?: number;
  /** Other names a `Grows:` line may give the metric. */
  names?: string[];
}

/**
 * How large something a build writes may be. A branch is held to what it adds itself, so two that each add a little
 * never fail together; the record bounds what all of them add up to, and only a branch that adds to a size past it
 * is asked to record it anew.
 */
export class SizeLimit {
  static readonly #drift = 1.1;

  static row({ metric, value, unit, slackOf, before, names = [] }: SizeMetric, reference: GateReference): GateRow {
    const recorded = reference.recorded?.[metric];
    const outer = recorded === undefined ? null : Math.ceil(recorded * SizeLimit.#drift);
    const byRecord: GateRow = { metric, value, baseline: recorded ?? null, limit: outer, unit };
    if (!reference.base) return byRecord;
    const held = reference.base.measured[metric] ?? before ?? 0;
    const limit = held + slackOf(held) + reference.base.notes.allowed(metric, ...names);
    if (value <= limit && value > held && outer !== null && value > outer) return byRecord;
    return { metric, value, baseline: held, from: "base", limit, unit };
  }

  static bytes(before: number) {
    return Math.max(Math.ceil(before * 0.01), 4096);
  }

  static entryBytes(before: number) {
    return Math.min(SizeLimit.bytes(before), 8192);
  }
}
