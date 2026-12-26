import { closeSync, openSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { FreePort } from "../outage/FreePort";

export type SideName = "old" | "new";

export const otherSide: Record<SideName, SideName> = { old: "new", new: "old" };

interface SideOptions {
  /** `dist/apps/<app>` of a build. */
  build: string;
  /** Where its log and, on SQLite, its database go. */
  folder: string;
  env: Record<string, string>;
}

/** A server of one of the two versions, started from its build as an image starts it. */
export class Side {
  static readonly #bootMs = 60_000;
  static readonly #jwtSecret = "two-versions-".padEnd(48, "x");
  readonly name: SideName;
  readonly origin: string;
  readonly #build: string;
  readonly #folder: string;
  readonly #env: Record<string, string>;
  #proc: Bun.Subprocess | null = null;

  constructor(name: SideName, { build, folder, env }: SideOptions) {
    const port = FreePort.next();
    this.name = name;
    this.origin = `http://127.0.0.1:${port}`;
    this.#build = build;
    this.#folder = folder;
    this.#env = {
      PATH: process.env.PATH ?? "",
      HOME: process.env.HOME ?? "",
      TMPDIR: process.env.TMPDIR ?? "/tmp",
      PORT: String(port),
      AKAN_WS_BASE_PORT: String(FreePort.next()),
      AKAN_PUBLIC_OPERATION_MODE: "local",
      AKAN_REPLICA: "0,0,1",
      AKAN_SOLO: "true",
      JWT_SECRET: Side.#jwtSecret,
      MASTER_EMAILCODE: "135790",
      //? Where a file is stored without a bucket; `AKAN_SQLITE_DIR` names the database's own place.
      AKAN_WORKSPACE_ROOT: folder,
      SIDE: name,
      SIDES_LOG: path.join(folder, "said.jsonl"),
      ...env,
    };
  }

  /** The build itself is run: a copy elsewhere would not find the one React of its `node_modules`. */
  async start() {
    await mkdir(this.#folder, { recursive: true });
    const log = openSync(this.#logFile, "a");
    this.#proc = Bun.spawn([process.execPath, "main.js"], {
      cwd: this.#build,
      env: this.#env,
      stdin: "ignore",
      stdout: log,
      stderr: log,
    });
    closeSync(log);
    const deadline = Date.now() + Side.#bootMs;
    while (!(await this.#isReady())) {
      if (this.#proc.exitCode !== null || Date.now() > deadline)
        throw new Error(`the ${this.name} side did not start:\n${await this.log()}`);
      await Bun.sleep(50);
    }
    return this;
  }

  async #isReady() {
    const answer = await fetch(`${this.origin}/_akan/app/ready`).catch(() => null);
    return answer?.status === 200;
  }

  get #logFile() {
    return path.join(this.#folder, `${this.name}.log`);
  }

  async log() {
    return Bun.stripANSI(await readFile(this.#logFile, "utf8").catch(() => ""));
  }

  /** What `docker run <image> bun main.js ops …` is, beside the server. */
  async ops(...args: string[]) {
    const proc = Bun.spawn([process.execPath, "main.js", "ops", ...args], {
      cwd: this.#build,
      env: this.#env,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr] = await Promise.all([proc.stdout.text(), proc.stderr.text()]);
    return { exitCode: await proc.exited, stdout: Bun.stripANSI(stdout), stderr: Bun.stripANSI(stderr) };
  }

  async stop() {
    this.#proc?.kill("SIGTERM");
    await this.#proc?.exited;
    this.#proc = null;
  }
}
