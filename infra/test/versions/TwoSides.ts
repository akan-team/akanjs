import { readFileSync } from "node:fs";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Neighbour } from "../outage/Neighbour";
import { Opened } from "../outage/OutageCases";
import { Balancer } from "./Balancer";
import { Side, type SideName } from "./Side";
import { type BuildName, SidesWorkspace } from "./SidesWorkspace";

export interface SideAnswer<T> {
  status: number;
  data: T;
  headers: Headers;
}

export interface Row {
  id: string;
  /** The key of a refusal. */
  error?: string;
  [field: string]: unknown;
}

interface Said {
  side: SideName;
  what: string;
  value: unknown;
}

interface SidesOver {
  env: Record<string, string>;
  builds: Record<SideName, BuildName>;
  postgres: Neighbour | null;
}

/** One app built with the last release and with this tree, over the same database, queue and files. */
export class TwoSides {
  static readonly #builds = process.env.AKAN_TWO_VERSIONS ?? "";
  /** Whether the cases run here: `runVersions.ts` makes both builds and names their folder. */
  static readonly areBuilt = !!TwoSides.#builds;
  readonly old: Side;
  readonly new: Side;
  readonly balancer: Balancer;
  readonly folder: string;
  readonly #opened: Opened;
  readonly #postgres: Neighbour | null;

  private constructor(folder: string, opened: Opened, { env, builds, postgres }: SidesOver) {
    this.folder = folder;
    this.#opened = opened;
    this.#postgres = postgres;
    const sideOf = (name: SideName) => new Side(name, { build: TwoSides.buildOf(builds[name]), folder, env });
    this.old = sideOf("old");
    this.new = sideOf("new");
    this.balancer = new Balancer(this);
  }

  static async open(
    mode: "single" | "cluster",
    { builds = { old: "old", new: "new" }, env: more = {} }: Partial<Pick<SidesOver, "builds" | "env">> = {},
  ) {
    const opened = new Opened();
    const folder = await realpath(await mkdtemp(path.join(tmpdir(), "akan-two-")));
    await opened.add(Promise.resolve({ close: async () => await rm(folder, { recursive: true, force: true }) }));
    if (mode === "single") {
      const env = { AKAN_DATABASE_MODE: mode, AKAN_SQLITE_DIR: path.join(folder, "data"), ...more };
      return new TwoSides(folder, opened, { env, builds, postgres: null });
    }
    const [postgres, redis] = await Promise.all([
      opened.add(Neighbour.open("postgres")),
      opened.add(Neighbour.open("redis")),
    ]);
    const env = { AKAN_DATABASE_MODE: mode, POSTGRES_URL: postgres.url, REDIS_URI: redis.url, ...more };
    return new TwoSides(folder, opened, { env, builds, postgres });
  }

  static buildOf(name: BuildName) {
    return SidesWorkspace.buildOf(TwoSides.#builds, name);
  }

  /** Whether the release that runs beside this tree is younger than `version`. */
  static isReleasedAfter(version: string) {
    const manifest = path.join(TwoSides.#builds, "old/node_modules/akanjs/package.json");
    const { version: released } = JSON.parse(readFileSync(manifest, "utf8")) as { version: string };
    return Bun.semver.order(released, version) > 0;
  }

  get postgres() {
    if (!this.#postgres) throw new Error("the two sides are over SQLite");
    return this.#postgres;
  }

  async startBoth() {
    await this.old.start();
    await this.new.start();
  }

  async ask<T = Row>(
    name: SideName,
    route: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<SideAnswer<T>> {
    const answer = await fetch(`${this[name].origin}/api/${route}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await answer.text();
    return { status: answer.status, data: (text ? JSON.parse(text) : null) as T, headers: answer.headers };
  }

  async addParcel(name: SideName, title: string, shelf: string) {
    const stop = { place: "gate", at: new Date(), weights: { kg: 2 }, note: null };
    const parcel = { title, shelf, status: "waiting", tags: ["a"], weights: { kg: 1 }, stops: [stop] };
    const { status, data } = await this.ask(name, "parcel/createParcel", { data: parcel });
    if (status !== 200) throw new Error(`the ${name} side refused a parcel with ${status}: ${JSON.stringify(data)}`);
    return data;
  }

  async titlesOn(name: SideName, shelf: string) {
    const { data } = await this.ask<Row[]>(name, `parcel/parcelListOnShelf/${shelf}?limit=500`);
    return data.map(({ title }) => String(title)).sort();
  }

  /** `main.js ops …` of one side's image. */
  async ops(name: SideName, ...args: string[]) {
    const { exitCode, stdout, stderr } = await this[name].ops(...args);
    if (exitCode) throw new Error(`ops ${args.join(" ")} of the ${name} side ended with ${exitCode}:\n${stderr}`);
    return stdout;
  }

  /** What the jobs, the interval and the cron of either side told. */
  async said(what: RegExp) {
    const text = await readFile(path.join(this.folder, "said.jsonl"), "utf8").catch(() => "");
    const lines = text.split("\n").filter(Boolean);
    return lines.map((line) => JSON.parse(line) as Said).filter((said) => what.test(said.what));
  }

  async close() {
    await this.balancer.close();
    await Promise.all([this.old.stop(), this.new.stop()]);
    await this.#opened.close();
  }
}
