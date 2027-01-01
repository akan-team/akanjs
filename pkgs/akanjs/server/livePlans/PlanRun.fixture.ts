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
  static readonly #refusedMs = 200;
  readonly #servers: PlanServer[];
  readonly #plan: LivePlan;
  readonly #space = `s${process.pid}x${PlanRun.#played++}e`;
  readonly #ids = new Map<string, string>();
  readonly #pages: PlanPage[] = [];
  readonly #acting = new Set<Promise<unknown>>();
  #serving: Promise<void> = Promise.resolve();
  /** How long the plan waits for any one thing. */
  #mostMs = 0;

  constructor(servers: PlanServer[], plan: LivePlan) {
    this.#servers = servers;
    this.#plan = plan;
  }

  async fault({ patienceMs = 6_000 }: { patienceMs?: number } = {}): Promise<PlanFault | null> {
    const { model, rows, isSettled, steps } = this.#plan;
    this.#mostMs = 5 * patienceMs;
    const origins = this.#servers.map(({ origin }) => origin);
    const reader = new PlanReader(model, origins[0]);
    const judge = new PlanJudge(this.#plan, origins, this.#space, this.#ids);
    try {
      for (const [name, data] of Object.entries(rows))
        this.#ids.set(name, await this.#inTime("a row to be stored", reader.create(data, this.#space)));
      await this.#inTime("the pages to open", this.#open());
      if (isSettled) await this.#started();
      for (const { page, act, waits, after } of steps) {
        const acting = this.#act(page, act);
        if (waits) await this.#answered(page, act.do, acting);
        if (after) await Bun.sleep(after);
      }
      await this.#calm();
      const fault = await this.#settled(async () => await judge.fault(this.#pages), patienceMs);
      if (fault) return fault;
      const readFault = PlanReads.fault(this.#plan, this.#pages);
      if (readFault) return readFault;
      await this.#inTime("the lists to be read again", Promise.all(this.#pages.map((page) => page.readAgain())));
      const late = await judge.fault(this.#pages, { isFresh: true });
      if (late) return late;
      for (const page of this.#pages) page.leave();
      return await this.#settled(async () => await judge.fault(this.#pages), patienceMs);
    } finally {
      PlanBrowser.show(true);
      await this.#serving;
      await this.#inTime("the pages to close", Promise.all(this.#pages.map((page) => page.close())));
    }
  }

  async #inTime<Answer>(what: string, answer: Promise<Answer>): Promise<Answer> {
    const { promise: late, reject } = Promise.withResolvers<never>();
    const timer = setTimeout(() => reject(new Error(`the plan waited too long for ${what}`)), this.#mostMs);
    return await Promise.race([answer, late]).finally(() => clearTimeout(timer));
  }

  /** What a page reads until it is answered ends at a refused line only once the plan is over, so the plan goes on. */
  async #answered(page = 0, what: string, acting: Promise<unknown>) {
    if (this.#pages[page].line.isRefusing) await Promise.race([acting, Bun.sleep(PlanRun.#refusedMs)]);
    else await this.#inTime(`the answer to ${what}`, acting);
  }

  async #open() {
    for (const idx of this.#plan.pages.keys())
      this.#pages.push(await PlanPage.open(this.#plan, idx, this.#serverOf(idx).port, this.#space, this.#ids));
  }

  async #started() {
    const areInRooms = () => this.#pages.every(({ isInRooms }) => isInRooms);
    await this.#inTime("the lists to be in their rooms", until(areInRooms, 2 * this.#mostMs, 5));
    //? A server's answer that rows were written since a list was read sets a read off at once.
    const readSoFar = () => this.#pages.reduce((sum, { line }) => sum + line.reads.length, 0);
    let before = -1;
    const isQuiet = () => before === (before = readSoFar());
    await this.#inTime("the first reads to end", until(isQuiet, 2 * this.#mostMs, PlanRun.#quietMs));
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
    await this.#inTime("the last answers", Promise.all(this.#acting));
  }

  /** The fault that stays; a list may still be read again for some time after the last event. */
  async #settled(look: () => Promise<PlanFault | null>, patienceMs: number): Promise<PlanFault | null> {
    let last: PlanFault | null = null;
    let quietSince = 0;
    const isSettled = async () => {
      last = await this.#inTime("what the server holds", look());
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
