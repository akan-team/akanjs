import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { cpus } from "node:os";
import path from "node:path";
import { type LoadPlan, type LoadSeen, speedCases, storedCases } from "./speed/speedCases";
import { type SpeedPair, SpeedRatio } from "./speed/SpeedRatio";
import { SpeedReport, type SpeedRound } from "./speed/SpeedReport";
import { type SpeedMode, SpeedServer } from "./speed/SpeedServer";

/**
 * What a request costs, by latency at a fixed rate and by CPU time: one build served directly and behind the gateway,
 * or several builds side by side. Every server runs for the whole measurement and they take turns, a round each, so a
 * slow minute of the machine meets all of them; the first round warms them up and is not counted.
 *
 *   bun infra/test/runSpeed.ts dist/apps/minimal                     direct, and the gateway with one and two replicas
 *   bun infra/test/runSpeed.ts before=<build> after=<build>          the same of two builds
 *     --servers=direct,1,2     which servers of each build (a number is the gateway's replicas)
 *     --cases=json,page        which of infra/test/speed/speedCases.ts
 *     --rounds=5 --seconds=8   how many counted rounds, and how long a case runs in one
 *     --write=<file>           every round as JSON
 *     --limit=1.15             of two builds: also what the second costs in times the first
 *
 * It exits non-zero when a server fails to start or an answer fails and, given a limit, when the p50 or the CPU time of
 * a case is beyond it in the middle round. Without one it judges nothing.
 */
class SpeedRun {
  static readonly #warmupMs = 500;

  readonly #builds: { name: string; folder: string }[];
  readonly #servers: SpeedMode[];
  readonly #cases: string[];
  readonly #rounds: number;
  readonly #seconds: number;
  readonly #write: string | null;
  readonly #limit: number | null;

  constructor(args: string[]) {
    const option = (name: string) => args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
    this.#builds = args
      .filter((arg) => !arg.startsWith("--"))
      .map((arg) => {
        const at = arg.indexOf("=");
        return { name: arg.slice(0, Math.max(at, 0)), folder: path.resolve(arg.slice(at + 1)) };
      });
    this.#servers = (option("servers") ?? "direct,1,2")
      .split(",")
      .map((server) => (server === "direct" ? server : Number(server)));
    this.#cases = option("cases")?.split(",") ?? [...speedCases.keys()];
    this.#rounds = Number(option("rounds") ?? 5);
    this.#seconds = Number(option("seconds") ?? 8);
    this.#write = option("write") ?? null;
    this.#limit = option("limit") ? Number(option("limit")) : null;
  }

