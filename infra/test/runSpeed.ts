import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { cpus } from "node:os";
import path from "node:path";
import { type LoadPlan, type LoadSeen, speedCases } from "./speed/speedCases";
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
 *
 * It judges nothing: it exits non-zero only when a server fails to start or an answer fails.
 */
class SpeedRun {
  static readonly #warmupMs = 500;

  readonly #builds: { name: string; folder: string }[];
  readonly #servers: SpeedMode[];
  readonly #cases: string[];
  readonly #rounds: number;
  readonly #seconds: number;
  readonly #write: string | null;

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
  }

  async run() {
    if (!this.#builds.length) throw new Error("Name a build's folder: dist/apps/minimal, or before=<folder>.");
    const servers = new Map<string, SpeedServer>();
    const rounds: SpeedRound[] = [];
    try {
      for (const { name, folder } of this.#builds)
        for (const mode of this.#servers) {
          const side = mode === "direct" ? "direct" : `gateway, ${mode} replica${mode === 1 ? "" : "s"}`;
          servers.set(
            name ? `${name}: ${side}` : side,
            await SpeedServer.start(folder, mode, SpeedRun.#cores().servers),
          );
        }
      for (let round = 0; round <= this.#rounds; round += 1) {
        const sides = [...servers];
        if (round && round % 2 === 0) sides.reverse();
        for (const suite of this.#cases)
          for (const [side, server] of sides) {
            const seen = await this.#measure(suite, server);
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

  async #measure(suite: string, server: SpeedServer) {
    const planOf = speedCases.get(suite);
    if (!planOf) throw new Error(`No case is named ${suite}: ${[...speedCases.keys()].join(", ")}`);
    const before = await server.cpu();
    const seen = await SpeedRun.#load(
      planOf(server.origin, { warmupMs: SpeedRun.#warmupMs, measureMs: this.#seconds * 1000 }),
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
    const text = `${head}\n\n${SpeedReport.of(rounds)}\n`;
    console.info(text);
    if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, text);
    if (!this.#write) return;
    await mkdir(path.dirname(path.resolve(this.#write)), { recursive: true });
    await writeFile(this.#write, `${JSON.stringify({ head, rounds }, null, 2)}\n`);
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
