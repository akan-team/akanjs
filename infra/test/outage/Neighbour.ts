import { FreePort } from "./FreePort";

type NeighbourKind = "postgres" | "redis";

/** A backend in a container of its own, which a case takes away and gives back. */
export class Neighbour {
  /** What Postgres gives out in all. */
  static readonly connections = 40;
  static readonly #images: Record<NeighbourKind, { image: string; port: number; env: string[]; command: string[] }> = {
    postgres: {
      image: "postgres:18",
      port: 5432,
      env: ["POSTGRES_USER=akan", "POSTGRES_PASSWORD=akan", "POSTGRES_DB=akan"],
      command: ["postgres", "-c", `max_connections=${Neighbour.connections}`],
    },
    redis: { image: "redis:8", port: 6379, env: [], command: ["redis-server", "--appendonly", "yes"] },
  };
  readonly name: string;
  readonly #kind: NeighbourKind;
  readonly #port: number;

  private constructor(kind: NeighbourKind, name: string, port: number) {
    this.#kind = kind;
    this.name = name;
    this.#port = port;
  }

  static async open(kind: NeighbourKind) {
    const neighbour = new Neighbour(kind, Neighbour.nameOf(kind), FreePort.next());
    await neighbour.#create();
    return neighbour;
  }

  async #create() {
    const { image, port, env, command } = Neighbour.#images[this.#kind];
    //? A port Docker picks is another one after each start.
    const at = `127.0.0.1:${this.#port}:${port}`;
    //? As process 1 Postgres reaps what `run` left behind, and restarts over one that ended with an error.
    const flags = ["--detach", "--init", "--name", this.name, "--publish", at, ...env.flatMap((one) => ["--env", one])];
    await Neighbour.docker("run", ...flags, image, ...command);
    await this.ready();
  }

  get url() {
    const { postgres, redis } = {
      postgres: `postgres://akan:akan@127.0.0.1:${this.#port}/akan`,
      redis: `redis://127.0.0.1:${this.#port}`,
    };
    return this.#kind === "postgres" ? postgres : redis;
  }

  async ready() {
    const deadline = Date.now() + 60_000;
    const ask =
      this.#kind === "postgres" ? ["pg_isready", "-h", "127.0.0.1", "-U", "akan", "-d", "akan"] : ["redis-cli", "ping"];
    while (!(await Neighbour.#answers("exec", this.name, ...ask))) {
      if (Date.now() > deadline) throw new Error(`${this.name} is not ready`);
      await Bun.sleep(50);
    }
  }

  /** `atOnce` as a machine that is lost, else as a maintenance does. */
  async stop({ atOnce = false } = {}) {
    await Neighbour.docker("stop", "--time", atOnce ? "0" : "10", this.name);
  }

  async start() {
    await Neighbour.docker("start", this.name);
    await this.ready();
  }

  /** Back at the same address, and nothing it held is there. */
  async startEmpty() {
    await this.close();
    await this.#create();
  }

  /** Every connection stays open, new ones are accepted, and nothing answers. */
  async pause() {
    await Neighbour.docker("pause", this.name);
  }

  async resume() {
    await Neighbour.docker("unpause", this.name);
  }

  async run(...command: string[]) {
    return await Neighbour.docker("exec", this.name, ...command);
  }

  async close() {
    await Neighbour.docker("rm", "--force", "--volumes", this.name);
  }

  static nameOf(kind: string) {
    return `${process.env.OUTAGE_PREFIX ?? "akan-outage"}-${process.pid}-${kind}-${crypto.randomUUID().slice(0, 8)}`;
  }

  static async #answers(...args: string[]) {
    return (await Bun.$`docker ${args}`.quiet().nothrow()).exitCode === 0;
  }

  static async docker(...args: string[]) {
    const { exitCode, stdout, stderr } = await Bun.$`docker ${args}`.quiet().nothrow();
    if (exitCode) throw new Error(`docker ${args.join(" ")} ended with ${exitCode}: ${stderr.toString().trim()}`);
    return stdout.toString().trim();
  }
}
