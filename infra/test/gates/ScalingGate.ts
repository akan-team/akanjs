import type { Gate, GateRow, Measurements } from "./gate";
import { ProbeRunner } from "./probeRunner";

/**
 * Boots N and 2N database modules and compares the work of each stage. Linear work doubles; a stage that walks every
 * module once per module quadruples. The steps `WorkMeter` counts hardly depend on the machine: a slow run adds the few
 * its timers take, so the least of several is judged. The time stands in for work the count does not see, and fails
 * only when every pair of runs is over the limit.
 */
export class ScalingGate implements Gate {
  readonly name = "scaling";
  readonly recordsBaseline = false;
  //? The wire stage is at 2.05 to 2.07; one more loop over every module per module takes it to 2.17.
  static readonly #stepsLimit = 2.12;
  static readonly #timeLimit = 2.75;
  static readonly #modules = 150;
  static readonly #pairs = 5;
  static readonly #metrics = [
    "declareSteps",
    "wireSteps",
    "catalogueSteps",
    "declareMs",
    "wireMs",
    "catalogueMs",
    "totalMs",
  ] as const;
  readonly #probe: ProbeRunner;

  constructor(root: string) {
    this.#probe = new ProbeRunner(root);
  }

  #run(modules: number) {
    return this.#probe.run("scalingProbe.ts", ["--modules", String(modules)]);
  }

  async measure(): Promise<Measurements> {
    const pairs: { single: Measurements; double: Measurements }[] = [];
    for (let pair = 0; pair < ScalingGate.#pairs; pair += 1)
      pairs.push({ single: await this.#run(ScalingGate.#modules), double: await this.#run(ScalingGate.#modules * 2) });
    const measured: Measurements = {};
    for (const metric of ScalingGate.#metrics) {
      const single = Math.min(...pairs.map((pair) => pair.single[metric] ?? 0));
      const double = Math.min(...pairs.map((pair) => pair.double[metric] ?? 0));
      measured[`${metric}@${ScalingGate.#modules}`] = single;
      measured[`${metric}@${ScalingGate.#modules * 2}`] = double;
      measured[`${metric} ratio`] = metric.endsWith("Steps")
        ? ScalingGate.#ratioOf(single, double)
        : Math.min(...pairs.map((pair) => ScalingGate.#ratioOf(pair.single[metric] ?? 0, pair.double[metric] ?? 0)));
    }
    return measured;
  }

  static #ratioOf(single: number, double: number) {
    return double / Math.max(single, 0.001);
  }

  // The declare stage takes a few milliseconds, where scheduler noise alone can move its time past any limit.
  static #limitOf(metric: (typeof ScalingGate.#metrics)[number]) {
    if (metric.endsWith("Steps")) return ScalingGate.#stepsLimit;
    return metric === "declareMs" ? null : ScalingGate.#timeLimit;
  }

  check(measured: Measurements): GateRow[] {
    return ScalingGate.#metrics.map((metric) => ({
      metric: `${metric.replace("Steps", " steps").replace("Ms", " time")} ${ScalingGate.#modules}→${ScalingGate.#modules * 2}`,
      value: measured[`${metric} ratio`] ?? 0,
      baseline: null,
      limit: ScalingGate.#limitOf(metric),
      unit: "ratio",
    }));
  }
}
