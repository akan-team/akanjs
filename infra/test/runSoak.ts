import { appendFile } from "node:fs/promises";
import path from "node:path";
import { apiLoops } from "./soak/apiLoops";
import type { SoakReading } from "./soak/probe";
import { SoakGrowth, type SoakMeasure } from "./soak/SoakGrowth";
import { pageLoops, type SoakLoop } from "./soak/soakLoops";
import { SoakServer } from "./soak/SoakServer";

/**
 * What a server still holds of a visitor who is gone. Each loop is one thing visitors do; it runs a batch to warm up
 * and then as many again a few times over, and after each the clock of every process runs 12 minutes ahead, the heap is
 * collected and what is left is counted. What grows with every batch grows for good. A loop past a limit is run again
 * with four times the visits, which divides what is noise by four and leaves a leak as it is.
 *
 *   bun infra/test/runSoak.ts dist/apps/minimal        a build behind its gateway, and the signals of libs/shared
 *     --servers=build,api    one of the two alone
 *     --only=page,upload     the loops whose name holds one of these
 *     --visits=100           in one batch
 *     --batches=4            that are counted
 *     --holders              also names the places whose maps and sets grew; slow, for looking into one loop
 */
class SoakRun {
  static readonly #limits: Partial<Record<SoakMeasure, number>> = { objects: 0.5, files: 0.05, timers: 0.05 };
  //? Past the 90 days an OAuth client nobody comes back with is kept.
  static readonly #keptAfterMs = 100 * 86_400_000;
  //? The last turn of each schedule stays.
  static readonly #keptEntries = 20;
  static readonly #columns: [SoakMeasure, digits: number][] = [
    ["objects", 2],
    ["heapBytes", 0],
    ["nativeBytes", 0],
    ["files", 2],
    ["timers", 2],
  ];
  readonly #folder: string;
  readonly #servers: string[];
  readonly #only: string[];
  readonly #visits: number;
  readonly #batches: number;
  readonly #holders: boolean;
  readonly #rows: string[] = [];
  readonly #beyond: string[] = [];
  #next = 1;

  constructor(args: string[]) {
    const option = (name: string) => args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
    const folder = args.find((arg) => !arg.startsWith("--"));
    if (!folder) throw new Error("Name a build's folder: dist/apps/minimal.");
    this.#folder = path.resolve(folder);
    this.#servers = option("servers")?.split(",") ?? ["build", "api"];
    this.#only = option("only")?.split(",") ?? [];
    this.#visits = Number(option("visits") ?? 100);
    this.#batches = Number(option("batches") ?? 4);
    this.#holders = args.includes("--holders");
  }

  /** With `AKAN_TEST_REDIS_URL` the signals keep their cache, queue and rooms there. */
  static #redis(): Record<string, string> {
    const url = process.env.AKAN_TEST_REDIS_URL;
    return url ? { AKAN_DATABASE_MODE: "multiple", REDIS_URI: url } : {};
  }

  async run() {
    const holders = this.#holders;
    if (this.#servers.includes("build"))
      await this.#visit(await SoakServer.ofBuild(this.#folder, { holders }), pageLoops);
    if (this.#servers.includes("api")) {
      const redis = SoakRun.#redis();
      const isStoreRead = !Object.keys(redis).length;
      await this.#visit(await SoakServer.ofApi({ holders, env: redis }), apiLoops, isStoreRead);
    }
    const text = [
      `What one visit leaves in each process, by the middle of ${this.#batches} batches of ${this.#visits} (four times as many where it says again), 12 minutes later:`,
      "",
      "| visit | process | objects | heap B | native B | files | timers |",
      "| --- | --- | ---: | ---: | ---: | ---: | ---: |",
      ...this.#rows,
      "",
    ].join("\n");
    if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, text);
    for (const what of this.#beyond) console.error(`[soak] GROWS: ${what}`);
    if (this.#beyond.length) process.exitCode = 1;
    else console.info(`[soak] ok: nothing grows with its visitors, in ${this.#rows.length} rows`);
  }

  async #visit(server: SoakServer, loopsOf: (origin: string) => Promise<SoakLoop[]>, isStoreRead = false) {
    try {
      for (const loop of await loopsOf(server.origin)) {
        if (this.#only.length && !this.#only.some((part) => loop.name.includes(part))) continue;
        const growths = await this.#measure(server, loop, this.#visits);
        for (const growth of growths) this.#tell(loop, growth);
        if (!growths.some((growth) => SoakRun.#beyondOf(growth).length)) continue;
        const again = { ...loop, name: `${loop.name}, again` };
        for (const growth of await this.#measure(server, again, this.#visits * 4)) {
          this.#tell(again, growth);
          for (const [measure, digits] of SoakRun.#beyondOf(growth))
            this.#beyond.push(
              `"${loop.name}" leaves ${growth.of(measure).toFixed(digits)} ${measure} a visit in ${growth.role}`,
            );
        }
      }
      if (isStoreRead) await this.#tellKept(server);
    } finally {
      await server.end();
    }
  }

  static #beyondOf(growth: SoakGrowth) {
    return SoakRun.#columns.filter(([measure]) => growth.of(measure) > (SoakRun.#limits[measure] ?? Infinity));
  }

  async #measure(server: SoakServer, loop: SoakLoop, visits: number): Promise<SoakGrowth[]> {
    const readings = new Map<number, SoakReading[]>();
    for (let batch = 0; batch <= this.#batches; batch += 1) {
      await this.#batch(loop, visits);
      for (const [pid, reading] of await server.read()) readings.set(pid, [...(readings.get(pid) ?? []), reading]);
    }
    const whole = [...readings.values()].filter(({ length }) => length === this.#batches + 1);
    if (whole.length !== readings.size) throw new Error(`a process came or went during "${loop.name}"`);
    return whole.map((of) => new SoakGrowth(of, visits));
  }

  async #batch({ name, width, visit }: SoakLoop, visits: number) {
    const end = this.#next + visits;
    const visitor = async () => {
      while (this.#next < end) await visit(this.#next++);
    };
    await Promise.all(Array.from({ length: width }, visitor)).catch((error) => {
      throw new Error(`"${name}" failed: ${error instanceof Error ? error.message : String(error)}`);
    });
    //? The last visitors are gone; the server has yet to hear of it.
    await Bun.sleep(300);
  }

  async #tellKept(server: SoakServer) {
    const days = SoakRun.#keptAfterMs / 86_400_000;
    for (const [place, count] of Object.entries(await server.keptAfter(SoakRun.#keptAfterMs))) {
      console.info(`[soak] ${`${place}, ${days} days later`.padEnd(48)} ${count} entries`);
      if (count > SoakRun.#keptEntries) this.#beyond.push(`${count} entries are still in ${place} after ${days} days`);
    }
  }

  #tell({ name }: SoakLoop, growth: SoakGrowth) {
    const cells = SoakRun.#columns.map(([measure, digits]) => growth.of(measure).toFixed(digits));
    this.#rows.push(`| ${[name, growth.role, ...cells].join(" | ")} |`);
    console.info(
      `[soak] ${name.padEnd(48)} ${growth.role.padEnd(10)} ${cells.map((cell) => cell.padStart(8)).join("")}`,
    );
    if (!SoakRun.#beyondOf(growth).length && !this.#holders) return;
    const types = growth.types().map(([type, perVisit]) => `${type} ${perVisit.toFixed(2)}`);
    if (this.#holders)
      for (const measure of ["objects", "heapBytes", "nativeBytes"] as const)
        console.info(
          `         ${measure} by batch: ${growth
            .each(measure)
            .map((value) => value.toFixed(1))
            .join(", ")}`,
        );
    if (types.length) console.info(`         ${types.join(", ")}`);
    for (const holder of growth.holders()) console.info(`         ${holder}`);
  }
}

try {
  await new SoakRun(process.argv.slice(2)).run();
} catch (error) {
  console.error(`[soak] FAILED: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
