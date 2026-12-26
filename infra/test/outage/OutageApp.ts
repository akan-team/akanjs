import { closeSync, openSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { FreePort } from "./FreePort";
import { SmallDisk } from "./SmallDisk";

export interface OutageAppOptions {
  mode: "single" | "multiple" | "cluster";
  /** Behind the gateway; unset, one process serves by itself. */
  replicas?: number;
  env?: Record<string, string>;
  /** How long Postgres may answer nothing before it counts as away. */
  hangTimeoutMs?: number;
  /** How long a job may go unrenewed before its process counts as dead, in `single`. */
  queueLeaseMs?: number;
  /** Keeps its files on a disk of this many megabytes, in a container of its own. */
  diskMb?: number;
  /** What the app shares with another one: its data folder and the name its keys and channels carry. */
  beside?: OutageApp;
}

export interface OutageAnswer {
  status: number;
  ms: number;
  text: string;
  retryAfter: string | null;
  /** The code of a refusal. */
  code?: string;
}

interface SocketFrame {
  type: string;
  roomId?: string;
  data?: unknown;
}

/** The app of `outageServer.fixture.ts`, run as its own process, and what a caller, a page and a probe see of it. */
export class OutageApp {
  static readonly #bootMs = 60_000;
  static readonly #statusToken = crypto.randomUUID();
  readonly origin: string;
  readonly folder: string;
  readonly name: string;
  #proc!: Bun.Subprocess;
  readonly #env: Record<string, string>;
  readonly #isOwner: boolean;
  readonly #logFile: string;
  #disk: SmallDisk | null = null;

  private constructor(folder: string, name: string, port: number, options: OutageAppOptions) {
    this.folder = folder;
    this.name = name;
    this.origin = `http://127.0.0.1:${port}`;
    this.#isOwner = !options.beside;
    this.#logFile = path.join(folder, `app-${port}.log`);
    const dataDir = options.diskMb ? SmallDisk.dir : path.join(folder, "data");
    const data = {
      workspaceRoot: folder,
      solid: { filePath: path.join(dataDir, "solid.db"), queueLeaseMs: options.queueLeaseMs ?? 30_000 },
      database: {
        sqlite: { filePath: path.join(dataDir, "akan.db"), journalMode: "WAL", busyTimeoutMs: 5000 },
        postgres: { hangTimeoutMs: options.hangTimeoutMs ?? 15_000 },
      },
    };
    this.#env = {
      PATH: process.env.PATH ?? "",
      HOME: process.env.HOME ?? "",
      TMPDIR: process.env.TMPDIR ?? "/tmp",
      NODE_ENV: "production",
      PORT: String(port),
      AKAN_WS_BASE_PORT: String(FreePort.next()),
      AKAN_STATUS_TOKEN: OutageApp.#statusToken,
      AKAN_RSC_WORKER_PATH: path.resolve(import.meta.dir, "../../../pkgs/akanjs/server/worker/rscWorker.tsx"),
      AKAN_PUBLIC_APP_NAME: "outageTest",
      AKAN_PUBLIC_REPO_NAME: name,
      AKAN_PUBLIC_SERVE_DOMAIN: "example.com",
      AKAN_PUBLIC_ENV: "testing",
      AKAN_PUBLIC_OPERATION_MODE: "local",
      AKAN_PUBLIC_LOG_LEVEL: "info",
      AKAN_CSR: "0",
      AKAN_MCP: "false",
      BUN_CONFIG_MAX_HTTP_REQUESTS: "65535",
      AKAN_HTML_RESULT_CACHE: "0",
      AKAN_DATABASE_MODE: options.mode,
      JWT_SECRET: "outage-".padEnd(40, "x"),
      OUTAGE_ENV: JSON.stringify(data),
      OUTAGE_LOG: path.join(folder, "jobs.log"),
      OUTAGE_REPLICAS: String(options.replicas ?? 0),
      ...options.env,
    };
  }

  static async start(options: OutageAppOptions) {
    const { beside } = options;
    const folder = beside?.folder ?? (await realpath(await mkdtemp(path.join(tmpdir(), "akan-out-"))));
    const name = beside?.name ?? `outage${process.pid}${crypto.randomUUID().slice(0, 8)}`;
    const port = FreePort.next();
    const app = new OutageApp(folder, name, port, options);
    if (options.diskMb) app.#disk = await SmallDisk.open(options.diskMb, port, folder);
    if (!beside) {
      await mkdir(path.join(folder, "data"), { recursive: true });
      await Bun.write(path.join(folder, "jobs.log"), "");
    }
    app.boot();
    try {
      await app.untilReady();
      return app;
    } catch (error) {
      await app.close();
      throw error;
    }
  }

  boot() {
    const cwd = path.join(this.folder, `cwd-${new URL(this.origin).port}`);
    const args = ["--no-env-file", path.join(import.meta.dir, "outageMain.fixture.ts")];
    const inCwd = ["/bin/sh", "-c", 'mkdir -p "$0" && cd "$0" && exec "$@"', cwd, process.execPath];
    const command = this.#disk ? this.#disk.command(this.#env, args) : [...inCwd, ...args];
    //? A `Bun.file` is written from its start again, over what the boot before this one logged.
    const log = openSync(this.#logFile, "a");
    this.#proc = Bun.spawn(command, {
      env: this.#disk ? process.env : this.#env,
      stdin: "ignore",
      stdout: log,
      stderr: log,
    });
    closeSync(log);
  }

  get disk() {
    if (!this.#disk) throw new Error("the app was started without a small disk");
    return this.#disk;
  }

  get pid() {
    return this.#proc.pid;
  }

  get exitCode() {
    return this.#proc.exitCode;
  }

  get exited() {
    return this.#proc.exited;
  }

  async untilReady(withinMs = OutageApp.#bootMs) {
    const from = performance.now();
    for (;;) {
      const { status } = await this.ask("/_akan/app/ready", { withinMs: 2_000 });
      if (status === 200) return performance.now() - from;
      if (this.exitCode !== null) throw new Error(`the app ended with ${this.exitCode}:\n${await this.log()}`);
      if (performance.now() - from > withinMs) throw new Error(`the app is not ready:\n${await this.log()}`);
      await Bun.sleep(50);
    }
  }

  /** Status 0 is no answer: refused, cut, or none within `withinMs`. */
  async ask(route: string, { body, headers, withinMs = 60_000 }: AskOptions = {}): Promise<OutageAnswer> {
    const from = performance.now();
    try {
      const answer = await fetch(this.origin + route, {
        method: body === undefined ? "GET" : "POST",
        headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(withinMs),
      });
      const text = await answer.text();
      const code = /"code":"(\w+)"/.exec(text)?.[1];
      const retryAfter = answer.headers.get("retry-after");
      return { status: answer.status, ms: performance.now() - from, text, retryAfter, ...(code ? { code } : {}) };
    } catch (error) {
      return { status: 0, ms: performance.now() - from, text: String(error), retryAfter: null };
    }
  }

  async status(what: "health" | "ready" | "metrics") {
    const { status, text } = await this.ask(`/_akan/app/${what}`, {
      headers: { authorization: `Bearer ${OutageApp.#statusToken}` },
      withinMs: 5_000,
    });
    return { status, told: (status === 200 || status === 503 ? JSON.parse(text) : null) as Record<string, unknown> };
  }

  async addNote(title: string, shelf: string, options?: AskOptions) {
    return await this.ask("/api/outageNote/createOutageNote", {
      ...options,
      body: { data: { title, shelf, count: 0 } },
    });
  }

  async list(shelf: string, options?: AskOptions) {
    return await this.ask(`/api/outageNote/outageNoteListOnShelf/${shelf}?limit=200`, options);
  }

  async titles(shelf: string) {
    const { status, text } = await this.list(shelf);
    if (status !== 200) throw new Error(`the shelf ${shelf} answered ${status}: ${text}`);
    return (JSON.parse(text) as { title: string }[]).map(({ title }) => title);
  }

  /** Its log from now on, without colours. */
  async logFromNow() {
    const { length } = await this.log();
    return async () => (await this.log()).slice(length);
  }

  async log() {
    return Bun.stripANSI(await readFile(this.#logFile, "utf8").catch(() => ""));
  }

  /** What the jobs, the interval and the cron wrote as they ran. */
  async runs() {
    const text = await readFile(path.join(this.folder, "jobs.log"), "utf8");
    return text
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const [at, pid, ...what] = line.split(" ");
        return { at: Number(at), pid: Number(pid), what: what.join(" ") };
      });
  }

  async listen(key: string, args: unknown[]) {
    const socket = new WebSocket(`${this.origin.replace("http", "ws")}/api/ws`);
    const frames: SocketFrame[] = [];
    let isClosed = false;
    socket.addEventListener("message", ({ data }) => frames.push(JSON.parse(String(data)) as SocketFrame));
    socket.addEventListener("close", () => {
      isClosed = true;
    });
    await new Promise((resolve, reject) => {
      socket.addEventListener("open", resolve);
      socket.addEventListener("error", reject);
    });
    socket.send(JSON.stringify({ key, data: args, subscribe: true }));
    return {
      frames,
      get isClosed() {
        return isClosed;
      },
      close: () => socket.close(),
    };
  }

  /** The process of each replica. */
  async replicas() {
    const { told } = await this.status("health");
    return (told.children as { idx: number; pid: number }[]).map(({ idx, pid }) => ({ idx, pid }));
  }

  async kill(signal: NodeJS.Signals = "SIGKILL") {
    if (this.#disk) await this.#disk.kill(signal);
    else this.#proc.kill(signal);
  }

  /** Asked to stop, and what it ended with; null where it had to be killed. */
  async stop() {
    if (this.exitCode !== null) return this.exitCode;
    await this.kill("SIGTERM");
    const ended = await Promise.race([this.#proc.exited, Bun.sleep(40_000).then(() => null)]);
    if (ended === null) await this.kill();
    await this.#proc.exited;
    return ended;
  }

  async close() {
    await this.stop();
    await this.#disk?.close();
    if (this.#isOwner) await rm(this.folder, { recursive: true, force: true });
  }
}

export interface AskOptions {
  body?: unknown;
  headers?: Record<string, string>;
  withinMs?: number;
}
