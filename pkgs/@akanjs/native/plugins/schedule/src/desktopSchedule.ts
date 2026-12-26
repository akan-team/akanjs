import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type DesktopBackground, desktopBackgroundFor } from "../../../packages/desktop/src/background.ts";
import { makePrivateDir } from "../../../packages/desktop/src/paths.ts";
import type { DesktopContext } from "../../../packages/desktop/src/plugin.ts";
import type { ScheduleState } from "./index.ts";

const MINUTE = 60_000;
const CHARGING_LIMIT = 5 * MINUTE;

export interface DesktopScheduleOptions {
  now: () => number;
  /** The page in front loads first. */
  startAfter: number;
  /** A timer stands still while the computer sleeps, so the clock is looked at instead of waited for. */
  lookEvery: number;
}

/** `since`: when the name was first seen, which its first run counts from. */
type Times = Record<string, { since: number; last?: number }>;

export class DesktopSchedule {
  readonly #options: DesktopScheduleOptions;
  readonly #dir: string;
  #times: Times = {};
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(ctx: DesktopContext, options: DesktopScheduleOptions) {
    this.#options = options;
    // A debug build runs beside the release app, which has the same folder.
    this.#dir = join(ctx.appLocalDataDir, ctx.dev ? "schedule-dev" : "schedule");
  }

  open() {
    this.#times = this.#read();
    this.#timer = setTimeout(() => void this.#look(), this.#options.startAfter);
  }

  close() {
    clearTimeout(this.#timer);
    this.#timer = undefined;
  }

  list(): ScheduleState[] {
    return Object.entries(desktopBackgroundFor("schedule")?.schedule ?? {}).map(
      ([name, { every, charging = false }]) => {
        const last = this.#times[name]?.last;
        return { name, every, charging, ...(last === undefined ? {} : { last }) };
      },
    );
  }

  async #look() {
    const page = desktopBackgroundFor("schedule");
    if (!page) return;
    this.#keepOnly(Object.keys(page.schedule));
    for (const { name, every, charging } of this.list())
      if (this.#isDue(name, every)) await this.#run(page, name, charging);
    if (this.#timer) this.#timer = setTimeout(() => void this.#look(), this.#options.lookEvery);
  }

  #isDue(name: string, every: number) {
    const now = this.#options.now();
    const { since, last = since } = this.#times[name] ?? { since: now };
    // A clock that was set back would keep it waiting.
    return now - last >= every * MINUTE || last > now;
  }

  async #run(page: DesktopBackground, name: string, charging: boolean) {
    this.#times[name] = { since: this.#options.now(), ...this.#times[name], last: this.#options.now() };
    this.#save();
    await page.run({ kind: "schedule", name, data: {}, ...(charging ? { limitMs: CHARGING_LIMIT } : {}) });
  }

  #keepOnly(names: string[]) {
    const known = Object.keys(this.#times);
    if (names.length === known.length && names.every((name) => known.includes(name))) return;
    this.#times = Object.fromEntries(names.map((name) => [name, this.#times[name] ?? { since: this.#options.now() }]));
    this.#save();
  }

  #read(): Times {
    try {
      return JSON.parse(readFileSync(join(this.#dir, "times.json"), "utf8")) as Times;
    } catch {
      return {};
    }
  }

  #save() {
    makePrivateDir(this.#dir);
    const file = join(this.#dir, "times.json");
    writeFileSync(`${file}.new`, JSON.stringify(this.#times), { mode: 0o600 });
    renameSync(`${file}.new`, file);
  }
}
