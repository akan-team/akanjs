import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BACKGROUND_PAGE } from "../../../packages/core/src/boot.ts";
import type {
  DesktopBackground,
  DesktopBackgroundOutcome,
  DesktopBackgroundWork,
  DesktopScheduleEntry,
} from "../../../packages/desktop/src/background.ts";
import type { DesktopContext } from "../../../packages/desktop/src/plugin.ts";
import type { DesktopAccountKeeper } from "../../account/src/desktopAccount.ts";
import type { BackgroundTask } from "./index.ts";

const LIMIT = 25_000;

interface Item {
  id: string;
  work: DesktopBackgroundWork;
  done: (outcome: DesktopBackgroundOutcome) => void;
}

/** One piece of work after the other, in a window that is never shown: made for the first, gone after the last. */
export class DesktopRunner implements DesktopBackground, DesktopAccountKeeper {
  readonly #ctx: DesktopContext;
  readonly schedule: Readonly<Record<string, DesktopScheduleEntry>>;
  readonly #handlers: Set<string>;
  readonly #waiting: Item[] = [];
  readonly #opened = new Set<number>();
  #running: Item | null = null;
  #page: Promise<number> | null = null;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #deadline = 0;
  /** The page is loading, on the time of the first item. */
  #loading = false;

  constructor(ctx: DesktopContext, appDir: string) {
    this.#ctx = ctx;
    const { handlers, schedule = {} } = DesktopRunner.#read(appDir);
    this.#handlers = new Set(handlers);
    this.schedule = schedule;
  }

  static #read(appDir: string): { handlers: string[]; schedule?: Record<string, DesktopScheduleEntry> } {
    try {
      return JSON.parse(readFileSync(join(appDir, "_akan", "background.json"), "utf8"));
    } catch {
      return { handlers: [] };
    }
  }

  handles(kind: string) {
    return this.#handlers.has(kind);
  }

  run(work: DesktopBackgroundWork): Promise<DesktopBackgroundOutcome> {
    return new Promise((done) => {
      this.#waiting.push({ id: crypto.randomUUID(), work, done });
      if (!this.#page) this.#load(work);
    });
  }

  async isPage(window: number | undefined) {
    return window !== undefined && window === (await this.#page?.catch(() => undefined));
  }

  async opened(window: number) {
    await this.#page?.catch(() => undefined);
    return this.#opened.has(window);
  }

  next(): BackgroundTask | undefined {
    if (this.#running) {
      this.#broken("its page started over");
      return undefined;
    }
    const item = this.#waiting.shift();
    if (!item) {
      this.#leave();
      return undefined;
    }
    this.#running = item;
    if (this.#loading) this.#loading = false;
    else this.#allow(item.work);
    const { kind, name, data } = item.work;
    return { id: item.id, kind, name, data, limit: Math.max(0, this.#deadline - performance.now()) };
  }

  finish(id: string, outcome: DesktopBackgroundOutcome) {
    const item = this.#running;
    if (item?.id !== id) return;
    this.#running = null;
    clearTimeout(this.#timer);
    item.done(outcome);
  }

  async documentEnded(window: number) {
    const page = this.#page;
    if (page && !this.#loading && window === (await page.catch(() => undefined)) && page === this.#page)
      this.#broken("its page ended");
  }

  close() {
    for (const item of this.#end()) item.done("failed");
  }

  /** Nothing: here every plugin keeps its own until a page heard it. */
  left() {
    return {};
  }

  /** The page is signed in as them, so it goes too. A schedule is the app's: its next turn comes by itself. */
  forget() {
    for (const item of this.#end()) item.done(item.work.kind === "schedule" ? "failed" : "none");
  }

  #end(): Item[] {
    const items = [this.#running, ...this.#waiting.splice(0)].filter((item) => item !== null);
    this.#running = null;
    this.#leave();
    return items;
  }

  #load(work: DesktopBackgroundWork) {
    this.#loading = true;
    this.#allow(work);
    const page = this.#ctx
      .shell("window.create", {
        path: `/${BACKGROUND_PAGE}`,
        visible: false,
        auxiliary: true,
        skipTaskbar: true,
      })
      .then((info) => {
        const { id } = info as { id: number };
        this.#opened.add(id);
        return id;
      });
    this.#page = page;
    page.catch((error: unknown) => {
      if (page === this.#page) this.#broken(String(error));
    });
  }

  #allow({ limitMs = LIMIT }: DesktopBackgroundWork) {
    clearTimeout(this.#timer);
    this.#deadline = performance.now() + limitMs;
    this.#timer = setTimeout(() => this.#broken("its time was over"), limitMs);
  }

  #broken(why: string) {
    const item = this.#running ?? this.#waiting.shift();
    this.#running = null;
    this.#leave();
    if (item) {
      console.warn(`[akan-native] background: ${item.work.kind} failed, ${why}`);
      item.done("failed");
    }
    const next = this.#waiting[0];
    if (next && !this.#page) this.#load(next.work);
  }

  #leave() {
    clearTimeout(this.#timer);
    const page = this.#page;
    this.#page = null;
    this.#loading = false;
    // Its last question is answered first: the answer goes out before the next turn of the loop.
    void page?.then(
      (window) => setTimeout(() => void this.#ctx.shell("window.destroy", { window }).catch(() => {})),
      () => {},
    );
  }
}
