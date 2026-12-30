import { until } from "../../test/until";
import type { LivePlan, PlanAct, PlanWeather } from "./livePlan.fixture";
import { PlanBrowser } from "./PlanBrowser.fixture";
import { type PlanFault, PlanJudge } from "./PlanJudge.fixture";
import { PlanPage, PlanReader } from "./PlanPage.fixture";
import { PlanReads } from "./PlanReads.fixture";
import type { PlanServer } from "./PlanServer.fixture";

/** Plays a plan, waits until all is quiet and says what is wrong on screen by then. */
export class PlanRun {
  static #played = 0;
  static readonly #heldMs = 120;
  static readonly #quietMs = 40;
  readonly #servers: PlanServer[];
  readonly #plan: LivePlan;
  readonly #space = `s${process.pid}x${PlanRun.#played++}e`;
  readonly #ids = new Map<string, string>();
  readonly #pages: PlanPage[] = [];
  readonly #acting = new Set<Promise<unknown>>();
  #serving: Promise<void> = Promise.resolve();

  constructor(servers: PlanServer[], plan: LivePlan) {
    this.#servers = servers;
    this.#plan = plan;
  }

  async fault({ patienceMs = 6_000 }: { patienceMs?: number } = {}): Promise<PlanFault | null> {
    const { model, rows, pages, isSettled, steps } = this.#plan;
    const origins = this.#servers.map(({ origin }) => origin);
    const reader = new PlanReader(model, origins[0]);
    const judge = new PlanJudge(this.#plan, origins, this.#space, this.#ids);
    try {
      for (const [name, data] of Object.entries(rows)) this.#ids.set(name, await reader.create(data, this.#space));
      for (const idx of pages.keys())
        this.#pages.push(await PlanPage.open(this.#plan, idx, this.#serverOf(idx).port, this.#space, this.#ids));
      if (isSettled) await this.#started();
      for (const { page, act, waits, after } of steps) {
        const acting = this.#act(page, act);
        if (waits) await acting;
        if (after) await Bun.sleep(after);
      }
      await this.#calm();
      const fault = await this.#settled(async () => await judge.fault(this.#pages), patienceMs);
      if (fault) return fault;
      const readFault = PlanReads.fault(this.#plan, this.#pages);
      if (readFault) return readFault;
      await Promise.all(this.#pages.map((page) => page.readAgain()));
      const late = await judge.fault(this.#pages, { isFresh: true });
      if (late) return late;
      for (const page of this.#pages) page.leave();
      return await this.#settled(async () => await judge.fault(this.#pages), patienceMs);
    } finally {
      PlanBrowser.show(true);
      await this.#serving;
      await Promise.all(this.#pages.map((page) => page.close()));
    }
  }

  async #started() {
    await until(() => this.#pages.every(({ isInRooms }) => isInRooms), 5_000, 5);
    //? A server's answer that rows were written since a list was read sets a read off at once.
    const readSoFar = () => this.#pages.reduce((sum, { line }) => sum + line.reads.length, 0);
    for (let before = -1; before !== readSoFar(); await Bun.sleep(PlanRun.#quietMs)) before = readSoFar();
    for (const { line } of this.#pages) line.forget();
  }

  #act(page: number | undefined, act: LivePlan["steps"][number]["act"]) {
    if (page === undefined) return this.#weather(act as PlanWeather);
    const on = this.#pages[page];
    const acting = Promise.resolve(on.act(act as PlanAct)).catch(
      (error: unknown) => void on.failures.push(`${act.do}: ${error instanceof Error ? error.message : error}`),
    );
    this.#acting.add(acting);
    void acting.then(() => this.#acting.delete(acting));
    return acting;
  }

  /** A person comes back to the server they had, and two people may have one each. */
  #serverOf(idx: number) {
    return this.#servers[idx % this.#servers.length];
  }

  #weather({ do: what, on = 0 }: PlanWeather) {
    if (what === "sleep" || what === "wake") PlanBrowser.show(what === "wake");
    else
      this.#serving = this.#serving.then(async () => {
        const server = this.#serverOf(on);
        await server.stop(what === "crash" ? "SIGKILL" : "SIGTERM");
        await server.start();
      });
    return this.#serving;
  }

  async #calm() {
    await this.#serving;
    for (const { line } of this.#pages) {
      line.accept();
      Object.assign(line, { lagMs: 0, tardyMs: 0 });
    }
    //? Past the moment within which a socket that was heard from is not asked whether it still is there.
    await Bun.sleep(80);
    PlanBrowser.show(true);
    PlanBrowser.lineIsBack();
    await Promise.race([Promise.all(this.#acting), Bun.sleep(5_000)]);
  }

  /** The fault that stays; a list may still be read again for some time after the last event. */
  async #settled(look: () => Promise<PlanFault | null>, patienceMs: number): Promise<PlanFault | null> {
    let last: PlanFault | null = null;
    let quietSince = 0;
    const isSettled = async () => {
      last = await look();
      if (last) quietSince = 0;
      else quietSince ||= performance.now();
      return !!quietSince && performance.now() - quietSince >= PlanRun.#heldMs;
    };
    await until(isSettled, patienceMs, 15).catch((error: unknown) => {
      if (!last) throw error;
    });
    return last;
  }
}
