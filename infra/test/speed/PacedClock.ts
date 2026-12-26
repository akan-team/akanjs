import type { LoadSeen, LoadShape } from "./speedCases";

/** Calls `send` at fixed times, so a server that falls behind is met by as many requests as one that keeps up. */
export class PacedClock {
  static async run({ rate, warmupMs, measureMs }: LoadShape, send: (due: number, isMeasured: boolean) => void) {
    const from = performance.now();
    const sends = Math.round(((warmupMs + measureMs) / 1000) * rate);
    for (let sent = 0; sent < sends; sent += 1) {
      const after = (sent * 1000) / rate;
      const due = from + after;
      //? A timer is up to a millisecond late, more than a small call takes, so the last stretch is waited out awake.
      const ahead = due - performance.now();
      if (ahead > 3) await Bun.sleep(ahead - 2);
      while (performance.now() < due) await new Promise((resolve) => setImmediate(resolve));
      send(due, after >= warmupMs);
    }
  }

  static percentiles(latencies: number[]): Pick<LoadSeen, "p50" | "p99"> {
    const sorted = latencies.toSorted((a, b) => a - b);
    const at = (share: number) => sorted[Math.floor((sorted.length - 1) * share)] ?? Number.NaN;
    return { p50: at(0.5), p99: at(0.99) };
  }
}
