import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type DesktopBackgroundWork,
  type DesktopScheduleEntry,
  setDesktopBackground,
} from "../../../packages/desktop/src/background.ts";
import type { DesktopContext } from "../../../packages/desktop/src/plugin.ts";
import { createDesktopSchedule } from "../src/desktop.ts";
import type { ScheduleState } from "../src/index.ts";

const MINUTE = 60_000;
const folders: string[] = [];
const quits: (() => void)[] = [];

afterEach(() => {
  for (const quit of quits.splice(0)) quit();
  setDesktopBackground(null);
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const folder = () => {
  const made = mkdtempSync(join(tmpdir(), "akan-schedule-"));
  folders.push(made);
  return made;
};

const until = async (is: () => boolean) => {
  for (let turn = 0; turn < 400; turn++) {
    if (is()) return;
    await Bun.sleep(2);
  }
  throw new Error("The schedule did not look often enough within 400 turns.");
};

const start = (dir: string, clock: { now: number }, schedule: Record<string, DesktopScheduleEntry>) => {
  const ran: DesktopBackgroundWork[] = [];
  let looks = 0;
  setDesktopBackground({
    get schedule() {
      looks++;
      return schedule;
    },
    handles: (kind) => kind === "schedule",
    run: async (work) => {
      ran.push(work);
      return "new";
    },
    opened: async () => false,
  });
  const plugin = createDesktopSchedule({ now: () => clock.now, startAfter: 1, lookEvery: 1 });
  const ctx = { appLocalDataDir: dir, dev: false, onQuit: (quit: () => void) => quits.push(quit) };
  void plugin.setup?.(ctx as unknown as DesktopContext);
  const list = async () => {
    const answer = await plugin.methods.list?.(undefined as never, {} as DesktopContext);
    return (answer as { schedules: ScheduleState[] } | undefined)?.schedules;
  };
  /** Once the clock was looked at a few times more. */
  const looked = async () => {
    const from = looks;
    await until(() => looks > from + 6);
    return ran.map(({ name }) => name);
  };
  return { ran, list, looked };
};

describe("the schedule of a desktop app", () => {
  test("runs each name once its time is over, counted from when it was first seen", async () => {
    const clock = { now: 1_000 * MINUTE };
    const app = start(folder(), clock, { news: { every: 60 }, tidy: { every: 1440, charging: true } });
    expect(await app.looked()).toEqual([]);
    clock.now += 60 * MINUTE;
    expect(await app.looked()).toEqual(["news"]);
    expect(app.ran[0]).toEqual({ kind: "schedule", name: "news", data: {} });
    clock.now += 1380 * MINUTE;
    expect(await app.looked()).toEqual(["news", "news", "tidy"]);
    expect(app.ran[2]?.limitMs).toBe(5 * MINUTE);
    expect(await app.list()).toEqual([
      { name: "news", every: 60, charging: false, last: clock.now },
      { name: "tidy", every: 1440, charging: true, last: clock.now },
    ]);
  });

  test("runs what it missed once after the next start, and forgets a name that is gone", async () => {
    const dir = folder();
    const clock = { now: 1_000 * MINUTE };
    expect(await start(dir, clock, { news: { every: 60 }, old: { every: 60 } }).looked()).toEqual([]);
    for (const quit of quits.splice(0)) quit();
    clock.now += 600 * MINUTE;
    expect(await start(dir, clock, { news: { every: 60 } }).looked()).toEqual(["news"]);
    for (const quit of quits.splice(0)) quit();
    expect(await start(dir, clock, { news: { every: 60 }, old: { every: 60 } }).looked()).toEqual([]);
  });

  test("a clock that was set back does not hold it up", async () => {
    const dir = folder();
    const clock = { now: 9_000 * MINUTE };
    const app = start(dir, clock, { news: { every: 60 } });
    await app.looked();
    clock.now += 60 * MINUTE;
    await app.looked();
    clock.now = 100 * MINUTE;
    expect(await app.looked()).toEqual(["news", "news"]);
  });
});
