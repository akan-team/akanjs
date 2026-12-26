import { describe, expect, test } from "bun:test";
import { PacedClock } from "./PacedClock";
import { ProcessCpu } from "./ProcessCpu";
import { SpeedRatio } from "./SpeedRatio";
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

describe("SpeedRatio", () => {
  const pairs = [{ server: "direct", before: "v4.0.0: direct", after: "now: direct" }];
  const round = (side: string, round: number, p50: number, cpu: number): SpeedRound => ({
    suite: "find",
    side,
    round,
    p50,
    p99: 100 * round,
    failed: 0,
    front: cpu * 0.75,
    behind: cpu * 0.25,
  });

  test("compares the two builds within each round, so a round the whole machine was slow in counts like any other", () => {
    const rounds = [1, 5, 1].flatMap((slowness, at) => [
      round("v4.0.0: direct", at + 1, slowness, 2 * slowness),
      round("now: direct", at + 1, 1.25 * slowness, 2 * slowness),
    ]);
    const rows = SpeedRatio.of(rounds, pairs);
    const same = (median: number) => ({ median, low: median, high: median });
    expect(rows).toEqual([{ suite: "find", server: "direct", p50: same(1.25), cpu: same(1) }]);
    expect(SpeedRatio.beyond(rows, 1.15)).toEqual(["find, direct: p50 is 1.25 times"]);
    expect(SpeedRatio.beyond(rows, 1.3)).toEqual([]);
    expect(SpeedRatio.table(rows, 1.15).split("\n").at(-1)).toBe(
      "| find | direct | **1.25** (1.25–1.25) | 1.00 (1.00–1.00) |",
    );
  });

  test("goes by the middle round, so one bad round is no regression", () => {
    const rounds = [1, 1, 9].flatMap((cost, at) => [
      round("v4.0.0: direct", at + 1, 1, 1),
      round("now: direct", at + 1, cost, cost),
    ]);
    expect(SpeedRatio.beyond(SpeedRatio.of(rounds, pairs), 1.15)).toEqual([]);
  });
});
