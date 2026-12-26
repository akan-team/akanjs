import { describe, expect, test } from "bun:test";
import { PacedClock } from "./PacedClock";
import { ProcessCpu } from "./ProcessCpu";
import { SpeedReport, type SpeedRound } from "./SpeedReport";

describe("ProcessCpu", () => {
  test("reads a line of /proc, whose process name may hold spaces and parentheses", () => {
    const stat = "42 (bun (main) x) S 7 42 42 0 -1 4194560 9000 0 0 0 150 25 0 0 20 0 9 0 100 1000 200 1844";
    expect(ProcessCpu.readStat(stat)).toEqual({ pid: 42, parent: 7, cpuMs: 1750 });
  });

  test("reads a line of ps on macOS, whose minutes go past an hour", () => {
    expect(ProcessCpu.readPs("  42     7   979:02.50")).toEqual({ pid: 42, parent: 7, cpuMs: 58_742_500 });
  });

  test("tells the process on the port from all it started, and leaves out the rest of the machine", () => {
    const rows = [
      { pid: 30, parent: 20, cpuMs: 4 },
      { pid: 10, parent: 1, cpuMs: 1 },
      { pid: 20, parent: 10, cpuMs: 2 },
      { pid: 99, parent: 1, cpuMs: 1000 },
    ];
    expect(ProcessCpu.sum(10, rows)).toEqual({ front: 1, behind: 6 });
  });
});

describe("PacedClock", () => {
  test("sends all of a fixed rate, though each answer takes longer than the time between two", async () => {
    const sent: boolean[] = [];
    await PacedClock.run({ rate: 200, warmupMs: 50, measureMs: 100 }, (_due, isMeasured) => void sent.push(isMeasured));
    expect(sent.filter((isMeasured) => !isMeasured)).toHaveLength(10);
    expect(sent.filter(Boolean)).toHaveLength(20);
  });

  test("takes the percentiles of all latencies, in whatever order they came", () => {
    const latencies = Array.from({ length: 101 }, (_, at) => 100 - at);
    expect(PacedClock.percentiles(latencies)).toEqual({ p50: 50, p99: 99 });
  });
});

describe("SpeedReport", () => {
  test("tells the middle round and the spread, and adds up what failed", () => {
    const round = (p50: number, failed = 0): SpeedRound => ({
      suite: "json",
      side: "direct",
      round: 1,
      p50,
      p99: 2,
      failed,
      front: 0.1,
      behind: 0.02,
    });
    expect(SpeedReport.of([round(3, 1), round(1), round(1.5, 2)]).split("\n")).toEqual([
      expect.stringContaining("| Case | Server | p50 ms |"),
      "|---|---|---|---|---|---|---|---|",
      "| json | direct | 1.50 (1.00–3.00) | 2.00 (2.00–2.00) | 0.100 (0.100–0.100) | 0.020 (0.020–0.020) | 0.120 (0.120–0.120) | 3 |",
    ]);
  });
});
