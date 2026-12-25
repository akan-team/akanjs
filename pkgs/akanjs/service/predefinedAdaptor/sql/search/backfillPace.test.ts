import { expect, test } from "bun:test";
import { BackfillPace } from "./backfillPace";

const kb = 1024;
const mb = 1024 * kb;

/** The rows of every step over `sizes`, where a KB takes `msPerKb`. */
const stepsOf = (pace: BackfillPace, sizes: number[], msPerKb: number) => {
  const steps: { rows: number; ms: number }[] = [];
  for (let at = 0; at < sizes.length;) {
    const rows = pace.next(sizes, at);
    const step = sizes.slice(at, at + rows);
    const ms = (step.reduce((sum, size) => sum + size, 0) / kb) * msPerKb;
    pace.took(ms, step);
    steps.push({ rows, ms });
    at += rows;
  }
  return steps;
};

test("a step takes about 50 ms, whatever a KB of text costs", () => {
  for (const msPerKb of [0.05, 0.2, 1]) {
    const steps = stepsOf(new BackfillPace(100), Array<number>(400).fill(20 * kb), msPerKb);
    const settled = steps.slice(5, -1).map(({ ms }) => ms);
    expect(Math.max(...settled)).toBeLessThanOrEqual(55);
    expect(Math.min(...settled)).toBeGreaterThan(25);
  }
});

test("a step ends before long texts that follow many short ones", () => {
  const pace = new BackfillPace(100);
  stepsOf(pace, Array<number>(5000).fill(100), 0.05);
  expect(pace.next([100, 100, 9 * mb, 100], 0)).toBe(2);
  expect(pace.next([9 * mb, 100], 0)).toBe(1);
  expect(pace.next(Array<number>(100).fill(mb), 0)).toBeLessThanOrEqual(4);
});

test("rests once the steps since the last rest took long enough to be waited for", () => {
  const pace = new BackfillPace(100);
  expect([10, 10, 10, 10, 100].map((ms) => pace.took(ms, [kb]))).toEqual([0, 0, 100, 0, 100]);
});

test("reads the sizes of not many more rows than it takes", () => {
  const pace = new BackfillPace(100);
  expect(pace.page).toBe(4);
  const steps = stepsOf(pace, Array<number>(5000).fill(100), 0.05);
  expect(pace.page).toBe(2 * (steps.at(-1)?.rows ?? 0));
  pace.took(60, [9 * mb]);
  expect(pace.page).toBe(4);
});