  async run() {
    if (!this.#builds.length) throw new Error("Name a build's folder: dist/apps/minimal, or before=<folder>.");
    if (this.#limit && (this.#builds.length !== 2 || this.#builds.some(({ name }) => !name)))
      throw new Error("A limit is between two builds, each with a name: before=<folder> after=<folder>.");
    const servers = new Map<string, SpeedServer>();
    const memoIds = new Map<SpeedServer, string>();
    const rounds: SpeedRound[] = [];
    try {
      for (const { name, folder } of this.#builds)
        for (const mode of this.#servers) {
          const server = await SpeedServer.start(folder, mode, SpeedRun.#cores().servers);
          servers.set(SpeedRun.#sideOf(name, mode), server);
          if (this.#cases.some((suite) => storedCases.has(suite))) memoIds.set(server, await server.fill());
        }
      for (let round = 0; round <= this.#rounds; round += 1) {
        const sides = [...servers];
        if (round && round % 2 === 0) sides.reverse();
        for (const suite of this.#cases)
          for (const [side, server] of sides) {
            const seen = await this.#measure(suite, server, memoIds.get(server) ?? "");
            if (round) rounds.push({ suite, side, round, ...seen });
          }
        console.info(`[speed] ${round ? `round ${round} of ${this.#rounds}` : "warm-up round"} is done`);
      }
    } finally {
      for (const server of servers.values()) await server.stop();
    }
    await this.#tell(rounds);
    if (rounds.some(({ failed }) => failed)) process.exitCode = 1;
  }

  static #serverOf(mode: SpeedMode) {
    return mode === "direct" ? "direct" : `gateway, ${mode} replica${mode === 1 ? "" : "s"}`;
  }

  static #sideOf(build: string, mode: SpeedMode) {
    return build ? `${build}: ${SpeedRun.#serverOf(mode)}` : SpeedRun.#serverOf(mode);
  }

  async #measure(suite: string, server: SpeedServer, memoId: string) {
    const planOf = speedCases.get(suite);
    if (!planOf) throw new Error(`No case is named ${suite}: ${[...speedCases.keys()].join(", ")}`);
    const before = await server.cpu();
    const seen = await SpeedRun.#load(
      planOf(server.origin, { warmupMs: SpeedRun.#warmupMs, measureMs: this.#seconds * 1000 }, memoId),
    );
    const after = await server.cpu();
    //? Milliseconds for one answer are seconds for a thousand.
    const each = (used: number) => used / Math.max(seen.count, 1);
    return {
      p50: seen.p50,
      p99: seen.p99,
      failed: seen.failed,
      front: each(after.front - before.front),
      behind: each(after.behind - before.behind),
    };
  }

  async #tell(rounds: SpeedRound[]) {
    const head = `${cpus().length} × ${cpus()[0]?.model.trim()}, Bun ${Bun.version}, ${process.platform}. Each cell: the median round (lowest–highest) of ${this.#rounds}.`;
    const judged = this.#limit ? this.#judge(rounds, this.#limit) : null;
    const text = `${[judged?.text, head, SpeedReport.of(rounds)].filter(Boolean).join("\n\n")}\n`;
    console.info(text);
    if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, text);
    if (!this.#write) return;
    await mkdir(path.dirname(path.resolve(this.#write)), { recursive: true });
    await writeFile(this.#write, `${JSON.stringify({ head, ...judged?.kept, rounds }, null, 2)}\n`);
  }

  #judge(rounds: SpeedRound[], limit: number) {
    const [before = "", after = ""] = this.#builds.map(({ name }) => name);
    const pairs = this.#servers.map((mode): SpeedPair => ({
      server: SpeedRun.#serverOf(mode),
      before: SpeedRun.#sideOf(before, mode),
      after: SpeedRun.#sideOf(after, mode),
    }));
    const ratios = SpeedRatio.of(rounds, pairs);
    const beyond = SpeedRatio.beyond(ratios, limit);
    for (const what of beyond) console.error(`[speed] ${what} what it was at ${before}, beyond ${limit}`);
    if (beyond.length) process.exitCode = 1;
    const title = `What ${after} costs, in times ${before}. Each cell: the median round (lowest–highest); beyond ${limit} is in bold and fails.`;
    return { text: `${title}\n\n${SpeedRatio.table(ratios, limit)}`, kept: { before, after, limit, ratios } };
  }

  static async #load(plan: LoadPlan): Promise<LoadSeen> {
    const script = path.join(import.meta.dir, "speed", "load.ts");
    const { load } = SpeedRun.#cores();
    const proc = Bun.spawn(
      [...(load ? ["taskset", "--cpu-list", load] : []), "bun", "--no-env-file", script, JSON.stringify(plan)],
      { stdout: "pipe", stderr: "inherit" },
    );
    const said = await new Response(proc.stdout).text();
    if ((await proc.exited) !== 0) throw new Error(`the load on ${plan.url} failed`);
    return JSON.parse(said) as LoadSeen;
  }

  /** The load keeps the last core to itself where the system can pin a process, so it takes no time from the servers. */
  static #cores(): { servers: string | null; load: string | null } {
    const count = cpus().length;
    if (process.platform !== "linux" || count < 3) return { servers: null, load: null };
    return { servers: `0-${count - 2}`, load: String(count - 1) };
  }
}

await new SpeedRun(process.argv.slice(2)).run();
